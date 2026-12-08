import { format } from "date-fns";
import { es } from "date-fns/locale";

import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg } from "@/lib/db";
import { localDateKey } from "@/lib/format";
import { emitEvent } from "@/lib/outbox";
import { isUniqueViolation } from "@/lib/pg-error";
import { can } from "@/modules/identity/domain/permissions";
import { weeklySlots } from "@/modules/scheduling/application/groups";
import { generateLessons } from "@/modules/scheduling/domain/generate-lessons";

import { ACCOUNTS, receivable } from "../domain/accounts";
import type { JournalLineInput } from "../domain/journal";
import {
  dueDateOf,
  monthlyCharge,
  parsePeriod,
  type Period,
  periodBounds,
} from "../domain/monthly-charge";
import { BillingError, type BillingMember, type BillingOptions } from "./common";
import { postJournalEntry } from "./ledger";

export type ChargeMonthResult = {
  period: Period;
  /** Cargos creados en esta pasada. */
  created: number;
  /** Ya tenían su cargo del período (otra pasada o una en paralelo). */
  alreadyCharged: number;
  /** Sin clases en el período: no se cobra. */
  noLessons: number;
};

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const dateColumn = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** Período actual en Chile, "YYYY-MM". */
export function currentPeriod(now: Date): Period {
  return localDateKey(now).slice(0, 7);
}

function monthName(period: Period): string {
  const { year, month } = parsePeriod(period);
  return format(new Date(year, month - 1, 1), "MMMM", { locale: es });
}

/**
 * Genera el cargo mensual de cada inscripción vigente del espacio.
 * Idempotente: el cargo es único por (inscripción, período), así que correrlo
 * dos veces (o dos a la vez) no duplica nada. Cada cargo va en su propia
 * transacción: asiento + cargo + evento del outbox, todo o nada.
 *
 * No revisa permisos: lo llaman la tarea programada y generateMonthlyCharges.
 */
export async function chargeMonthForOrg(
  organizationId: string,
  period: Period,
  { client, now = new Date() }: BillingOptions = {},
): Promise<ChargeMonthResult> {
  const { first, last } = periodBounds(period);
  const result: ChargeMonthResult = { period, created: 0, alreadyCharged: 0, noLessons: 0 };

  const { settings, enrollments, holidays, charged } = await withOrg(
    organizationId,
    async (tx) => {
      const settings = await tx.orgSettings.findUnique({ where: { organizationId } });
      const enrollments = await tx.enrollment.findMany({
        where: {
          plan: { kind: "monthly" },
          startsOn: { lte: dateColumn(last) },
          OR: [
            { status: "active", OR: [{ endsOn: null }, { endsOn: { gte: dateColumn(first) } }] },
            { status: "ended", endsOn: { gte: dateColumn(first) } },
          ],
        },
        include: {
          plan: true,
          group: true,
          student: { include: { discounts: { include: { discount: true } } } },
        },
        orderBy: { id: "asc" },
      });
      const holidays = await tx.holiday.findMany({
        where: { date: { gte: dateColumn(first), lte: dateColumn(last) } },
      });
      const charged = await tx.charge.findMany({
        where: { period, enrollmentId: { not: null } },
        select: { enrollmentId: true },
      });
      return { settings, enrollments, holidays, charged };
    },
    { client },
  );

  const alreadyCharged = new Set(charged.map((c) => c.enrollmentId));
  const holidayDates = holidays.map((h) => isoDate(h.date));
  const dueOn = dueDateOf(period, settings?.monthlyDueDay ?? 5);

  for (const enrollment of enrollments) {
    if (alreadyCharged.has(enrollment.id)) {
      result.alreadyCharged++;
      continue;
    }
    const lessonDates = generateLessons(
      {
        weeklySlots: weeklySlots(enrollment.group.weeklySlots),
        durationMinutes: enrollment.group.durationMinutes,
        validFrom: isoDate(enrollment.group.validFrom),
        validUntil: enrollment.group.validUntil ? isoDate(enrollment.group.validUntil) : null,
      },
      parsePeriod(period),
      holidayDates,
    ).map((l) => localDateKey(l.startsAt));

    const amount = monthlyCharge({
      price: enrollment.plan.price,
      lessonDates,
      enrollmentStartsOn: isoDate(enrollment.startsOn),
      enrollmentEndsOn: enrollment.endsOn ? isoDate(enrollment.endsOn) : null,
      discountsBp: enrollment.student.discounts.map((sd) => sd.discount.percentBp),
    });
    if (amount.gross === 0) {
      result.noLessons++;
      continue;
    }

    const account = receivable(enrollment.studentId);
    const lines: JournalLineInput[] = [
      { account, debit: amount.gross, credit: 0 },
      { account: ACCOUNTS.tuition, debit: 0, credit: amount.gross },
    ];
    if (amount.discount > 0) {
      lines.push(
        { account: ACCOUNTS.discounts, debit: amount.discount, credit: 0 },
        { account, debit: 0, credit: amount.discount },
      );
    }
    const description = `Plan mensual ${monthName(period)} · ${enrollment.group.name}`;

    try {
      await withOrg(
        organizationId,
        async (tx) => {
          const journalEntryId = await postJournalEntry(tx, {
            organizationId,
            occurredAt: now,
            description,
            studentId: enrollment.studentId,
            reference: { type: "monthly_charge", enrollment_id: enrollment.id, period },
            lines,
          });
          const charge = await tx.charge.create({
            data: {
              organizationId,
              studentId: enrollment.studentId,
              kind: "monthly",
              description,
              amount: amount.net,
              dueOn: dateColumn(dueOn),
              period,
              enrollmentId: enrollment.id,
              journalEntryId,
            },
            select: { id: true },
          });
          await emitEvent(tx, organizationId, "charge.created", {
            charge_id: charge.id,
            student_id: enrollment.studentId,
            kind: "monthly",
            period,
            amount: amount.net,
            due_on: dueOn,
          });
        },
        { client },
      );
      result.created++;
    } catch (error) {
      // Otra pasada creó el mismo cargo entre la lectura y la escritura.
      if (isUniqueViolation(error)) {
        result.alreadyCharged++;
        continue;
      }
      throw error;
    }
  }
  return result;
}

/** El admin genera a mano los cargos de un período (botón en Cobros). */
export async function generateMonthlyCharges(
  member: BillingMember,
  period: Period,
  options: BillingOptions = {},
): Promise<ChargeMonthResult> {
  if (!can(member.actor, "billing.record")) throw new BillingError("forbidden");
  return chargeMonthForOrg(member.organizationId, period, options);
}

/** Ids de todos los espacios, para las tareas programadas (ver migración). */
export async function scheduledJobOrganizationIds(client: PrismaClient): Promise<string[]> {
  const rows = await client.$queryRaw<{ id: string }[]>`
    SELECT scheduled_job_organization_ids() AS id`;
  return rows.map((r) => r.id);
}

/**
 * Tarea diaria: en cada espacio, si ya llegó su día de cobro, genera los
 * cargos del mes. Correrla todos los días (no solo el día 1) recupera un día
 * en que la tarea no corrió; la idempotencia evita duplicados.
 */
export async function runMonthlyChargesJob(
  client: PrismaClient,
  now: Date = new Date(),
): Promise<ChargeMonthResult[]> {
  const period = currentPeriod(now);
  const today = Number(localDateKey(now).slice(8));
  const results: ChargeMonthResult[] = [];
  for (const organizationId of await scheduledJobOrganizationIds(client)) {
    const settings = await withOrg(
      organizationId,
      (tx) => tx.orgSettings.findUnique({ where: { organizationId } }),
      { client },
    );
    if (today < (settings?.monthlyChargeDay ?? 1)) continue;
    results.push(await chargeMonthForOrg(organizationId, period, { client, now }));
  }
  return results;
}

export type PeriodChargeRow = {
  id: string;
  studentName: string;
  description: string;
  amount: number;
  dueOn: string;
};

/** Cargos mensuales de un período, para la pantalla de Cobros del admin. */
export async function listPeriodCharges(
  member: BillingMember,
  period: Period,
  { client }: BillingOptions = {},
): Promise<PeriodChargeRow[]> {
  if (!can(member.actor, "billing.record")) throw new BillingError("forbidden");
  const rows = await withOrg(
    member.organizationId,
    (tx) =>
      tx.charge.findMany({
        where: { period, kind: "monthly" },
        include: { student: { select: { user: { select: { name: true } } } } },
        orderBy: { student: { user: { name: "asc" } } },
      }),
    { client, userId: member.actor.userId },
  );
  return rows.map((c) => ({
    id: c.id,
    studentName: c.student.user.name,
    description: c.description,
    amount: c.amount,
    dueOn: isoDate(c.dueOn),
  }));
}
