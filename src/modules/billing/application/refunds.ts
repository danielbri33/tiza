import { auditLog } from "@/lib/audit";
import type { Tx } from "@/lib/db";
import { emitEvent } from "@/lib/outbox";
import { can } from "@/modules/identity/domain/permissions";

import { ACCOUNTS, receivable } from "../domain/accounts";
import { GatewayError } from "../infrastructure/mercadopago-client";
import { BillingError, type BillingMember, type BillingOptions, runAs } from "./common";
import { postJournalEntry } from "./ledger";
import { loadGateway, type PaymentOptions } from "./payment-settings";

const MIN_REASON = 5;

/** Devoluciones que ya comprometen plata del pago (pedidas no cuentan hasta aprobarse). */
const COMMITTED = ["approved", "completed"] as const;

function cleanReason(reason: string): string {
  const clean = reason.trim();
  if (clean.length < MIN_REASON) throw new BillingError("reason_required");
  return clean.slice(0, 300);
}

/** Lo que queda por devolver de un pago (bloquea la fila del pago: llamar dentro de la tx). */
async function refundable(tx: Tx, paymentId: string, excludeRefundId?: string) {
  await tx.$queryRaw`SELECT id FROM payments WHERE id = ${paymentId}::uuid FOR UPDATE`;
  const payment = await tx.payment.findUnique({ where: { id: paymentId } });
  if (!payment) throw new BillingError("not_found");
  if (payment.status !== "approved" || !payment.journalEntryId) {
    throw new BillingError("not_refundable");
  }
  const used = await tx.refund.aggregate({
    where: {
      paymentId,
      status: { in: [...COMMITTED] },
      ...(excludeRefundId ? { id: { not: excludeRefundId } } : {}),
    },
    _sum: { amount: true },
  });
  return { payment, remaining: payment.amount - (used._sum.amount ?? 0) };
}

export type RefundRequestInput = { paymentId: string; amount: number; reason: string };

/**
 * Pide una devolución (total o parcial). La academia la pide; solo la dueña
 * la aprueba (SPEC). No toca el libro hasta que se aprueba.
 */
export async function requestRefund(
  member: BillingMember,
  input: RefundRequestInput,
  { client }: BillingOptions = {},
): Promise<{ refundId: string }> {
  if (!can(member.actor, "payment.requestRefund")) throw new BillingError("forbidden");
  const reason = cleanReason(input.reason);
  if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
    throw new BillingError("refund_too_large");
  }
  return runAs(
    member,
    async (tx) => {
      const { payment, remaining } = await refundable(tx, input.paymentId);
      if (input.amount > remaining) throw new BillingError("refund_too_large");
      const refund = await tx.refund.create({
        data: {
          organizationId: member.organizationId,
          paymentId: payment.id,
          amount: input.amount,
          reason,
          requestedById: member.actor.userId,
        },
      });
      await auditLog(tx, {
        organizationId: member.organizationId,
        actorId: member.actor.userId,
        action: "payment.requestRefund",
        entity: "refund",
        entityId: refund.id,
        after: { payment_id: payment.id, amount: input.amount },
        reason,
      });
      await emitEvent(tx, member.organizationId, "refund.requested", {
        refund_id: refund.id,
        payment_id: payment.id,
        amount: input.amount,
      });
      return { refundId: refund.id };
    },
    client,
  );
}

/** La dueña rechaza una devolución pedida. */
export async function rejectRefund(
  member: BillingMember,
  input: { refundId: string; reason: string },
  { client, now = new Date() }: BillingOptions = {},
): Promise<void> {
  if (!can(member.actor, "payment.refund")) throw new BillingError("forbidden");
  const reason = cleanReason(input.reason);
  await runAs(
    member,
    async (tx) => {
      const claimed = await tx.refund.updateMany({
        where: { id: input.refundId, status: "requested" },
        data: { status: "rejected", approvedById: member.actor.userId, approvedAt: now },
      });
      if (claimed.count === 0) {
        const exists = await tx.refund.findUnique({ where: { id: input.refundId } });
        throw new BillingError(exists ? "already_reviewed" : "not_found");
      }
      await auditLog(tx, {
        organizationId: member.organizationId,
        actorId: member.actor.userId,
        action: "payment.rejectRefund",
        entity: "refund",
        entityId: input.refundId,
        before: { status: "requested" },
        after: { status: "rejected" },
        reason,
      });
    },
    client,
  );
}

/**
 * La dueña aprueba la devolución:
 * 1. La marca aprobada (y revisa que no se devuelva más de lo pagado).
 * 2. Si el pago fue por Mercado Pago, pide el reembolso a su API. La clave de
 *    idempotencia es el id de la devolución: reintentar no devuelve dos veces.
 * 3. Registra el asiento que da vuelta el pago por ese monto (si es total, es
 *    el reverso exacto del asiento del pago) y la deja completada.
 * Si Mercado Pago falla, queda "aprobada" sin asiento y se puede reintentar.
 */
export async function approveRefund(
  member: BillingMember,
  refundId: string,
  options: PaymentOptions = {},
): Promise<{ journalEntryId: string }> {
  if (!can(member.actor, "payment.refund")) throw new BillingError("forbidden");
  const { client, now = new Date() } = options;

  // 1. Aprobar (o retomar una aprobada que quedó a medias).
  const approved = await runAs(
    member,
    async (tx) => {
      const refund = await tx.refund.findUnique({ where: { id: refundId } });
      if (!refund) throw new BillingError("not_found");
      if (refund.status === "rejected" || refund.status === "completed") {
        throw new BillingError("already_reviewed");
      }
      const { payment, remaining } = await refundable(tx, refund.paymentId, refund.id);
      if (refund.amount > remaining) throw new BillingError("refund_too_large");
      if (refund.status === "requested") {
        await tx.refund.update({
          where: { id: refund.id },
          data: { status: "approved", approvedById: member.actor.userId, approvedAt: now },
        });
      }
      const gateway =
        payment.method === "mercadopago"
          ? await loadGateway(tx, member.organizationId, options)
          : null;
      if (payment.method === "mercadopago" && (!gateway || !payment.externalId)) {
        throw new BillingError("payments_not_configured");
      }
      return { refund, payment, gateway };
    },
    client,
  );

  // 2. Mercado Pago (fuera de la transacción: es una llamada de red).
  let externalId: string | null = null;
  if (approved.gateway && approved.payment.externalId) {
    try {
      const result = await approved.gateway.gateway.refundPayment(
        approved.payment.externalId,
        approved.refund.amount,
        approved.refund.id,
      );
      externalId = result.id;
    } catch (error) {
      if (error instanceof GatewayError) throw new BillingError("refund_failed");
      throw error;
    }
  }

  // 3. Asiento y cierre.
  return runAs(
    member,
    async (tx) => {
      const { refund, payment } = approved;
      // Otra pestaña pudo terminarla mientras tanto.
      const closed = await tx.refund.updateMany({
        where: { id: refund.id, status: "approved", journalEntryId: null },
        data: { status: "completed", externalId },
      });
      if (closed.count === 0) throw new BillingError("already_reviewed");

      const cash = payment.method === "mercadopago" ? ACCOUNTS.mercadopago : ACCOUNTS.bank;
      const previous = await tx.refund.count({
        where: { paymentId: payment.id, status: "completed", id: { not: refund.id } },
      });
      const isFull = previous === 0 && refund.amount === payment.amount;
      const journalEntryId = await postJournalEntry(tx, {
        organizationId: member.organizationId,
        occurredAt: now,
        description: isFull ? "Devolución del pago" : "Devolución parcial del pago",
        studentId: payment.studentId,
        reference: { type: "refund", refund_id: refund.id, payment_id: payment.id },
        lines: [
          { account: receivable(payment.studentId), debit: refund.amount, credit: 0 },
          { account: cash, debit: 0, credit: refund.amount },
        ],
        // Devolución total: es el reverso exacto del asiento del pago.
        reversesId: isFull ? payment.journalEntryId! : undefined,
      });
      await tx.refund.update({ where: { id: refund.id }, data: { journalEntryId } });

      const refunded = await tx.refund.aggregate({
        where: { paymentId: payment.id, status: "completed" },
        _sum: { amount: true },
      });
      if ((refunded._sum.amount ?? 0) >= payment.amount) {
        await tx.payment.update({ where: { id: payment.id }, data: { status: "refunded" } });
      }

      await auditLog(tx, {
        organizationId: member.organizationId,
        actorId: member.actor.userId,
        action: "payment.refund",
        entity: "refund",
        entityId: refund.id,
        before: { status: refund.status },
        after: { status: "completed", amount: refund.amount, payment_id: payment.id },
        reason: refund.reason,
      });
      await emitEvent(tx, member.organizationId, "payment.refunded", {
        refund_id: refund.id,
        payment_id: payment.id,
        student_id: payment.studentId,
        amount: refund.amount,
        method: payment.method,
      });
      return { journalEntryId };
    },
    client,
  );
}

/** La dueña devuelve directamente (pide y aprueba en un paso). */
export async function refundNow(
  member: BillingMember,
  input: RefundRequestInput,
  options: PaymentOptions = {},
): Promise<{ refundId: string; journalEntryId: string }> {
  if (!can(member.actor, "payment.refund")) throw new BillingError("forbidden");
  const { refundId } = await requestRefund(member, input, options);
  const { journalEntryId } = await approveRefund(member, refundId, options);
  return { refundId, journalEntryId };
}

// ── Lectura ─────────────────────────────────────────────────────────

export type RefundablePayment = {
  id: string;
  studentName: string;
  method: "mercadopago" | "transfer";
  amount: number;
  remaining: number;
  date: Date;
};

/** Pagos aprobados recientes con lo que queda por devolver, para pedir una devolución. */
export async function refundablePayments(
  member: BillingMember,
  { client }: BillingOptions = {},
): Promise<RefundablePayment[]> {
  if (!can(member.actor, "payment.requestRefund")) throw new BillingError("forbidden");
  const rows = await runAs(
    member,
    (tx) =>
      tx.payment.findMany({
        where: { status: "approved", journalEntryId: { not: null } },
        include: {
          student: { select: { user: { select: { name: true } } } },
          refunds: { where: { status: { in: [...COMMITTED] } }, select: { amount: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
    client,
  );
  return rows.map((p) => ({
    id: p.id,
    studentName: p.student.user.name,
    method: p.method,
    amount: p.amount,
    remaining: p.amount - p.refunds.reduce((s, r) => s + r.amount, 0),
    date: p.reconciledAt ?? p.createdAt,
  }));
}

export type RefundRow = {
  id: string;
  studentName: string;
  method: "mercadopago" | "transfer";
  paymentAmount: number;
  amount: number;
  reason: string;
  status: "requested" | "approved" | "rejected" | "completed";
  requestedBy: string;
  createdAt: Date;
};

/** Devoluciones por revisar (pedidas, o aprobadas que quedaron a medias) y las últimas resueltas. */
export async function listRefunds(
  member: BillingMember,
  { client }: BillingOptions = {},
): Promise<{ pending: RefundRow[]; recent: RefundRow[] }> {
  if (!can(member.actor, "payment.requestRefund")) throw new BillingError("forbidden");
  const rows = await runAs(
    member,
    (tx) =>
      tx.refund.findMany({
        include: {
          payment: {
            select: {
              amount: true,
              method: true,
              student: { select: { user: { select: { name: true } } } },
            },
          },
          requestedBy: { select: { name: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    client,
  );
  const all: RefundRow[] = rows.map((r) => ({
    id: r.id,
    studentName: r.payment.student.user.name,
    method: r.payment.method,
    paymentAmount: r.payment.amount,
    amount: r.amount,
    reason: r.reason,
    status: r.status,
    requestedBy: r.requestedBy.name,
    createdAt: r.createdAt,
  }));
  return {
    pending: all.filter((r) => r.status === "requested" || r.status === "approved").reverse(),
    recent: all.filter((r) => r.status === "completed" || r.status === "rejected").slice(0, 10),
  };
}
