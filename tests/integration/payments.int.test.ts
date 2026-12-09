import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import { studentBalance } from "@/modules/billing/application/ledger";
import {
  confirmReturnedPayment,
  createCheckout,
  handleMercadoPagoWebhook,
} from "@/modules/billing/application/payments";
import {
  type PaymentOptions,
  saveMercadoPagoCredentials,
} from "@/modules/billing/application/payment-settings";
import { sellPackage } from "@/modules/billing/application/sales";
import type {
  GatewayPayment,
  PaymentGateway,
  PreferenceInput,
} from "@/modules/billing/infrastructure/mercadopago-client";
import { signForTests } from "@/modules/billing/infrastructure/mercadopago-signature";
import { loadMember } from "@/modules/identity/application/membership";

import { CUMBRE, IGNACIO, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbreSeed = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);
const ownerId = inCumbreSeed(seed.memberships).find((m) => m.role === "owner")!.user_id;
const packagePlan = inCumbreSeed(seed.plans).find((p) => p.kind === "package")!;

/** Apoderada con su pupilo, y un alumno ajeno. */
const link = seed.student_guardians.find((sg) =>
  inCumbreSeed(seed.students).some((s) => s.id === sg.student_id),
)!;
const guardianUserId = seed.guardians.find((g) => g.id === link.guardian_id)!.user_id;
const pupilId = link.student_id;
const strangerId = inCumbreSeed(seed.students).find(
  (s) =>
    !seed.student_guardians.some(
      (sg) => sg.guardian_id === link.guardian_id && sg.student_id === s.id,
    ),
)!.id;

const key = randomBytes(32).toString("base64");
const SECRET = "secreto-webhooks-pruebas-pagos";

/** Mercado Pago de mentira: guarda las preferencias y responde los pagos que le cargamos. */
class FakeGateway implements PaymentGateway {
  preferences: PreferenceInput[] = [];
  payments = new Map<string, GatewayPayment>();
  failNext = false;
  async createPreference(input: PreferenceInput) {
    this.preferences.push(input);
    return { id: `pref-${this.preferences.length}`, checkoutUrl: "https://mp.test/checkout" };
  }
  async getPayment(id: string) {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("Mercado Pago no responde");
    }
    const payment = this.payments.get(id);
    if (!payment) throw new Error(`pago ${id} no existe`);
    return payment;
  }
  async refundPayment(): Promise<{ id: string; amount: number; status: string }> {
    throw new Error("no se usa aquí");
  }
}

let nextPaymentId = 7_000_000_000;

describe("Pagos con Mercado Pago", () => {
  let app: PrismaClient;
  const gateway = new FakeGateway();
  const options = (): PaymentOptions => ({ client: app, key, gatewayFactory: () => gateway });
  const inCumbre = <T>(fn: (tx: Tx) => Promise<T>) => withOrg(CUMBRE, fn, { client: app });
  const as = async (userId: string) => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });
  /** Saldo calculado directo en SQL (no depende de balanceOf). */
  const rawBalance = (studentId: string) =>
    inCumbre(async (tx) => {
      const lines = await tx.journalLine.findMany({
        where: { account: `receivable:${studentId}` },
      });
      return lines.reduce((s, l) => s + l.debit - l.credit, 0);
    });

  /** Carga un pago en el Mercado Pago falso y devuelve su id. */
  const mpPayment = (externalReference: string, amount: number, status = "approved") => {
    const id = String(nextPaymentId++);
    gateway.payments.set(id, {
      id,
      status,
      amount,
      currency: "CLP",
      externalReference,
      approvedAt: status === "approved" ? new Date("2027-03-02T15:00:00Z") : null,
    });
    return id;
  };

  /** Aviso firmado como lo manda Mercado Pago. */
  const notify = (paymentId: string, notificationId = randomUUID(), secret = SECRET) => {
    const requestId = randomUUID();
    return handleMercadoPagoWebhook(
      CUMBRE,
      {
        xSignature: signForTests(secret, paymentId, requestId, String(Date.now())),
        xRequestId: requestId,
        queryDataId: paymentId,
        rawBody: JSON.stringify({
          id: notificationId,
          type: "payment",
          action: "payment.updated",
          data: { id: paymentId },
        }),
      },
      options(),
    );
  };

  let chargeId: string;
  const owed = packagePlan.price;

  beforeAll(async () => {
    ({ app } = await connectAndSeed());
    const owner = await as(ownerId);
    await saveMercadoPagoCredentials(
      owner,
      { accessToken: "TEST-token-de-pruebas-de-pagos", webhookSecret: SECRET, liveMode: false },
      { client: app, key },
    );
    // Un cargo nuevo y conocido para el pupilo: le venden un paquete.
    ({ chargeId } = await sellPackage(
      owner,
      { studentId: pupilId, planId: packagePlan.id },
      { client: app, now: new Date("2027-03-01T15:00:00Z") },
    ));
  });

  afterAll(async () => {
    await app.$disconnect();
  });

  describe("preferencia de pago", () => {
    it("la familia paga un cargo de su pupilo: external_reference = id del cargo", async () => {
      const guardian = await as(guardianUserId);
      const result = await createCheckout(guardian, { kind: "charge", chargeId }, options());
      expect(result).toEqual({ checkoutUrl: "https://mp.test/checkout", amount: owed });
      const pref = gateway.preferences.at(-1)!;
      expect(pref).toMatchObject({ amount: owed, externalReference: chargeId });
      expect(pref.notificationUrl).toMatch(new RegExp(`/api/webhooks/mercadopago/${CUMBRE}$`));
      expect(pref.backUrls.success).toMatch(/\/familia\/pagos\/retorno$/);
    });

    it("puede pagar todo el saldo de una vez", async () => {
      const guardian = await as(guardianUserId);
      // Otros archivos de test pueden dejar a la pupila con saldo a favor.
      while ((await rawBalance(pupilId)) <= 0) {
        await sellPackage(
          await as(ownerId),
          { studentId: pupilId, planId: packagePlan.id },
          { client: app },
        );
      }
      const balance = await rawBalance(pupilId);
      const result = await createCheckout(
        guardian,
        { kind: "balance", studentId: pupilId },
        options(),
      );
      expect(result.amount).toBe(balance);
      expect(gateway.preferences.at(-1)!.externalReference).toBe(`balance:${pupilId}`);
    });

    it("no puede pagar cargos de alumnos ajenos", async () => {
      const guardian = await as(guardianUserId);
      await expect(
        createCheckout(guardian, { kind: "balance", studentId: strangerId }, options()),
      ).rejects.toMatchObject({ code: "forbidden" });
    });
  });

  describe("webhook", () => {
    it("un pago aprobado queda en el ledger y baja el saldo", async () => {
      const before = await rawBalance(pupilId);
      const paymentId = mpPayment(chargeId, 50000);
      expect(await notify(paymentId)).toEqual({ status: 200, body: "ok" });

      const payment = await inCumbre((tx) =>
        tx.payment.findUniqueOrThrow({
          where: { externalId: paymentId },
          include: { journalEntry: { include: { lines: true } } },
        }),
      );
      expect(payment).toMatchObject({
        studentId: pupilId,
        amount: 50000,
        method: "mercadopago",
        status: "approved",
      });
      expect(payment.journalEntry!.lines.map((l) => [l.account, l.debit, l.credit])).toEqual(
        expect.arrayContaining([
          ["cash:mercadopago", 50000, 0],
          [`receivable:${pupilId}`, 0, 50000],
        ]),
      );
      // Pago parcial: queda la diferencia.
      expect(await rawBalance(pupilId)).toBe(before - 50000);
      expect(await inCumbre((tx) => studentBalance(tx, pupilId))).toBe(before - 50000);
    });

    it("el mismo aviso repetido no registra dos veces", async () => {
      const paymentId = mpPayment(chargeId, 1000);
      const notificationId = randomUUID();
      await notify(paymentId, notificationId);
      expect(await notify(paymentId, notificationId)).toEqual({ status: 200, body: "duplicate" });
      expect(await inCumbre((tx) => tx.payment.count({ where: { externalId: paymentId } }))).toBe(
        1,
      );
      expect(
        await inCumbre((tx) =>
          tx.webhookEvent.count({ where: { externalEventId: notificationId } }),
        ),
      ).toBe(1);
    });

    it("dos avisos distintos del mismo pago (created y updated) tampoco", async () => {
      const paymentId = mpPayment(chargeId, 2000);
      await notify(paymentId);
      await notify(paymentId);
      expect(await inCumbre((tx) => tx.payment.count({ where: { externalId: paymentId } }))).toBe(
        1,
      );
    });

    it("avisos simultáneos del mismo pago: un solo registro", async () => {
      const paymentId = mpPayment(chargeId, 3000);
      const results = await Promise.all([notify(paymentId), notify(paymentId), notify(paymentId)]);
      expect(results.every((r) => r.status === 200)).toBe(true);
      expect(await inCumbre((tx) => tx.payment.count({ where: { externalId: paymentId } }))).toBe(
        1,
      );
    });

    it("rechaza una firma inválida sin guardar nada", async () => {
      const paymentId = mpPayment(chargeId, 4000);
      const notificationId = randomUUID();
      expect(await notify(paymentId, notificationId, "otra-clave")).toMatchObject({
        status: 401,
      });
      expect(
        await inCumbre((tx) =>
          tx.webhookEvent.count({ where: { externalEventId: notificationId } }),
        ),
      ).toBe(0);
    });

    it("un pago rechazado o pendiente no toca el ledger", async () => {
      const before = await rawBalance(pupilId);
      await notify(mpPayment(chargeId, 5000, "rejected"));
      await notify(mpPayment(chargeId, 5000, "pending"));
      expect(await rawBalance(pupilId)).toBe(before);
    });

    it("si la API falla, responde 500 y el reintento lo registra", async () => {
      const paymentId = mpPayment(chargeId, 6000);
      const notificationId = randomUUID();
      gateway.failNext = true;
      expect((await notify(paymentId, notificationId)).status).toBe(500);
      expect(
        await inCumbre((tx) =>
          tx.webhookEvent.findFirstOrThrow({ where: { externalEventId: notificationId } }),
        ),
      ).toMatchObject({ status: "failed" });

      expect(await notify(paymentId, notificationId)).toEqual({ status: 200, body: "ok" });
      const event = await inCumbre((tx) =>
        tx.webhookEvent.findFirstOrThrow({ where: { externalEventId: notificationId } }),
      );
      expect(event.status).toBe("processed");
      expect(event.paymentId).not.toBeNull();
    });

    it("un cargo de otro espacio no se registra aquí", async () => {
      const otherCharge = seed.journal_entries.find(
        (e) => e.organization_id === IGNACIO && e.student_id,
      );
      const ref = otherCharge ? `balance:${otherCharge.student_id}` : `balance:${randomUUID()}`;
      const paymentId = mpPayment(ref, 7000);
      await notify(paymentId);
      expect(await inCumbre((tx) => tx.payment.count({ where: { externalId: paymentId } }))).toBe(
        0,
      );
    });

    it("un espacio sin Mercado Pago responde 404", async () => {
      const result = await handleMercadoPagoWebhook(
        IGNACIO,
        { xSignature: null, xRequestId: null, queryDataId: "1", rawBody: "{}" },
        options(),
      );
      expect(result.status).toBe(404);
    });
  });

  describe("página de retorno", () => {
    it("registra el pago aprobado si el webhook aún no llegó, sin duplicar después", async () => {
      const guardian = await as(guardianUserId);
      const paymentId = mpPayment(`balance:${pupilId}`, 8000);
      expect(await confirmReturnedPayment(guardian, paymentId, options())).toEqual({
        state: "approved",
        amount: 8000,
        booking: null,
      });
      await notify(paymentId);
      expect(await inCumbre((tx) => tx.payment.count({ where: { externalId: paymentId } }))).toBe(
        1,
      );
    });

    it("no deja ver pagos de alumnos ajenos", async () => {
      const guardian = await as(guardianUserId);
      const paymentId = mpPayment(`balance:${strangerId}`, 9000);
      await expect(confirmReturnedPayment(guardian, paymentId, options())).rejects.toMatchObject({
        code: "forbidden",
      });
    });
  });
});
