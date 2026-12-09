import { auditLog } from "@/lib/audit";
import { formatCLP, localDateKey } from "@/lib/format";
import { emitEvent } from "@/lib/outbox";
import { can } from "@/modules/identity/domain/permissions";
import { notify, userIdsWithRoles } from "@/modules/notifications/application/notifications";
import { localToUtc } from "@/modules/scheduling/domain/availability";

import { ACCOUNTS, receivable } from "../domain/accounts";
import { BillingError, type BillingMember, type BillingOptions, runAs } from "./common";
import { postJournalEntry } from "./ledger";

/** Monto máximo que se acepta informar (evita errores de tipeo con ceros de más). */
const MAX_TRANSFER = 10_000_000;
/** Días hacia atrás que se aceptan para la fecha de la transferencia. */
const MAX_AGE_DAYS = 90;

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const dateColumn = (iso: string) => new Date(`${iso}T00:00:00Z`);
const daysBefore = (iso: string, days: number) =>
  isoDate(new Date(dateColumn(iso).getTime() - days * 86_400_000));

const validAmount = (amount: number) =>
  Number.isSafeInteger(amount) && amount > 0 && amount <= MAX_TRANSFER;

/** Datos bancarios del espacio, para que la familia sepa dónde transferir. */
export async function transferInstructions(
  member: BillingMember,
  { client }: BillingOptions = {},
): Promise<string | null> {
  const settings = await runAs(
    member,
    (tx) => tx.orgSettings.findUnique({ where: { organizationId: member.organizationId } }),
    client,
  );
  return settings?.transferInstructions ?? null;
}

export type ReportTransferInput = {
  studentId: string;
  amount: number;
  /** "YYYY-MM-DD", día en que se hizo la transferencia (hora de Chile). */
  transferredOn: string;
  /** Número de operación o comentario. */
  reference?: string;
};

/**
 * La familia informa una transferencia. Queda "por conciliar" y no toca el
 * libro: el asiento se genera recién cuando la academia la concilia (SPEC).
 */
export async function reportTransfer(
  member: BillingMember,
  input: ReportTransferInput,
  { client, now = new Date() }: BillingOptions = {},
): Promise<{ paymentId: string }> {
  if (!can(member.actor, "billing.pay", { studentId: input.studentId })) {
    throw new BillingError("forbidden");
  }
  const today = localDateKey(now);
  const dateOk =
    /^\d{4}-\d{2}-\d{2}$/.test(input.transferredOn) &&
    input.transferredOn <= today &&
    input.transferredOn >= daysBefore(today, MAX_AGE_DAYS);
  if (!validAmount(input.amount) || !dateOk) throw new BillingError("invalid_transfer");
  const reference = input.reference?.trim().slice(0, 120) || null;

  return runAs(
    member,
    async (tx) => {
      const student = await tx.student.findUnique({ where: { id: input.studentId } });
      if (!student) throw new BillingError("not_found");
      const guardian = await tx.guardian.findFirst({
        where: { userId: member.actor.userId },
        select: { id: true },
      });
      const payment = await tx.payment.create({
        data: {
          organizationId: member.organizationId,
          studentId: student.id,
          payerGuardianId: guardian?.id ?? null,
          amount: input.amount,
          method: "transfer",
          status: "pending_reconciliation",
          transferReference: reference,
          transferredOn: dateColumn(input.transferredOn),
        },
      });
      await emitEvent(tx, member.organizationId, "transfer.reported", {
        payment_id: payment.id,
        student_id: student.id,
        amount: input.amount,
        transferred_on: input.transferredOn,
      });
      const name = await tx.user.findUnique({
        where: { id: student.userId },
        select: { name: true },
      });
      await notify(tx, member.organizationId, {
        userIds: await userIdsWithRoles(tx, ["owner", "admin"]),
        kind: "transfer_pending",
        title: "Transferencia por conciliar",
        body: `${name?.name ?? "Un alumno"}: ${formatCLP(input.amount)}. Revísala en Cobros.`,
        link: "/admin/cobros",
        dedupeKey: `transfer-reported:${payment.id}`,
      });
      return { paymentId: payment.id };
    },
    client,
  );
}

export type PendingTransfer = {
  id: string;
  studentId: string;
  studentName: string;
  payerName: string | null;
  amount: number;
  transferredOn: string;
  reference: string | null;
  reportedAt: Date;
};

/** Transferencias por conciliar, las más antiguas primero. */
export async function pendingTransfers(
  member: BillingMember,
  { client }: BillingOptions = {},
): Promise<PendingTransfer[]> {
  if (!can(member.actor, "billing.record")) throw new BillingError("forbidden");
  const rows = await runAs(
    member,
    (tx) =>
      tx.payment.findMany({
        where: { method: "transfer", status: "pending_reconciliation" },
        include: {
          student: { select: { user: { select: { name: true } } } },
          payerGuardian: { select: { user: { select: { name: true } } } },
        },
        orderBy: { createdAt: "asc" },
      }),
    client,
  );
  return rows.map((p) => ({
    id: p.id,
    studentId: p.studentId,
    studentName: p.student.user.name,
    payerName: p.payerGuardian?.user.name ?? null,
    amount: p.amount,
    transferredOn: p.transferredOn ? isoDate(p.transferredOn) : isoDate(p.createdAt),
    reference: p.transferReference,
    reportedAt: p.createdAt,
  }));
}

/**
 * La academia encontró la transferencia en el banco: se registra el monto que
 * realmente llegó (puede corregir el informado) y recién ahí se genera el
 * asiento (cash:bank al debe, el alumno al haber).
 *
 * Idempotente: el cambio de estado es condicional (solo si sigue "por
 * conciliar"), así que dos personas conciliando a la vez no generan dos asientos.
 */
export async function reconcileTransfer(
  member: BillingMember,
  input: { paymentId: string; receivedAmount: number },
  { client, now = new Date() }: BillingOptions = {},
): Promise<{ journalEntryId: string }> {
  if (!can(member.actor, "billing.record")) throw new BillingError("forbidden");
  if (!validAmount(input.receivedAmount)) throw new BillingError("invalid_transfer");

  return runAs(
    member,
    async (tx) => {
      const payment = await tx.payment.findUnique({ where: { id: input.paymentId } });
      if (!payment || payment.method !== "transfer") throw new BillingError("not_found");

      const claimed = await tx.payment.updateMany({
        where: { id: payment.id, status: "pending_reconciliation" },
        data: {
          status: "approved",
          amount: input.receivedAmount,
          reconciledById: member.actor.userId,
          reconciledAt: now,
        },
      });
      if (claimed.count === 0) throw new BillingError("already_reviewed");

      const transferredOn = payment.transferredOn
        ? isoDate(payment.transferredOn)
        : localDateKey(payment.createdAt);
      const journalEntryId = await postJournalEntry(tx, {
        organizationId: member.organizationId,
        // El dinero llegó ese día; a mediodía de Chile para no cambiar de fecha.
        occurredAt: localToUtc(transferredOn, "12:00"),
        description: "Transferencia conciliada",
        studentId: payment.studentId,
        reference: { type: "payment", method: "transfer", payment_id: payment.id },
        lines: [
          { account: ACCOUNTS.bank, debit: input.receivedAmount, credit: 0 },
          { account: receivable(payment.studentId), debit: 0, credit: input.receivedAmount },
        ],
      });
      await tx.payment.update({ where: { id: payment.id }, data: { journalEntryId } });

      await auditLog(tx, {
        organizationId: member.organizationId,
        actorId: member.actor.userId,
        action: "payment.reconcile",
        entity: "payment",
        entityId: payment.id,
        before: { status: payment.status, amount: payment.amount },
        after: { status: "approved", amount: input.receivedAmount },
      });
      await emitEvent(tx, member.organizationId, "payment.received", {
        payment_id: payment.id,
        student_id: payment.studentId,
        amount: input.receivedAmount,
        method: "transfer",
      });
      return { journalEntryId };
    },
    client,
  );
}

/** No apareció en el banco: queda rechazada con un motivo que ve la familia. No toca el libro. */
export async function rejectTransfer(
  member: BillingMember,
  input: { paymentId: string; reason: string },
  { client, now = new Date() }: BillingOptions = {},
): Promise<void> {
  if (!can(member.actor, "billing.record")) throw new BillingError("forbidden");
  const reason = input.reason.trim();
  if (reason.length < 5) throw new BillingError("reason_required");

  await runAs(
    member,
    async (tx) => {
      const payment = await tx.payment.findUnique({ where: { id: input.paymentId } });
      if (!payment || payment.method !== "transfer") throw new BillingError("not_found");
      const claimed = await tx.payment.updateMany({
        where: { id: payment.id, status: "pending_reconciliation" },
        data: {
          status: "rejected",
          reviewNote: reason.slice(0, 300),
          reconciledById: member.actor.userId,
          reconciledAt: now,
        },
      });
      if (claimed.count === 0) throw new BillingError("already_reviewed");
      await auditLog(tx, {
        organizationId: member.organizationId,
        actorId: member.actor.userId,
        action: "payment.rejectTransfer",
        entity: "payment",
        entityId: payment.id,
        before: { status: payment.status },
        after: { status: "rejected" },
        reason,
      });
      await emitEvent(tx, member.organizationId, "transfer.rejected", {
        payment_id: payment.id,
        student_id: payment.studentId,
        amount: payment.amount,
      });
    },
    client,
  );
}
