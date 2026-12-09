import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import { handleMercadoPagoWebhook } from "@/modules/billing/application/payments";
import {
  type PaymentOptions,
  saveMercadoPagoCredentials,
} from "@/modules/billing/application/payment-settings";
import {
  approveRefund,
  listRefunds,
  refundablePayments,
  refundNow,
  rejectRefund,
  requestRefund,
} from "@/modules/billing/application/refunds";
import { reconcileTransfer, reportTransfer } from "@/modules/billing/application/transfers";
import {
  GatewayError,
  type GatewayPayment,
  type PaymentGateway,
} from "@/modules/billing/infrastructure/mercadopago-client";
import { signForTests } from "@/modules/billing/infrastructure/mercadopago-signature";
import { loadMember } from "@/modules/identity/application/membership";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbreSeed = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);
const memberships = inCumbreSeed(seed.memberships);
const ownerId = memberships.find((m) => m.role === "owner")!.user_id;
const adminId = memberships.find(
  (m) => m.role === "admin" && memberships.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;
const link = seed.student_guardians.find((sg) =>
  inCumbreSeed(seed.students).some((s) => s.id === sg.student_id),
)!;
const guardianUserId = seed.guardians.find((g) => g.id === link.guardian_id)!.user_id;
const pupilId = link.student_id;

const key = randomBytes(32).toString("base64");
const SECRET = "secreto-webhooks-devoluciones";
const NOW = new Date("2027-10-12T15:00:00Z");

class FakeGateway implements PaymentGateway {
  payments = new Map<string, GatewayPayment>();
  refunds: { paymentId: string; amount: number; key: string }[] = [];
  failNext = false;
  async createPreference(): Promise<{ id: string; checkoutUrl: string }> {
    throw new Error("no se usa aquí");
  }
  async getPayment(id: string) {
    return this.payments.get(id)!;
  }
  async refundPayment(paymentId: string, amount: number, idempotencyKey: string) {
    this.refunds.push({ paymentId, amount, key: idempotencyKey });
    if (this.failNext) {
      this.failNext = false;
      throw new GatewayError("Mercado Pago no responde", 503);
    }
    return { id: `refund-${idempotencyKey}`, amount, status: "approved" };
  }
}

let nextPaymentId = 9_000_000_000;

describe("Devoluciones", () => {
  let app: PrismaClient;
  const gateway = new FakeGateway();
  const options = (): PaymentOptions => ({
    client: app,
    key,
    now: NOW,
    gatewayFactory: () => gateway,
  });
  const inCumbre = <T>(fn: (tx: Tx) => Promise<T>) => withOrg(CUMBRE, fn, { client: app });
  const as = async (userId: string) => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });
  const rawBalance = (studentId: string) =>
    inCumbre(async (tx) => {
      const lines = await tx.journalLine.findMany({
        where: { account: `receivable:${studentId}` },
      });
      return lines.reduce((s, l) => s + l.debit - l.credit, 0);
    });
  const refundRow = (id: string) =>
    inCumbre((tx) => tx.refund.findUniqueOrThrow({ where: { id } }));

  /** Un pago por transferencia ya conciliado. */
  const transferPayment = async (amount: number) => {
    const { paymentId } = await reportTransfer(
      await as(guardianUserId),
      { studentId: pupilId, amount, transferredOn: "2027-10-11" },
      { client: app, now: NOW },
    );
    await reconcileTransfer(
      await as(adminId),
      { paymentId, receivedAmount: amount },
      { client: app, now: NOW },
    );
    return paymentId;
  };

  /** Un pago aprobado de Mercado Pago, registrado por el webhook. */
  const mpPayment = async (amount: number) => {
    const id = String(nextPaymentId++);
    gateway.payments.set(id, {
      id,
      status: "approved",
      amount,
      currency: "CLP",
      externalReference: `balance:${pupilId}`,
      approvedAt: NOW,
    });
    const requestId = randomUUID();
    await handleMercadoPagoWebhook(
      CUMBRE,
      {
        xSignature: signForTests(SECRET, id, requestId, String(Date.now())),
        xRequestId: requestId,
        queryDataId: id,
        rawBody: JSON.stringify({ id: randomUUID(), type: "payment", data: { id } }),
      },
      options(),
    );
    return inCumbre((tx) => tx.payment.findUniqueOrThrow({ where: { externalId: id } }));
  };

  beforeAll(async () => {
    ({ app } = await connectAndSeed());
    await saveMercadoPagoCredentials(
      await as(ownerId),
      { accessToken: "TEST-token-devoluciones", webhookSecret: SECRET, liveMode: false },
      { client: app, key },
    );
  });

  afterAll(async () => {
    await app.$disconnect();
  });

  it("el admin pide una devolución parcial; no toca el libro hasta que la dueña la aprueba", async () => {
    const paymentId = await transferPayment(60_000);
    const admin = await as(adminId);
    const before = await rawBalance(pupilId);

    const { refundId } = await requestRefund(
      admin,
      { paymentId, amount: 22_000, reason: "Clase cancelada por la academia" },
      { client: app },
    );
    expect(await refundRow(refundId)).toMatchObject({ status: "requested", amount: 22_000 });
    expect(await rawBalance(pupilId)).toBe(before);
    expect((await listRefunds(admin, { client: app })).pending.map((r) => r.id)).toContain(
      refundId,
    );

    // El admin no aprueba.
    await expect(approveRefund(admin, refundId, options())).rejects.toMatchObject({
      code: "forbidden",
    });

    const { journalEntryId } = await approveRefund(await as(ownerId), refundId, options());
    expect(await refundRow(refundId)).toMatchObject({ status: "completed", journalEntryId });
    // Vuelve a deber lo devuelto; sale del banco.
    expect(await rawBalance(pupilId)).toBe(before + 22_000);
    const entry = await inCumbre((tx) =>
      tx.journalEntry.findUniqueOrThrow({
        where: { id: journalEntryId },
        include: { lines: true },
      }),
    );
    expect(entry.reversesId).toBeNull();
    expect(entry.lines.find((l) => l.account === "cash:bank")?.credit).toBe(22_000);

    const audit = await inCumbre((tx) =>
      tx.auditLog.findFirstOrThrow({ where: { action: "payment.refund", entityId: refundId } }),
    );
    expect(audit.reason).toBe("Clase cancelada por la academia");
    // Transferencia: no se llama a Mercado Pago.
    expect(gateway.refunds).toHaveLength(0);

    const payment = await inCumbre((tx) =>
      tx.payment.findUniqueOrThrow({ where: { id: paymentId } }),
    );
    expect(payment.status).toBe("approved");
    const listed = (await refundablePayments(admin, { client: app })).find(
      (p) => p.id === paymentId,
    );
    expect(listed?.remaining).toBe(38_000);
  });

  it("nunca se devuelve más de lo pagado", async () => {
    const paymentId = await transferPayment(10_000);
    const admin = await as(adminId);
    const owner = await as(ownerId);

    await expect(
      requestRefund(
        admin,
        { paymentId, amount: 10_001, reason: "Prueba de monto" },
        { client: app },
      ),
    ).rejects.toMatchObject({ code: "refund_too_large" });
    await expect(
      requestRefund(admin, { paymentId, amount: 1000, reason: "no" }, { client: app }),
    ).rejects.toMatchObject({ code: "reason_required" });

    // Dos pedidos de 6.000 caben por separado, pero no juntos.
    const a = await requestRefund(
      admin,
      { paymentId, amount: 6000, reason: "Pedido uno" },
      { client: app },
    );
    const b = await requestRefund(
      admin,
      { paymentId, amount: 6000, reason: "Pedido dos" },
      { client: app },
    );
    await approveRefund(owner, a.refundId, options());
    await expect(approveRefund(owner, b.refundId, options())).rejects.toMatchObject({
      code: "refund_too_large",
    });

    // Lo que queda (4.000) la deja devuelta por completo.
    await refundNow(owner, { paymentId, amount: 4000, reason: "Resto del pago" }, options());
    const payment = await inCumbre((tx) =>
      tx.payment.findUniqueOrThrow({ where: { id: paymentId } }),
    );
    expect(payment.status).toBe("refunded");
    await expect(
      requestRefund(admin, { paymentId, amount: 1, reason: "Ya no queda nada" }, { client: app }),
    ).rejects.toMatchObject({ code: "not_refundable" });
  });

  it("Mercado Pago: la devolución total llama a su API y es el reverso del pago", async () => {
    const payment = await mpPayment(30_000);
    const before = await rawBalance(pupilId);
    const { refundId, journalEntryId } = await refundNow(
      await as(ownerId),
      { paymentId: payment.id, amount: 30_000, reason: "Se retiró antes de empezar" },
      options(),
    );

    expect(gateway.refunds.at(-1)).toEqual({
      paymentId: payment.externalId,
      amount: 30_000,
      key: refundId,
    });
    expect(await refundRow(refundId)).toMatchObject({
      status: "completed",
      externalId: `refund-${refundId}`,
    });
    const entry = await inCumbre((tx) =>
      tx.journalEntry.findUniqueOrThrow({
        where: { id: journalEntryId },
        include: { lines: true },
      }),
    );
    expect(entry.reversesId).toBe(payment.journalEntryId);
    expect(entry.lines.find((l) => l.account === "cash:mercadopago")?.credit).toBe(30_000);
    expect(await rawBalance(pupilId)).toBe(before + 30_000);
  });

  it("si Mercado Pago falla, queda aprobada sin asiento y el reintento no devuelve dos veces", async () => {
    const payment = await mpPayment(15_000);
    const owner = await as(ownerId);
    const { refundId } = await requestRefund(
      await as(adminId),
      { paymentId: payment.id, amount: 5_000, reason: "Descuento mal aplicado" },
      { client: app },
    );

    gateway.failNext = true;
    await expect(approveRefund(owner, refundId, options())).rejects.toMatchObject({
      code: "refund_failed",
    });
    expect(await refundRow(refundId)).toMatchObject({ status: "approved", journalEntryId: null });

    await approveRefund(owner, refundId, options());
    expect(await refundRow(refundId)).toMatchObject({ status: "completed" });
    // Las dos llamadas usan la misma clave: Mercado Pago devuelve una sola vez.
    const calls = gateway.refunds.filter((r) => r.key === refundId);
    expect(calls).toHaveLength(2);
    const entries = await inCumbre((tx) =>
      tx.journalEntry.count({ where: { reference: { path: ["refund_id"], equals: refundId } } }),
    );
    expect(entries).toBe(1);
  });

  it("aprobar dos veces a la vez deja un solo asiento", async () => {
    const paymentId = await transferPayment(8_000);
    const owner = await as(ownerId);
    const { refundId } = await requestRefund(
      await as(adminId),
      { paymentId, amount: 8_000, reason: "Pago duplicado" },
      { client: app },
    );
    const results = await Promise.allSettled([
      approveRefund(owner, refundId, options()),
      approveRefund(owner, refundId, options()),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const entries = await inCumbre((tx) =>
      tx.journalEntry.count({ where: { reference: { path: ["refund_id"], equals: refundId } } }),
    );
    expect(entries).toBe(1);
  });

  it("la dueña puede rechazarla con motivo; después no se aprueba", async () => {
    const paymentId = await transferPayment(5_000);
    const owner = await as(ownerId);
    const { refundId } = await requestRefund(
      await as(adminId),
      { paymentId, amount: 5_000, reason: "La familia lo pidió" },
      { client: app },
    );
    await expect(
      rejectRefund(owner, { refundId, reason: "x" }, { client: app }),
    ).rejects.toMatchObject({ code: "reason_required" });
    await rejectRefund(owner, { refundId, reason: "La clase sí se hizo" }, { client: app });
    expect(await refundRow(refundId)).toMatchObject({ status: "rejected" });
    await expect(approveRefund(owner, refundId, options())).rejects.toMatchObject({
      code: "already_reviewed",
    });
  });

  it("la familia no pide ni ve devoluciones; una transferencia por conciliar no se devuelve", async () => {
    const family = await as(guardianUserId);
    const { paymentId } = await reportTransfer(
      family,
      { studentId: pupilId, amount: 3_000, transferredOn: "2027-10-11" },
      { client: app, now: NOW },
    );
    await expect(
      requestRefund(
        family,
        { paymentId, amount: 1_000, reason: "Quiero mi plata" },
        { client: app },
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(listRefunds(family, { client: app })).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      requestRefund(
        await as(adminId),
        { paymentId, amount: 1_000, reason: "Por conciliar aún" },
        { client: app },
      ),
    ).rejects.toMatchObject({ code: "not_refundable" });
  });
});
