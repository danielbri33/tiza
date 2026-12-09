import { parsePeriod, type Period } from "@/modules/billing/domain/monthly-charge";
import { can } from "@/modules/identity/domain/permissions";

import { PayrollError, type PayrollMember, type PayrollOptions, runAs } from "./common";

export type RunStatus = "draft" | "in_review" | "approved" | "paid";

export type PeriodRunRow = {
  id: string;
  teacherId: string;
  teacherName: string;
  teacherRut: string | null;
  withholdingRateBp: number;
  status: RunStatus;
  lines: number;
  gross: number | null;
  withholding: number | null;
  net: number | null;
};

export type AdjustmentRow = {
  id: string;
  teacherName: string;
  amount: number;
  reason: string;
  createdByName: string;
  /** Solo se puede quitar mientras la liquidación es borrador. */
  removable: boolean;
};

export type ObjectionRow = {
  id: string;
  teacherName: string;
  message: string;
  status: "open" | "answered" | "resolved";
  response: string | null;
  createdAt: Date;
};

export type PeriodOverview = {
  period: Period;
  /** Profes del espacio, para cargar ajustes. */
  teachers: { id: string; name: string }[];
  adjustments: AdjustmentRow[];
  objections: ObjectionRow[];
  /** null si el período aún no se prepara. */
  status: "open" | "closed" | null;
  runs: PeriodRunRow[];
};

/** Liquidaciones de un mes, para quien las prepara (admin o dueña). */
export async function payrollPeriodOverview(
  member: PayrollMember,
  period: Period,
  { client }: PayrollOptions = {},
): Promise<PeriodOverview> {
  if (!can(member.actor, "payroll.prepare")) throw new PayrollError("forbidden");
  try {
    parsePeriod(period);
  } catch {
    throw new PayrollError("invalid_period");
  }
  return runAs(
    member,
    async (tx) => {
      const teacherRows = await tx.teacher.findMany({
        select: { id: true, displayName: true },
        orderBy: { displayName: "asc" },
      });
      const teachers = teacherRows.map((t) => ({ id: t.id, name: t.displayName }));
      const row = await tx.payrollPeriod.findUnique({
        where: { organizationId_period: { organizationId: member.organizationId, period } },
        include: {
          runs: {
            include: {
              teacher: { select: { displayName: true, user: { select: { rut: true } } } },
              _count: { select: { lines: true } },
              adjustments: {
                include: { createdBy: { select: { name: true } } },
                orderBy: { createdAt: "asc" },
              },
              objections: { orderBy: { createdAt: "asc" } },
            },
          },
        },
      });
      if (!row)
        return { period, status: null, teachers, adjustments: [], objections: [], runs: [] };
      const runs = row.runs
        .map((r) => ({
          id: r.id,
          teacherId: r.teacherId,
          teacherName: r.teacher.displayName,
          teacherRut: r.teacher.user.rut,
          withholdingRateBp: r.withholdingRateBp,
          status: r.status,
          lines: r._count.lines,
          gross: r.gross,
          withholding: r.withholding,
          net: r.net,
        }))
        .sort((a, b) => a.teacherName.localeCompare(b.teacherName, "es"));
      const adjustments = row.runs
        .flatMap((r) =>
          r.adjustments.map((a) => ({
            id: a.id,
            teacherName: r.teacher.displayName,
            amount: a.amount,
            reason: a.reason,
            createdByName: a.createdBy.name,
            removable: r.status === "draft",
          })),
        )
        .sort((a, b) => a.teacherName.localeCompare(b.teacherName, "es"));
      const objections = row.runs
        .flatMap((r) =>
          r.objections.map((o) => ({
            id: o.id,
            teacherName: r.teacher.displayName,
            message: o.message,
            status: o.status,
            response: o.resolution,
            createdAt: o.createdAt,
          })),
        )
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      return { period, status: row.status, teachers, adjustments, objections, runs };
    },
    client,
  );
}

export type TeacherRunRow = {
  id: string;
  period: Period;
  status: Exclude<RunStatus, "draft">;
  gross: number;
  withholding: number;
  net: number;
  openObjections: number;
};

/**
 * Las liquidaciones del profe que mira (las suyas), más nuevas primero. Los
 * borradores no se muestran: el profe las ve desde que pasan a revisión.
 */
export async function teacherPayrolls(
  member: PayrollMember,
  { client }: PayrollOptions = {},
): Promise<TeacherRunRow[]> {
  const teacherId = member.actor.teacherId;
  if (!teacherId || !can(member.actor, "payroll.view", { teacherId })) {
    throw new PayrollError("forbidden");
  }
  return runAs(
    member,
    async (tx) => {
      const runs = await tx.payrollRun.findMany({
        where: { teacherId, status: { not: "draft" } },
        include: {
          period: { select: { period: true } },
          _count: { select: { objections: { where: { status: "open" } } } },
        },
      });
      return runs
        .map((r) => ({
          id: r.id,
          period: r.period.period,
          status: r.status as Exclude<RunStatus, "draft">,
          gross: r.gross ?? 0,
          withholding: r.withholding ?? 0,
          net: r.net ?? 0,
          openObjections: r._count.objections,
        }))
        .sort((a, b) => b.period.localeCompare(a.period));
    },
    client,
  );
}

export type PayrollLineRow = {
  lessonId: string;
  startsAt: Date;
  subject: string;
  group: string | null;
  minutes: number;
  hourlyRate: number;
  amount: number;
  rule: "lesson_completed" | "student_no_show" | "late_cancellation";
};

export type PayrollDetail = {
  id: string;
  period: Period;
  status: RunStatus;
  teacherId: string;
  teacherName: string;
  teacherRut: string | null;
  gross: number | null;
  withholdingRateBp: number;
  withholding: number | null;
  net: number | null;
  approvedAt: Date | null;
  paidAt: Date | null;
  lines: PayrollLineRow[];
  adjustments: { id: string; amount: number; reason: string }[];
  objections: ObjectionRow[];
  /** El que mira es el profe y la puede objetar ahora. */
  canObject: boolean;
};

/**
 * Detalle de una liquidación, clase por clase. La ven admin y dueña (todas) y
 * el profe (solo las suyas, desde que salen de borrador). Si no corresponde,
 * responde como si no existiera.
 */
export async function payrollDetail(
  member: PayrollMember,
  runId: string,
  { client }: PayrollOptions = {},
): Promise<PayrollDetail> {
  return runAs(
    member,
    async (tx) => {
      const run = await tx.payrollRun.findUnique({
        where: { id: runId },
        include: {
          period: { select: { period: true } },
          teacher: { select: { displayName: true, user: { select: { rut: true } } } },
          lines: {
            include: {
              lesson: {
                select: {
                  startsAt: true,
                  subject: { select: { name: true } },
                  group: { select: { name: true } },
                },
              },
            },
          },
          adjustments: { orderBy: { createdAt: "asc" } },
          objections: { orderBy: { createdAt: "asc" } },
        },
      });
      if (!run || !can(member.actor, "payroll.view", { teacherId: run.teacherId })) {
        throw new PayrollError("not_found");
      }
      const preparer = can(member.actor, "payroll.prepare");
      if (run.status === "draft" && !preparer) throw new PayrollError("not_found");

      return {
        id: run.id,
        period: run.period.period,
        status: run.status,
        teacherId: run.teacherId,
        teacherName: run.teacher.displayName,
        teacherRut: run.teacher.user.rut,
        gross: run.gross,
        withholdingRateBp: run.withholdingRateBp,
        withholding: run.withholding,
        net: run.net,
        approvedAt: run.approvedAt,
        paidAt: run.paidAt,
        lines: run.lines
          .map((l) => ({
            lessonId: l.lessonId,
            startsAt: l.lesson.startsAt,
            subject: l.lesson.subject.name,
            group: l.lesson.group?.name ?? null,
            minutes: l.minutes,
            hourlyRate: l.hourlyRate,
            amount: l.amount,
            rule: l.rule,
          }))
          .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime()),
        adjustments: run.adjustments.map((a) => ({ id: a.id, amount: a.amount, reason: a.reason })),
        objections: run.objections.map((o) => ({
          id: o.id,
          teacherName: run.teacher.displayName,
          message: o.message,
          status: o.status,
          response: o.resolution,
          createdAt: o.createdAt,
        })),
        canObject:
          run.status !== "draft" &&
          can(member.actor, "payroll.object", { teacherId: run.teacherId }),
      };
    },
    client,
  );
}

/** Como payrollDetail, pero devuelve null si no existe o no corresponde (para las páginas). */
export async function findPayrollDetail(
  member: PayrollMember,
  runId: string,
  options: PayrollOptions = {},
): Promise<PayrollDetail | null> {
  try {
    return await payrollDetail(member, runId, options);
  } catch (error) {
    if (error instanceof PayrollError && error.code === "not_found") return null;
    throw error;
  }
}
