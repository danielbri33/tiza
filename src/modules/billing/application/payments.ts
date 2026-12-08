import { z } from "zod";

import { type Tx, withOrg } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { emitEvent } from "@/lib/outbox";
import { isUniqueViolation } from "@/lib/pg-error";
import { can } from "@/modules/identity/domain/permissions";

import { ACCOUNTS, receivable } from "../domain/accounts";
import type { GatewayPayment } from "../infrastructure/mercadopago-client";
import { verifyMercadoPagoSignature } from "../infrastructure/mercadopago-signature";
import { BillingError, type BillingMember, runAs } from "./common";
import { postJournalEntry, studentBalance } from "./ledger";
import { loadGateway, MERCADOPAGO, type PaymentOptions, webhookUrl } from "./payment-settings";

/** Horas que dura un enlace de pago. */
const CHECKOUT_HOURS = 48;

const uuid = z.uuid();

// ── Qué se paga ─────────────────────────────────────────────────────
// external_reference: el id del cargo (SPEC), o "balance:<alumno>" para el saldo.

export type CheckoutTarget =
  { kind: "charge"; chargeId: string } | { kind: "balance"; studentId: string };

export function externalReferenceOf(target: CheckoutTarget): string {
  return target.kind === "charge" ? target.chargeId : `balance:${target.studentId}`;
}

export function parseExternalReference(ref: string | null): CheckoutTarget | null {
  if (!ref) return null;
  if (uuid.safeParse(ref).success) return { kind: "charge", chargeId: ref };
  const [prefix, id] = ref.split(":");
  if (prefix === "balance" && uuid.safeParse(id).success) {
    return { kind: "balance", studentId: id! };
  }
  return null;
}

function assertCanPay(member: BillingMember, studentId: string) {
  const allowed =
    can(member.actor, "billing.pay", { studentId }) || can(member.actor, "billing.record");
  if (!allowed) throw new BillingError("forbidden");
}

/**
 * Crea la preferencia de Checkout Pro y devuelve el enlace de pago. Paga un
 * cargo puntual o todo el saldo adeudado del alumno.
 */
export async function createCheckout(
  member: BillingMember,
  target: CheckoutTarget,
  options: PaymentOptions = {},
): Promise<{ checkoutUrl: string; amount: number }> {
  const { client, now = new Date() } = options;
  const prepared = await runAs(
    member,
    async (tx) => {
      let studentId: string;
      let amount: number;
      let title: string;
      if (target.kind === "charge") {
        const charge = await tx.charge.findUnique({ where: { id: target.chargeId } });
        if (!charge) throw new BillingError("not_found");
        studentId = charge.studentId;
        amount = charge.amount;
        title = charge.description;
      } else {
        studentId = target.studentId;
        const student = await tx.student.findUnique({ where: { id: studentId } });
        if (!student) throw new BillingError("not_found");
        amount = await studentBalance(tx, studentId);
        title = "Saldo pendiente";
      }
      assertCanPay(member, studentId);
      if (amount <= 0) throw new BillingError("nothing_owed");

      const loaded = await loadGateway(tx, member.organizationId, options);
      if (!loaded) throw new BillingError("payments_not_configured");
      const org = await tx.organization.findUniqueOrThrow({
        where: { id: member.organizationId },
        select: { name: true },
      });
      return { loaded, amount, title: `${org.name} · ${title}` };
    },
    client,
  );

  const back = `${appUrl()}/familia/pagos/retorno`;
  const preference = await prepared.loaded.gateway.createPreference({
    title: prepared.title,
    amount: prepared.amount,
    externalReference: externalReferenceOf(target),
    backUrls: { success: back, failure: back, pending: back },
    notificationUrl: webhookUrl(member.organizationId),
    expiresAt: new Date(now.getTime() + CHECKOUT_HOURS * 3600_000),
  });
  return { checkoutUrl: preference.checkoutUrl, amount: prepared.amount };
}

// ── Registrar un pago aprobado ──────────────────────────────────────

export type RecordResult =
  | { outcome: "recorded"; paymentId: string }
  | { outcome: "already_recorded"; paymentId: string }
  | { outcome: "not_approved"; status: string }
  | { outcome: "unknown_reference" };

/**
 * Registra en el ledger un pago de Mercado Pago, ya consultado en su API.
 * Idempotente: payments.external_id es UNIQUE, así que si dos avisos del
 * mismo pago llegan a la vez, solo uno lo registra.
 */
async function recordGatewayPayment(
  tx: Tx,
  organizationId: string,
  payment: GatewayPayment,
  now: Date,
): Promise<RecordResult> {
  const existing = await tx.payment.findUnique({ where: { externalId: payment.id } });
  if (existing) return { outcome: "already_recorded", paymentId: existing.id };
  if (payment.status !== "approved") return { outcome: "not_approved", status: payment.status };

  const target = parseExternalReference(payment.externalReference);
  if (!target) return { outcome: "unknown_reference" };
  const studentId =
    target.kind === "balance"
      ? target.studentId
      : (await tx.charge.findUnique({ where: { id: target.chargeId } }))?.studentId;
  // Un cargo o alumno de otro espacio no aparece aquí (RLS).
  if (!studentId || !(await tx.student.findUnique({ where: { id: studentId } }))) {
    return { outcome: "unknown_reference" };
  }
  if (payment.currency !== "CLP" || !Number.isSafeInteger(payment.amount) || payment.amount <= 0) {
    throw new Error(`Pago ${payment.id} con monto o moneda inválidos.`);
  }

  const occurredAt = payment.approvedAt ?? now;
  const journalEntryId = await postJournalEntry(tx, {
    organizationId,
    occurredAt,
    description: "Pago con Mercado Pago",
    studentId,
    reference: {
      type: "payment",
      provider: MERCADOPAGO,
      external_id: payment.id,
      external_reference: payment.externalReference,
    },
    lines: [
      { account: ACCOUNTS.mercadopago, debit: payment.amount, credit: 0 },
      { account: receivable(studentId), debit: 0, credit: payment.amount },
    ],
  });
  const created = await tx.payment.create({
    data: {
      organizationId,
      studentId,
      amount: payment.amount,
      method: "mercadopago",
      status: "approved",
      externalId: payment.id,
      journalEntryId,
    },
  });
  await emitEvent(tx, organizationId, "payment.received", {
    payment_id: created.id,
    student_id: studentId,
    amount: payment.amount,
    method: "mercadopago",
    external_reference: payment.externalReference,
  });
  return { outcome: "recorded", paymentId: created.id };
}

/** Registra el pago y, si otro aviso lo registró recién, lo informa como ya registrado. */
async function recordOnce(
  organizationId: string,
  payment: GatewayPayment,
  options: PaymentOptions,
  extra?: (tx: Tx, result: RecordResult) => Promise<void>,
): Promise<RecordResult> {
  const { client, now = new Date() } = options;
  try {
    return await withOrg(
      organizationId,
      async (tx) => {
        const result = await recordGatewayPayment(tx, organizationId, payment, now);
        await extra?.(tx, result);
        return result;
      },
      { client },
    );
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const existing = await withOrg(
      organizationId,
      (tx) => tx.payment.findUniqueOrThrow({ where: { externalId: payment.id } }),
      { client },
    );
    const result: RecordResult = { outcome: "already_recorded", paymentId: existing.id };
    if (extra) await withOrg(organizationId, (tx) => extra(tx, result), { client });
    return result;
  }
}

// ── Webhook ─────────────────────────────────────────────────────────

const notificationSchema = z.object({
  id: z.union([z.number(), z.string()]).transform(String),
  type: z.string().optional(),
  action: z.string().optional(),
  data: z.object({ id: z.union([z.number(), z.string()]).transform(String) }).optional(),
});

export type WebhookRequest = {
  xSignature: string | null;
  xRequestId: string | null;
  /** data.id de los query params (lo que firma Mercado Pago). */
  queryDataId: string | null;
  rawBody: string;
};

export type WebhookResponse = { status: number; body: string };

/**
 * Procesa un aviso de Mercado Pago (SPEC, sección 5):
 * 1. Verifica la firma x-signature con la clave del espacio.
 * 2. Guarda el aviso en webhook_events (UNIQUE: un aviso repetido se ignora).
 * 3. Consulta el pago en la API (nunca se confía en el cuerpo del aviso).
 * 4. Si está aprobado, lo registra en el ledger (idempotente por external_id).
 * Si algo falla, responde 500 y el aviso queda "failed": Mercado Pago lo
 * reintenta y esta vez se vuelve a procesar.
 */
export async function handleMercadoPagoWebhook(
  organizationId: string,
  request: WebhookRequest,
  options: PaymentOptions = {},
): Promise<WebhookResponse> {
  const { client, now = new Date() } = options;
  if (!uuid.safeParse(organizationId).success) return { status: 404, body: "not found" };

  const loaded = await withOrg(organizationId, (tx) => loadGateway(tx, organizationId, options), {
    client,
  });
  if (!loaded) return { status: 404, body: "not configured" };

  const valid = verifyMercadoPagoSignature({
    xSignature: request.xSignature,
    xRequestId: request.xRequestId,
    dataId: request.queryDataId,
    secret: loaded.webhookSecret,
  });
  if (!valid) return { status: 401, body: "invalid signature" };

  let raw: unknown;
  try {
    raw = JSON.parse(request.rawBody);
  } catch {
    return { status: 400, body: "invalid json" };
  }
  const parsed = notificationSchema.safeParse(raw);
  if (!parsed.success) return { status: 400, body: "invalid notification" };
  const notification = parsed.data;
  const paymentId = notification.data?.id ?? request.queryDataId;
  // El id firmado (query) tiene que ser el mismo del cuerpo.
  if (request.queryDataId && paymentId !== request.queryDataId) {
    return { status: 400, body: "data.id mismatch" };
  }
  if (notification.type !== "payment" || !paymentId) return { status: 200, body: "ignored" };

  // 2. Guardar el aviso (o encontrar el que ya llegó).
  const event = await withOrg(
    organizationId,
    async (tx) => {
      const found = await tx.webhookEvent.findUnique({
        where: {
          provider_externalEventId: { provider: MERCADOPAGO, externalEventId: notification.id },
        },
      });
      if (found) return { id: found.id, duplicate: found.status === "processed" };
      const created = await tx.webhookEvent.create({
        data: {
          organizationId,
          provider: MERCADOPAGO,
          externalEventId: notification.id,
          payload: raw as object,
        },
      });
      return { id: created.id, duplicate: false };
    },
    { client },
  ).catch(async (error: unknown) => {
    // Dos copias del mismo aviso a la vez: la segunda choca con el UNIQUE.
    if (isUniqueViolation(error)) return { id: null, duplicate: true };
    throw error;
  });
  if (event.duplicate || !event.id) return { status: 200, body: "duplicate" };
  const eventId = event.id;

  // 3 y 4. Consultar el pago y registrarlo.
  try {
    const payment = await loaded.gateway.getPayment(paymentId);
    await recordOnce(organizationId, payment, options, async (tx, result) => {
      await tx.webhookEvent.update({
        where: { id: eventId },
        data: {
          status: "processed",
          processedAt: now,
          paymentId: "paymentId" in result ? result.paymentId : null,
        },
      });
    });
    return { status: 200, body: "ok" };
  } catch (error) {
    await withOrg(
      organizationId,
      (tx) => tx.webhookEvent.update({ where: { id: eventId }, data: { status: "failed" } }),
      { client },
    );
    console.error("Webhook de Mercado Pago falló", { organizationId, paymentId, error });
    return { status: 500, body: "error" };
  }
}

// ── Página de retorno ───────────────────────────────────────────────

export type ReturnStatus =
  | { state: "approved"; amount: number }
  | { state: "pending" }
  | { state: "rejected" }
  | { state: "unknown" };

/**
 * Al volver de Mercado Pago, la familia trae el id del pago. Se consulta en
 * la API y, si está aprobado, se registra (por si el webhook todavía no llega
 * o, en local, no puede llegar). Idempotente con el webhook.
 */
export async function confirmReturnedPayment(
  member: BillingMember,
  paymentId: string,
  options: PaymentOptions = {},
): Promise<ReturnStatus> {
  const { client } = options;
  if (!/^\d{1,30}$/.test(paymentId)) return { state: "unknown" };
  const loaded = await runAs(
    member,
    (tx) => loadGateway(tx, member.organizationId, options),
    client,
  );
  if (!loaded) return { state: "unknown" };

  const payment = await loaded.gateway.getPayment(paymentId);
  const target = parseExternalReference(payment.externalReference);
  if (!target) return { state: "unknown" };
  const studentId =
    target.kind === "balance"
      ? target.studentId
      : await runAs(
          member,
          async (tx) =>
            (await tx.charge.findUnique({ where: { id: target.chargeId } }))?.studentId ?? null,
          client,
        );
  if (!studentId) return { state: "unknown" };
  assertCanPay(member, studentId);

  if (payment.status === "approved") {
    await recordOnce(member.organizationId, payment, options);
    return { state: "approved", amount: payment.amount };
  }
  if (payment.status === "pending" || payment.status === "in_process") return { state: "pending" };
  return { state: "rejected" };
}
