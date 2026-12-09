import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import { formatCLP, formatDateCL, localDateKey } from "@/lib/format";
import { emitEvent } from "@/lib/outbox";
import { isUniqueViolation } from "@/lib/pg-error";
import { can } from "@/modules/identity/domain/permissions";
import { notify } from "@/modules/notifications/application/notifications";

import { receivable } from "../domain/accounts";
import { type Aging, agingStatus } from "../domain/aging";
import { balanceOf } from "../domain/balance";
import { BillingError, type BillingMember, type BillingOptions, runAs } from "./common";

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (iso: string, days: number) =>
  isoDate(new Date(new Date(`${iso}T00:00:00Z`).getTime() + days * 86_400_000));

export type StudentAging = { studentId: string; balance: number; aging: Aging };

/**
 * Morosidad de varios alumnos (o de todos los que tienen cargos) en dos
 * consultas. Lo abonado sale del libro: lo cargado menos el saldo actual, así
 * los pagos, devoluciones y ajustes cuentan sin tratarlos uno por uno. Luego
 * agingStatus reparte ese abono entre los cargos más antiguos.
 */
export async function agingByStudent(
  tx: Tx,
  today: string,
  studentIds?: readonly string[],
): Promise<StudentAging[]> {
  const charges = await tx.charge.findMany({
    where: studentIds ? { studentId: { in: [...studentIds] } } : {},
    select: { studentId: true, amount: true, dueOn: true },
  });
  const ids = studentIds ?? [...new Set(charges.map((c) => c.studentId))];
  if (ids.length === 0) return [];
  const lines = await tx.journalLine.findMany({
    where: { account: { in: ids.map(receivable) } },
    select: { account: true, debit: true, credit: true },
  });

  return ids.map((studentId) => {
    const own = charges.filter((c) => c.studentId === studentId);
    const balance = balanceOf(lines, receivable(studentId));
    const charged = own.reduce((sum, c) => sum + c.amount, 0);
    const paid = Math.max(0, charged - balance);
    const aging = agingStatus(
      own.map((c) => ({ amount: c.amount, dueOn: isoDate(c.dueOn) })),
      paid > 0 ? [{ amount: paid }] : [],
      today,
    );
    return { studentId, balance, aging };
  });
}

// ── Bloqueo de reservas ─────────────────────────────────────────────

export type DebtBlock = { blocked: false } | { blocked: true; daysOverdue: number; limit: number };

/**
 * ¿La deuda vencida del alumno bloquea reservar? Solo si el espacio lo activó
 * (block_booking_overdue_days) y el atraso lo supera (SPEC: "> 15 días").
 */
export async function debtBlock(
  tx: Tx,
  organizationId: string,
  studentId: string,
  now: Date,
): Promise<DebtBlock> {
  const settings = await tx.orgSettings.findUnique({ where: { organizationId } });
  const limit = settings?.blockBookingOverdueDays ?? null;
  if (limit === null) return { blocked: false };
  const [row] = await agingByStudent(tx, localDateKey(now), [studentId]);
  if (row?.aging.status === "overdue" && row.aging.daysOverdue > limit) {
    return { blocked: true, daysOverdue: row.aging.daysOverdue, limit };
  }
  return { blocked: false };
}

// ── Panel de morosidad ──────────────────────────────────────────────

export type DelinquencyRow = StudentAging & { name: string };

export type DelinquencyPanel = {
  overdue: DelinquencyRow[];
  upcoming: DelinquencyRow[];
  paidUpCount: number;
  totals: { overdue: number; upcoming: number };
};

/** Alumnos con deuda vencida (los más atrasados primero) y por vencer. */
export async function delinquencyPanel(
  member: BillingMember,
  { client, now = new Date() }: BillingOptions = {},
): Promise<DelinquencyPanel> {
  if (!can(member.actor, "billing.record")) throw new BillingError("forbidden");
  return runAs(
    member,
    async (tx) => {
      const rows = await agingByStudent(tx, localDateKey(now));
      const students = await tx.student.findMany({
        where: { id: { in: rows.map((r) => r.studentId) } },
        select: { id: true, user: { select: { name: true } } },
      });
      const names = new Map(students.map((s) => [s.id, s.user.name]));
      const named = rows.map((r) => ({ ...r, name: names.get(r.studentId) ?? "—" }));

      const overdue = named
        .filter((r) => r.aging.status === "overdue")
        .sort((a, b) => days(b.aging) - days(a.aging) || a.name.localeCompare(b.name, "es"));
      const upcoming = named
        .filter((r) => r.aging.status === "upcoming")
        .sort(
          (a, b) => due(a.aging).localeCompare(due(b.aging)) || a.name.localeCompare(b.name, "es"),
        );
      return {
        overdue,
        upcoming,
        paidUpCount: named.length - overdue.length - upcoming.length,
        totals: {
          overdue: overdue.reduce((s, r) => s + amountOf(r.aging), 0),
          upcoming: upcoming.reduce((s, r) => s + amountOf(r.aging), 0),
        },
      };
    },
    client,
  );
}

const days = (a: Aging) => (a.status === "overdue" ? a.daysOverdue : 0);
const due = (a: Aging) => (a.status === "upcoming" ? a.nextDueOn : "");
export const amountOf = (a: Aging) =>
  a.status === "overdue" ? a.overdueAmount : a.status === "upcoming" ? a.pendingAmount : 0;

// ── Recordatorios ───────────────────────────────────────────────────

export type ReminderKind = "before_due" | "due_today" | "overdue_7";

/** Días antes del vencimiento del primer aviso, y después del último (SPEC). */
export const REMINDER_DAYS_BEFORE = 3;
export const REMINDER_DAYS_AFTER = 7;

/** Qué recordatorio le toca hoy a un alumno según su morosidad (o ninguno). */
export function reminderFor(
  aging: Aging,
  today: string,
): { kind: ReminderKind; dueOn: string; amount: number } | null {
  if (aging.status === "upcoming") {
    if (aging.nextDueOn === addDays(today, REMINDER_DAYS_BEFORE)) {
      return { kind: "before_due", dueOn: aging.nextDueOn, amount: aging.pendingAmount };
    }
    if (aging.nextDueOn === today) {
      return { kind: "due_today", dueOn: aging.nextDueOn, amount: aging.pendingAmount };
    }
  }
  if (aging.status === "overdue" && aging.daysOverdue === REMINDER_DAYS_AFTER) {
    return {
      kind: "overdue_7",
      dueOn: addDays(today, -REMINDER_DAYS_AFTER),
      amount: aging.overdueAmount,
    };
  }
  return null;
}

export type RemindersResult = { organizationId: string; sent: number; alreadySent: number };

/**
 * Recordatorios de un espacio para hoy. Cada uno se guarda en
 * payment_reminders (UNIQUE alumno + tipo + vencimiento) junto con su evento
 * del outbox: si la tarea corre dos veces, el segundo intento choca y se salta.
 * El correo lo manda el procesador del outbox (reminder-emails.ts).
 */
export async function sendRemindersForOrg(
  organizationId: string,
  { client, now = new Date() }: BillingOptions = {},
): Promise<RemindersResult> {
  const today = localDateKey(now);
  const rows = await withOrg(organizationId, (tx) => agingByStudent(tx, today), { client });
  const result: RemindersResult = { organizationId, sent: 0, alreadySent: 0 };

  for (const row of rows) {
    const reminder = reminderFor(row.aging, today);
    if (!reminder) continue;
    try {
      await withOrg(
        organizationId,
        async (tx) => {
          await tx.paymentReminder.create({
            data: {
              organizationId,
              studentId: row.studentId,
              kind: reminder.kind,
              dueOn: new Date(`${reminder.dueOn}T00:00:00Z`),
            },
          });
          await emitEvent(tx, organizationId, "payment.reminder", {
            student_id: row.studentId,
            kind: reminder.kind,
            due_on: reminder.dueOn,
            amount: reminder.amount,
          });
          await notifyPayer(tx, organizationId, row.studentId, reminder);
        },
        { client },
      );
      result.sent++;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      result.alreadySent++;
    }
  }
  return result;
}

/** Tarea diaria: recordatorios de pago en todos los espacios. */
export async function runPaymentRemindersJob(
  client: PrismaClient,
  now: Date = new Date(),
): Promise<RemindersResult[]> {
  const results: RemindersResult[] = [];
  // Misma función SECURITY DEFINER que usa el cargo mensual (sin importar ese
  // módulo: agenda importa este archivo y así no se forma un ciclo).
  const orgs = await client.$queryRaw<{ id: string }[]>`
    SELECT scheduled_job_organization_ids() AS id`;
  for (const { id: organizationId } of orgs) {
    results.push(await sendRemindersForOrg(organizationId, { client, now }));
  }
  return results;
}

export const REMINDER_TITLES: Record<ReminderKind, string> = {
  before_due: "Pago por vencer",
  due_today: "Hoy vence un pago",
  overdue_7: "Pago vencido",
};

type Person = { id: string; name: string; email: string };

/**
 * A quién va un recordatorio de pago: al apoderado que paga; si no hay uno
 * marcado, a sus apoderados; si no tiene, al propio alumno.
 */
export async function reminderRecipients(
  tx: Tx,
  studentId: string,
): Promise<{ studentName: string; people: Person[] } | null> {
  const person = { select: { id: true, name: true, email: true } } as const;
  const student = await tx.student.findUnique({
    where: { id: studentId },
    select: {
      user: person,
      guardians: { select: { isPayer: true, guardian: { select: { user: person } } } },
    },
  });
  if (!student) return null;
  const payers = student.guardians.filter((g) => g.isPayer).map((g) => g.guardian.user);
  const guardians = student.guardians.map((g) => g.guardian.user);
  const people = payers.length > 0 ? payers : guardians.length > 0 ? guardians : [student.user];
  return { studentName: student.user.name, people };
}

/**
 * Campanita del recordatorio de pago (mismos destinatarios que el correo). Va
 * en la misma transacción que payment_reminders, así que sale una sola vez.
 */
async function notifyPayer(
  tx: Tx,
  organizationId: string,
  studentId: string,
  reminder: { kind: ReminderKind; dueOn: string; amount: number },
) {
  const recipients = await reminderRecipients(tx, studentId);
  if (!recipients) return;
  const amount = formatCLP(reminder.amount);
  const due = formatDateCL(new Date(`${reminder.dueOn}T12:00:00Z`));
  await notify(tx, organizationId, {
    userIds: recipients.people.map((p) => p.id),
    kind: reminder.kind === "overdue_7" ? "overdue" : "payment_due",
    title: REMINDER_TITLES[reminder.kind],
    body:
      reminder.kind === "overdue_7"
        ? `${recipients.studentName} tiene ${amount} vencidos desde el ${due}.`
        : `${recipients.studentName}: ${amount}, vence el ${due}.`,
    link: "/familia/pagos",
    dedupeKey: `payment-reminder:${studentId}:${reminder.kind}:${reminder.dueOn}`,
  });
}
