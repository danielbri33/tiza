import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import {
  confirmReturnedPayment,
  createCheckout,
  handleMercadoPagoWebhook,
} from "@/modules/billing/application/payments";
import {
  bookingBlockSetting,
  type PaymentOptions,
  saveBookingBlockSetting,
  saveMercadoPagoCredentials,
} from "@/modules/billing/application/payment-settings";
import type {
  GatewayPayment,
  PaymentGateway,
  PreferenceInput,
} from "@/modules/billing/infrastructure/mercadopago-client";
import { signForTests } from "@/modules/billing/infrastructure/mercadopago-signature";
import { loadMember } from "@/modules/identity/application/membership";
import { listFreeSlots } from "@/modules/scheduling/application/availability";
import { confirmBooking, holdSlot } from "@/modules/scheduling/application/booking";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbreSeed = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);
const ownerId = inCumbreSeed(seed.memberships).find((m) => m.role === "owner")!.user_id;
const teacher = inCumbreSeed(seed.teachers).find((t) => t.id.startsWith("1558db6b"))!;
const singlePlan = inCumbreSeed(seed.plans).find((p) => p.kind === "single")!;
const subject = inCumbreSeed(seed.subjects)[0]!;

const link = seed.student_guardians.find((sg) =>
  inCumbreSeed(seed.students).some((s) => s.id === sg.student_id),
)!;
const guardianUserId = seed.guardians.find((g) => g.id === link.guardian_id)!.user_id;
const pupilId = link.student_id;
const notMine = inCumbreSeed(seed.students).find(
  (s) =>
    !seed.student_guardians.some(
      (sg) => sg.guardian_id === link.guardian_id && sg.student_id === s.id,
    ),
)!;

const key = randomBytes(32).toString("base64");
const SECRET = "secreto-webhooks-clase-suelta";

// Agosto 2027 (UTC-4 en invierno): este archivo reserva la semana del 9 al 15 con este profe.
const NOW = new Date("2027-08-02T15:00:00Z");
const WEEK = { from: new Date("2027-08-09T04:00:00Z"), to: new Date("2027-08-15T04:00:00Z") };
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

class FakeGateway implements PaymentGateway {
  preferences: PreferenceInput[] = [];
  payments = new Map<string, GatewayPayment>();
  async createPreference(input: PreferenceInput) {
    this.preferences.push(input);
    return { id: `pref-${this.preferences.length}`, checkoutUrl: "https://mp.test/checkout" };
  }
  async getPayment(id: string) {
    const payment = this.payments.get(id);
    if (!payment) throw new Error(`pago ${id} no existe`);
    return payment;
  }
  async refundPayment(): Promise<{ id: string; amount: number; status: string }> {
    throw new Error("no se usa aquí");
  }
}

let nextPaymentId = 8_000_000_000;

describe("Clase suelta pagada en línea", () => {
  let app: PrismaClient;
  const gateway = new FakeGateway();
  const options = (now = NOW): PaymentOptions => ({
    client: app,
    key,
    now,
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

  let slots: Date[] = [];
  let nextSlot = 0;
  /** Un horario libre de 60 min distinto para cada test. */
  const slot = () => slots[nextSlot++]!;

  /** La apoderada retiene un horario y va a pagar. */
  const holdAndCheckout = async (startsAt = slot()) => {
    const guardian = await as(guardianUserId);
    const hold = await holdSlot(
      guardian,
      { teacherId: teacher.id, studentId: pupilId, startsAt, durationMinutes: 60 },
      { client: app, now: NOW },
    );
    const checkout = await createCheckout(
      guardian,
      { kind: "hold", holdId: hold.id, subjectId: subject.id, modality: "online" },
      options(),
    );
    return { hold, checkout, startsAt, preference: gateway.preferences.at(-1)! };
  };

  const approve = (holdId: string, amount = singlePlan.price) => {
    const id = String(nextPaymentId++);
    gateway.payments.set(id, {
      id,
      status: "approved",
      amount,
      currency: "CLP",
      externalReference: `hold:${holdId}`,
      approvedAt: NOW,
    });
    return id;
  };

  const notify = (paymentId: string, now = NOW) => {
    const requestId = randomUUID();
    return handleMercadoPagoWebhook(
      CUMBRE,
      {
        xSignature: signForTests(SECRET, paymentId, requestId, String(Date.now())),
        xRequestId: requestId,
        queryDataId: paymentId,
        rawBody: JSON.stringify({
          id: randomUUID(),
          type: "payment",
          action: "payment.updated",
          data: { id: paymentId },
        }),
      },
      options(now),
    );
  };

  const lessonsOfHold = (holdId: string) =>
    inCumbre((tx) =>
      tx.lessonEvent.findMany({
        where: { type: "created", data: { path: ["holdId"], equals: holdId } },
      }),
    );

  let originalBlock: number | null = null;

  beforeAll(async () => {
    ({ app } = await connectAndSeed());
    const owner = await as(ownerId);
    // Otros archivos dejan deudas vencidas a la pupila: aquí no se prueba el bloqueo.
    originalBlock = await bookingBlockSetting(owner, { client: app });
    await saveBookingBlockSetting(owner, null, { client: app });
    await saveMercadoPagoCredentials(
      owner,
      { accessToken: "TEST-token-clase-suelta", webhookSecret: SECRET, liveMode: false },
      { client: app, key },
    );
    slots = (
      await listFreeSlots(
        owner,
        { teacherId: teacher.id, ...WEEK, durationMinutes: 60, stepMinutes: 120 },
        { client: app, now: NOW },
      )
    ).map((s) => s.startsAt);
    expect(slots.length).toBeGreaterThanOrEqual(8);
  });

  afterAll(async () => {
    await saveBookingBlockSetting(await as(ownerId), originalBlock, { client: app });
    await app.$disconnect();
  });

  it("crea el pago por el precio de la clase, que vence junto con la retención", async () => {
    const { hold, checkout, preference } = await holdAndCheckout();
    expect(checkout.amount).toBe(singlePlan.price);
    expect(preference.amount).toBe(singlePlan.price);
    expect(preference.externalReference).toBe(`hold:${hold.id}`);
    expect(preference.expiresAt).toEqual(hold.expiresAt);
    expect(preference.title).toContain(subject.name);

    const saved = await inCumbre((tx) => tx.slotHold.findUniqueOrThrow({ where: { id: hold.id } }));
    expect(saved).toMatchObject({ subjectId: subject.id, modality: "online", status: "active" });
  });

  it("al aprobarse el pago se reserva la clase con su cargo, y el saldo no cambia", async () => {
    const before = await rawBalance(pupilId);
    const { hold, startsAt } = await holdAndCheckout();
    const paymentId = approve(hold.id);

    expect(await notify(paymentId)).toEqual({ status: 200, body: "ok" });

    const [event] = await lessonsOfHold(hold.id);
    const lesson = await inCumbre((tx) =>
      tx.lesson.findUniqueOrThrow({
        where: { id: event!.lessonId },
        include: { attendees: true },
      }),
    );
    expect(lesson).toMatchObject({
      teacherId: teacher.id,
      subjectId: subject.id,
      modality: "online",
      packageId: null,
      startsAt,
    });
    expect(lesson.attendees.map((a) => a.studentId)).toEqual([pupilId]);
    expect(event!.actorId).toBeNull();

    const payment = await inCumbre((tx) =>
      tx.payment.findUniqueOrThrow({ where: { externalId: paymentId } }),
    );
    expect(payment).toMatchObject({ studentId: pupilId, amount: singlePlan.price });
    // Cargo de la clase (debe) y pago (haber) se compensan.
    expect(await rawBalance(pupilId)).toBe(before);

    const saved = await inCumbre((tx) => tx.slotHold.findUniqueOrThrow({ where: { id: hold.id } }));
    expect(saved.status).toBe("confirmed");
  });

  it("un aviso repetido y la página de retorno no reservan dos veces", async () => {
    const { hold } = await holdAndCheckout();
    const paymentId = approve(hold.id);
    await notify(paymentId);
    await notify(paymentId);
    const back = await confirmReturnedPayment(await as(guardianUserId), paymentId, options());

    expect(back).toEqual({ state: "approved", amount: singlePlan.price, booking: "booked" });
    expect(await lessonsOfHold(hold.id)).toHaveLength(1);
  });

  it("si la retención venció pero el horario sigue libre, la clase se reserva igual", async () => {
    const { hold } = await holdAndCheckout();
    const paymentId = approve(hold.id);
    // El pago llega 30 minutos después (la retención duraba 10).
    expect(await notify(paymentId, later(30))).toEqual({ status: 200, body: "ok" });
    expect(await lessonsOfHold(hold.id)).toHaveLength(1);
  });

  it("si otra persona tomó el horario, el pago queda como saldo a favor y se avisa", async () => {
    const owner = await as(ownerId);
    const { hold, startsAt } = await holdAndCheckout();
    const before = await rawBalance(pupilId);

    // Venció la retención y la academia reservó ese horario para otro alumno.
    const other = await holdSlot(
      owner,
      { teacherId: teacher.id, studentId: notMine.id, startsAt, durationMinutes: 60 },
      { client: app, now: later(15) },
    );
    await confirmBooking(
      owner,
      { holdId: other.id, subjectId: subject.id, modality: "in_person", payWith: "single" },
      { client: app, now: later(15) },
    );

    const paymentId = approve(hold.id);
    expect(await notify(paymentId, later(20))).toEqual({ status: 200, body: "ok" });

    expect(await lessonsOfHold(hold.id)).toHaveLength(0);
    expect(await rawBalance(pupilId)).toBe(before - singlePlan.price);
    const payment = await inCumbre((tx) =>
      tx.payment.findUniqueOrThrow({ where: { externalId: paymentId } }),
    );
    const events = await inCumbre((tx) =>
      tx.outboxEvent.findMany({
        where: {
          type: "booking.payment_unapplied",
          payload: { path: ["payment_id"], equals: payment.id },
        },
      }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toMatchObject({ hold_id: hold.id, reason: "slot_taken" });

    const back = await confirmReturnedPayment(await as(guardianUserId), paymentId, options());
    expect(back).toMatchObject({ state: "approved", booking: "unapplied" });
  });

  it("si otra persona tiene el horario retenido en ese momento, tampoco se reserva", async () => {
    const owner = await as(ownerId);
    const { hold, startsAt } = await holdAndCheckout();
    await holdSlot(
      owner,
      { teacherId: teacher.id, studentId: notMine.id, startsAt, durationMinutes: 60 },
      { client: app, now: later(12) },
    );
    const paymentId = approve(hold.id);
    await notify(paymentId, later(14));
    expect(await lessonsOfHold(hold.id)).toHaveLength(0);
  });

  it("no crea el pago si la retención ya venció", async () => {
    const guardian = await as(guardianUserId);
    const hold = await holdSlot(
      guardian,
      { teacherId: teacher.id, studentId: pupilId, startsAt: slot(), durationMinutes: 60 },
      { client: app, now: NOW },
    );
    await expect(
      createCheckout(
        guardian,
        { kind: "hold", holdId: hold.id, subjectId: subject.id, modality: "online" },
        options(later(11)),
      ),
    ).rejects.toMatchObject({ code: "hold_expired" });
  });

  it("una familia no paga la retención de un alumno ajeno", async () => {
    const owner = await as(ownerId);
    const hold = await holdSlot(
      owner,
      { teacherId: teacher.id, studentId: notMine.id, startsAt: slot(), durationMinutes: 60 },
      { client: app, now: NOW },
    );
    await expect(
      createCheckout(
        await as(guardianUserId),
        { kind: "hold", holdId: hold.id, subjectId: subject.id, modality: "online" },
        options(),
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});
