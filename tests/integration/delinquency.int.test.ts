import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import {
  agingByStudent,
  debtBlock,
  delinquencyPanel,
  reminderFor,
  sendRemindersForOrg,
} from "@/modules/billing/application/delinquency";
import { postJournalEntry } from "@/modules/billing/application/ledger";
import {
  bookingBlockSetting,
  saveBookingBlockSetting,
} from "@/modules/billing/application/payment-settings";
import { familyBilling } from "@/modules/billing/application/statement";
import { ACCOUNTS, receivable } from "@/modules/billing/domain/accounts";
import { saleLines } from "@/modules/billing/domain/products";
import { loadMember } from "@/modules/identity/application/membership";
import { listFreeSlots } from "@/modules/scheduling/application/availability";
import { holdSlot, releaseHold } from "@/modules/scheduling/application/booking";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbreSeed = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);
const memberships = inCumbreSeed(seed.memberships);
const ownerId = memberships.find((m) => m.role === "owner")!.user_id;
const adminId = memberships.find(
  (m) => m.role === "admin" && memberships.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;
const guardian = seed.guardians.find((g) =>
  seed.student_guardians.some(
    (sg) =>
      sg.guardian_id === g.id && inCumbreSeed(seed.students).some((s) => s.id === sg.student_id),
  ),
)!;
const teacher = inCumbreSeed(seed.teachers).find((t) => t.id.startsWith("1558db6b"))!;

// 10 de noviembre de 2027, 12:00 en Chile (UTC-3).
const NOW = new Date("2027-11-10T15:00:00Z");
const TODAY = "2027-11-10";
const day = (offset: number) =>
  new Date(Date.UTC(2027, 10, 10 + offset)).toISOString().slice(0, 10);

describe("Morosidad, recordatorios y bloqueo por deuda", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let originalBlock: number | null = null;
  const inCumbre = <T>(fn: (tx: Tx) => Promise<T>) => withOrg(CUMBRE, fn, { client: app });
  const as = async (userId: string) => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });

  /** Un alumno nuevo, pupilo de la apoderada de prueba, sin movimientos. */
  const newStudent = async () => {
    const user = await admin.user.create({
      data: {
        name: `Alumno morosidad ${randomUUID().slice(0, 6)}`,
        email: `${randomUUID()}@test.cl`,
      },
    });
    const student = await admin.student.create({
      data: { organizationId: CUMBRE, userId: user.id, isMinor: true },
    });
    await admin.studentGuardian.create({
      data: {
        organizationId: CUMBRE,
        studentId: student.id,
        guardianId: guardian.id,
        relationship: "madre",
      },
    });
    return student.id;
  };

  const charge = (studentId: string, amount: number, dueOn: string) =>
    inCumbre(async (tx) => {
      const journalEntryId = await postJournalEntry(tx, {
        organizationId: CUMBRE,
        occurredAt: NOW,
        description: "Cargo de prueba",
        studentId,
        reference: { type: "test" },
        lines: saleLines(studentId, amount, ACCOUNTS.tuition),
      });
      await tx.charge.create({
        data: {
          organizationId: CUMBRE,
          studentId,
          kind: "single",
          description: "Cargo de prueba",
          amount,
          dueOn: new Date(`${dueOn}T00:00:00Z`),
          journalEntryId,
        },
      });
    });

  const pay = (studentId: string, amount: number) =>
    inCumbre((tx) =>
      postJournalEntry(tx, {
        organizationId: CUMBRE,
        occurredAt: NOW,
        description: "Pago de prueba",
        studentId,
        reference: { type: "test" },
        lines: [
          { account: ACCOUNTS.bank, debit: amount, credit: 0 },
          { account: receivable(studentId), debit: 0, credit: amount },
        ],
      }),
    );

  const agingOf = async (studentId: string) =>
    (await inCumbre((tx) => agingByStudent(tx, TODAY, [studentId])))[0]!.aging;

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    originalBlock = await bookingBlockSetting(await as(ownerId), { client: app });
    await saveBookingBlockSetting(await as(ownerId), 15, { client: app });
  });

  afterAll(async () => {
    await saveBookingBlockSetting(await as(ownerId), originalBlock, { client: app });
    await app.$disconnect();
    await admin.$disconnect();
  });

  describe("estado de cada alumno (usa tu agingStatus)", () => {
    it("sin cargos está al día", async () => {
      expect(await agingOf(await newStudent())).toEqual({ status: "paid_up" });
    });

    it("lo pagado cubre primero el cargo más antiguo", async () => {
      const id = await newStudent();
      await charge(id, 50_000, day(-10));
      await charge(id, 30_000, day(5));
      await pay(id, 50_000);
      expect(await agingOf(id)).toEqual({
        status: "upcoming",
        pendingAmount: 30_000,
        nextDueOn: day(5),
      });
    });

    it("un cargo vencido y sin pagar está vencido, con sus días de atraso", async () => {
      const id = await newStudent();
      await charge(id, 40_000, day(-4));
      await pay(id, 10_000);
      expect(await agingOf(id)).toEqual({
        status: "overdue",
        overdueAmount: 30_000,
        daysOverdue: 4,
      });
    });

    it("una devolución (debe en su cuenta) vuelve a abrir la deuda", async () => {
      const id = await newStudent();
      await charge(id, 20_000, day(-2));
      await pay(id, 20_000);
      expect(await agingOf(id)).toEqual({ status: "paid_up" });
      await inCumbre((tx) =>
        postJournalEntry(tx, {
          organizationId: CUMBRE,
          occurredAt: NOW,
          description: "Devolución de prueba",
          studentId: id,
          reference: { type: "test" },
          lines: [
            { account: receivable(id), debit: 5_000, credit: 0 },
            { account: ACCOUNTS.bank, debit: 0, credit: 5_000 },
          ],
        }),
      );
      expect(await agingOf(id)).toMatchObject({ status: "overdue", overdueAmount: 5_000 });
    });
  });

  describe("recordatorios", () => {
    it("tocan 3 días antes, el día del vencimiento y 7 días después", () => {
      expect(
        reminderFor({ status: "upcoming", pendingAmount: 1, nextDueOn: day(3) }, TODAY),
      ).toMatchObject({ kind: "before_due", dueOn: day(3) });
      expect(
        reminderFor({ status: "upcoming", pendingAmount: 1, nextDueOn: TODAY }, TODAY),
      ).toMatchObject({ kind: "due_today", dueOn: TODAY });
      expect(reminderFor({ status: "overdue", overdueAmount: 9, daysOverdue: 7 }, TODAY)).toEqual({
        kind: "overdue_7",
        dueOn: day(-7),
        amount: 9,
      });
      expect(
        reminderFor({ status: "upcoming", pendingAmount: 1, nextDueOn: day(2) }, TODAY),
      ).toBeNull();
      expect(
        reminderFor({ status: "overdue", overdueAmount: 1, daysOverdue: 8 }, TODAY),
      ).toBeNull();
      expect(reminderFor({ status: "paid_up" }, TODAY)).toBeNull();
    });

    it("la tarea diaria avisa una sola vez aunque corra dos veces", async () => {
      const soon = await newStudent();
      const late = await newStudent();
      await charge(soon, 25_000, day(3));
      await charge(late, 15_000, day(-7));

      await sendRemindersForOrg(CUMBRE, { client: app, now: NOW });
      const again = await sendRemindersForOrg(CUMBRE, { client: app, now: NOW });
      expect(again.sent).toBe(0);

      const reminders = await inCumbre((tx) =>
        tx.paymentReminder.findMany({ where: { studentId: { in: [soon, late] } } }),
      );
      expect(reminders.map((r) => [r.studentId, r.kind]).sort()).toEqual(
        [
          [soon, "before_due"],
          [late, "overdue_7"],
        ].sort(),
      );
      const events = await inCumbre((tx) =>
        tx.outboxEvent.findMany({
          where: { type: "payment.reminder", payload: { path: ["student_id"], equals: soon } },
        }),
      );
      expect(events).toHaveLength(1);
      expect(events[0]!.payload).toMatchObject({ kind: "before_due", amount: 25_000 });

      // Campanita al apoderado, una vez por recordatorio.
      const notices = await admin.notification.findMany({
        where: { dedupeKey: { startsWith: "payment-reminder:" }, userId: guardian.user_id },
      });
      const forSoon = notices.filter((n) => n.dedupeKey!.includes(soon));
      const forLate = notices.filter((n) => n.dedupeKey!.includes(late));
      expect(forSoon).toHaveLength(1);
      expect(forSoon[0]).toMatchObject({
        kind: "payment_due",
        title: "Pago por vencer",
        link: "/familia/pagos",
      });
      expect(forSoon[0]!.body).toContain("$25.000");
      expect(forLate).toHaveLength(1);
      expect(forLate[0]).toMatchObject({ kind: "overdue", title: "Pago vencido" });
    });
  });

  describe("bloqueo de reservas por deuda", () => {
    it("con más días de atraso que el límite, la familia no puede retener un horario", async () => {
      const id = await newStudent();
      await charge(id, 10_000, day(-16));
      await expect(
        holdSlot(
          await as(guardian.user_id),
          {
            teacherId: teacher.id,
            studentId: id,
            startsAt: new Date("2027-11-15T15:00:00Z"),
            durationMinutes: 60,
          },
          { client: app, now: NOW },
        ),
      ).rejects.toMatchObject({ code: "blocked_by_debt" });

      const family = await familyBilling(await as(guardian.user_id), { client: app, now: NOW });
      expect(family.accounts.find((a) => a.studentId === id)).toMatchObject({
        bookingBlocked: true,
        aging: { status: "overdue", daysOverdue: 16 },
      });
    });

    it("la academia sí puede reservar por ese alumno", async () => {
      const id = await newStudent();
      await charge(id, 10_000, day(-30));
      const admin_ = await as(adminId);
      const [slot] = await listFreeSlots(
        admin_,
        {
          teacherId: teacher.id,
          from: new Date("2027-11-15T03:00:00Z"),
          to: new Date("2027-11-21T03:00:00Z"),
          durationMinutes: 60,
        },
        { client: app, now: NOW },
      );
      const hold = await holdSlot(
        admin_,
        { teacherId: teacher.id, studentId: id, startsAt: slot!.startsAt, durationMinutes: 60 },
        { client: app, now: NOW },
      );
      await releaseHold(admin_, hold.id, { client: app });
    });

    it('justo en el límite no bloquea (es "más de" 15 días), y sin límite nunca', async () => {
      const id = await newStudent();
      await charge(id, 10_000, day(-15));
      expect(await inCumbre((tx) => debtBlock(tx, CUMBRE, id, NOW))).toEqual({ blocked: false });

      await charge(id, 10_000, day(-40));
      expect(await inCumbre((tx) => debtBlock(tx, CUMBRE, id, NOW))).toMatchObject({
        blocked: true,
        daysOverdue: 40,
      });
      await saveBookingBlockSetting(await as(ownerId), null, { client: app });
      expect(await inCumbre((tx) => debtBlock(tx, CUMBRE, id, NOW))).toEqual({ blocked: false });
      await saveBookingBlockSetting(await as(ownerId), 15, { client: app });
    });

    it("solo la dueña cambia el límite, entre 1 y 365 días, y queda auditado", async () => {
      const owner = await as(ownerId);
      await expect(
        saveBookingBlockSetting(await as(adminId), 10, { client: app }),
      ).rejects.toMatchObject({ code: "forbidden" });
      for (const bad of [0, -1, 1.5, 400]) {
        await expect(saveBookingBlockSetting(owner, bad, { client: app })).rejects.toMatchObject({
          code: "invalid_block_days",
        });
      }
      await saveBookingBlockSetting(owner, 20, { client: app });
      expect(await bookingBlockSetting(owner, { client: app })).toBe(20);
      const audit = await inCumbre((tx) =>
        tx.auditLog.findFirstOrThrow({
          where: { action: "org.settings" },
          orderBy: { at: "desc" },
        }),
      );
      expect(audit.after).toMatchObject({ block_booking_overdue_days: 20 });
      await saveBookingBlockSetting(owner, 15, { client: app });
    });
  });

  it("el panel de morosidad muestra a los atrasados primero; la familia no lo ve", async () => {
    const id = await newStudent();
    await charge(id, 77_000, day(-300));
    const panel = await delinquencyPanel(await as(adminId), { client: app, now: NOW });
    const row = panel.overdue.find((r) => r.studentId === id);
    expect(row?.aging).toMatchObject({ overdueAmount: 77_000, daysOverdue: 300 });
    const days = panel.overdue.map((r) => (r.aging.status === "overdue" ? r.aging.daysOverdue : 0));
    expect(days).toEqual([...days].sort((a, b) => b - a));
    expect(panel.totals.overdue).toBeGreaterThanOrEqual(77_000);

    await expect(
      delinquencyPanel(await as(guardian.user_id), { client: app }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});
