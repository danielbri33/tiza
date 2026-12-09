import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import { localDateKey } from "@/lib/format";
import { emitEvent } from "@/lib/outbox";
import { nextPeriod, parsePeriod, type Period } from "@/modules/billing/domain/monthly-charge";
import { can } from "@/modules/identity/domain/permissions";
import { localToUtc } from "@/modules/scheduling/domain/availability";

import {
  computePayroll,
  type LessonKind,
  type PayrollAttendance,
  type PayrollLesson,
  type PayrollRates,
  type PayrollResult,
} from "../domain/compute-payroll";
import { PayrollError, type PayrollMember, type PayrollOptions } from "./common";

export type PrepareResult = {
  period: Period;
  /** Borradores creados o recalculados. */
  prepared: number;
  /** Ya enviados a revisión, aprobados o pagados: no se tocan. */
  locked: number;
};

/** Mes anterior: "2027-01" → "2026-12". */
export function previousPeriod(period: Period): Period {
  const { year, month } = parsePeriod(period);
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
}

/** Instantes UTC de inicio (incluido) y fin (excluido) del mes en hora de Chile. */
export function periodRange(period: Period): { from: Date; to: Date } {
  return {
    from: localToUtc(`${period}-01`, "00:00"),
    to: localToUtc(`${nextPeriod(period)}-01`, "00:00"),
  };
}

/** Tasa de retención del año del período, en puntos base. */
export async function withholdingBpFor(tx: Tx, period: Period): Promise<number> {
  const { year } = parsePeriod(period);
  const rate = await tx.withholdingRate.findUnique({ where: { year } });
  if (!rate) throw new PayrollError("missing_rate");
  return rate.rateBp;
}

/** Id del período del espacio; lo crea si no existe (seguro en paralelo). */
export async function ensurePeriod(
  tx: Tx,
  organizationId: string,
  period: Period,
): Promise<string> {
  await tx.$executeRaw`
    INSERT INTO payroll_periods (organization_id, period)
    VALUES (${organizationId}::uuid, ${period})
    ON CONFLICT (organization_id, period) DO NOTHING`;
  const row = await tx.payrollPeriod.findUniqueOrThrow({
    where: { organizationId_period: { organizationId, period } },
    select: { id: true },
  });
  return row.id;
}

/**
 * Calcula la liquidación de un profe en un período con las reglas de dominio:
 * sus clases del mes (hora de Chile), la asistencia, sus tarifas, las reglas de
 * la academia y los ajustes ya cargados en la liquidación `runId` (si existe).
 */
export async function computeTeacherPayroll(
  tx: Tx,
  args: {
    organizationId: string;
    teacherId: string;
    period: Period;
    runId: string | null;
    withholdingBp: number;
  },
): Promise<PayrollResult> {
  const { from, to } = periodRange(args.period);
  const [teacher, exceptions, settings, lessons, adjustments] = await Promise.all([
    tx.teacher.findUniqueOrThrow({
      where: { id: args.teacherId },
      select: { defaultHourlyRate: true },
    }),
    tx.teacherRate.findMany({ where: { teacherId: args.teacherId } }),
    tx.orgSettings.findUnique({ where: { organizationId: args.organizationId } }),
    tx.lesson.findMany({
      where: { teacherId: args.teacherId, startsAt: { gte: from, lt: to } },
      select: {
        id: true,
        groupId: true,
        status: true,
        startsAt: true,
        endsAt: true,
        attendees: { select: { attendance: true } },
      },
      orderBy: [{ startsAt: "asc" }, { id: "asc" }],
    }),
    args.runId
      ? tx.payrollAdjustment.findMany({ where: { runId: args.runId }, select: { amount: true } })
      : Promise.resolve([]),
  ]);

  const rates: PayrollRates = { defaultHourlyRate: teacher.defaultHourlyRate, byKind: {} };
  for (const e of exceptions) rates.byKind[e.lessonKind as LessonKind] = e.hourlyRate;

  const payrollLessons: PayrollLesson[] = lessons.map((l) => ({
    id: l.id,
    kind: l.groupId ? "group" : "individual",
    status: l.status,
    minutes: Math.round((l.endsAt.getTime() - l.startsAt.getTime()) / 60_000),
  }));
  const attendance: PayrollAttendance[] = lessons.flatMap((l) =>
    l.attendees.map((a) => ({ lessonId: l.id, attendance: a.attendance })),
  );

  try {
    return computePayroll(
      payrollLessons,
      attendance,
      rates,
      {
        payTeacherOnNoShow: settings?.payTeacherOnNoShow ?? true,
        payTeacherOnLateCancel: settings?.payTeacherOnLateCancel ?? true,
      },
      adjustments,
      args.withholdingBp,
    );
  } catch (error) {
    if (error instanceof RangeError && /bruto/.test(error.message)) {
      throw new PayrollError("negative_gross");
    }
    throw error;
  }
}

/**
 * Recalcula (o crea) el borrador de un profe. Corre dentro de la transacción
 * del llamador: bloquea la liquidación (FOR UPDATE) y, si ya no es borrador,
 * no la toca. Devuelve si quedó preparada o bloqueada.
 */
export async function prepareTeacherRun(
  tx: Tx,
  args: {
    organizationId: string;
    periodId: string;
    period: Period;
    teacherId: string;
    withholdingBp: number;
    actorId: string | null;
  },
): Promise<"prepared" | "locked"> {
  await tx.$executeRaw`
    INSERT INTO payroll_runs (organization_id, period_id, teacher_id, withholding_rate_bp)
    VALUES (${args.organizationId}::uuid, ${args.periodId}::uuid, ${args.teacherId}::uuid, ${args.withholdingBp})
    ON CONFLICT (period_id, teacher_id) DO NOTHING`;
  const [run] = await tx.$queryRaw<{ id: string; status: string }[]>`
    SELECT id, status::text AS status FROM payroll_runs
    WHERE period_id = ${args.periodId}::uuid AND teacher_id = ${args.teacherId}::uuid
    FOR UPDATE`;
  if (!run) throw new PayrollError("not_found");
  if (run.status !== "draft") return "locked";

  const result = await computeTeacherPayroll(tx, {
    organizationId: args.organizationId,
    teacherId: args.teacherId,
    period: args.period,
    runId: run.id,
    withholdingBp: args.withholdingBp,
  });

  // Un borrador se rehace entero: sus líneas son un cálculo, no un registro.
  await tx.payrollLine.deleteMany({ where: { runId: run.id } });
  await tx.payrollLine.createMany({
    data: result.lines.map((line) => ({
      organizationId: args.organizationId,
      runId: run.id,
      lessonId: line.lessonId,
      minutes: line.minutes,
      hourlyRate: line.hourlyRate,
      amount: line.amount,
      rule: line.rule,
    })),
  });
  await tx.payrollRun.update({
    where: { id: run.id },
    data: {
      gross: result.gross,
      withholdingRateBp: args.withholdingBp,
      withholding: result.withholding,
      net: result.net,
      preparedById: args.actorId,
    },
  });
  await emitEvent(tx, args.organizationId, "payroll.prepared", {
    run_id: run.id,
    teacher_id: args.teacherId,
    period: args.period,
    gross: result.gross,
    withholding: result.withholding,
    net: result.net,
  });
  return "prepared";
}

/**
 * Prepara los borradores de un período: uno por profe con clases en el mes o
 * con liquidación ya creada. Cada profe va en su propia transacción. Es
 * idempotente: correrlo de nuevo solo recalcula los borradores.
 *
 * No revisa permisos: lo llaman la tarea programada y preparePayroll.
 */
export async function prepareRunsForOrg(
  organizationId: string,
  period: Period,
  { client, actorId = null }: { client?: PrismaClient; actorId?: string | null } = {},
): Promise<PrepareResult> {
  const { from, to } = periodRange(period);
  const { periodId, teacherIds, withholdingBp } = await withOrg(
    organizationId,
    async (tx) => {
      const withholdingBp = await withholdingBpFor(tx, period);
      const periodId = await ensurePeriod(tx, organizationId, period);
      const [withLessons, withRuns] = await Promise.all([
        tx.lesson.findMany({
          where: { startsAt: { gte: from, lt: to } },
          select: { teacherId: true },
          distinct: ["teacherId"],
        }),
        tx.payrollRun.findMany({ where: { periodId }, select: { teacherId: true } }),
      ]);
      const teacherIds = [...new Set([...withLessons, ...withRuns].map((r) => r.teacherId))].sort();
      return { periodId, teacherIds, withholdingBp };
    },
    { client, userId: actorId ?? undefined },
  );

  const result: PrepareResult = { period, prepared: 0, locked: 0 };
  for (const teacherId of teacherIds) {
    const outcome = await withOrg(
      organizationId,
      (tx) =>
        prepareTeacherRun(tx, {
          organizationId,
          periodId,
          period,
          teacherId,
          withholdingBp,
          actorId,
        }),
      { client, userId: actorId ?? undefined },
    );
    result[outcome]++;
  }
  return result;
}

/** Período actual en Chile, "YYYY-MM". */
export function currentPayrollPeriod(now: Date): Period {
  return localDateKey(now).slice(0, 7);
}

/**
 * El admin o la dueña preparan (o recalculan) los borradores de un mes ya
 * empezado. Los que están en revisión o después no cambian.
 */
export async function preparePayroll(
  member: PayrollMember,
  period: string,
  { client, now = new Date() }: PayrollOptions = {},
): Promise<PrepareResult> {
  if (!can(member.actor, "payroll.prepare")) throw new PayrollError("forbidden");
  try {
    parsePeriod(period);
  } catch {
    throw new PayrollError("invalid_period");
  }
  if (period > currentPayrollPeriod(now)) throw new PayrollError("future_period");
  return prepareRunsForOrg(member.organizationId, period, {
    client,
    actorId: member.actor.userId,
  });
}

export type CloseMonthResult = PrepareResult & { organizationId: string };

/**
 * Tarea del día 1: cierra el mes anterior (payroll_periods.status = closed) y
 * prepara sus borradores en todos los espacios. Idempotente.
 */
export async function runPayrollCloseJob(
  client: PrismaClient,
  now: Date = new Date(),
): Promise<CloseMonthResult[]> {
  const period = previousPeriod(currentPayrollPeriod(now));
  const orgs = await client.$queryRaw<{ id: string }[]>`
    SELECT scheduled_job_organization_ids() AS id`;
  const results: CloseMonthResult[] = [];
  for (const { id: organizationId } of orgs) {
    const prepared = await prepareRunsForOrg(organizationId, period, { client });
    await withOrg(
      organizationId,
      (tx) =>
        tx.payrollPeriod.update({
          where: { organizationId_period: { organizationId, period } },
          data: { status: "closed" },
        }),
      { client },
    );
    results.push({ organizationId, ...prepared });
  }
  return results;
}
