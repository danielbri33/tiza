import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import { familyBilling } from "@/modules/billing/application/statement";
import {
  pendingTransfers,
  reconcileTransfer,
  rejectTransfer,
  reportTransfer,
  transferInstructions,
} from "@/modules/billing/application/transfers";
import { loadMember } from "@/modules/identity/application/membership";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbreSeed = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);
const memberships = inCumbreSeed(seed.memberships);
/** Una persona que solo es admin. */
const adminId = memberships.find(
  (m) => m.role === "admin" && memberships.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;

const link = seed.student_guardians.find((sg) =>
  inCumbreSeed(seed.students).some((s) => s.id === sg.student_id),
)!;
const guardian = seed.guardians.find((g) => g.id === link.guardian_id)!;
const pupilId = link.student_id;
const notMine = inCumbreSeed(seed.students).find(
  (s) =>
    !seed.student_guardians.some(
      (sg) => sg.guardian_id === link.guardian_id && sg.student_id === s.id,
    ),
)!;
const minorStudent = inCumbreSeed(seed.students).find((s) => s.is_minor && s.user_id)!;

const NOW = new Date("2027-09-10T15:00:00Z"); // 10 sep 2027, 12:00 en Chile (UTC-3)

describe("Transferencias informadas y conciliación", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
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
  const report = async (amount: number, transferredOn = "2027-09-09", reference = "OP-123") =>
    reportTransfer(
      await as(guardian.user_id),
      { studentId: pupilId, amount, transferredOn, reference },
      { client: app, now: NOW },
    );

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("la familia ve los datos bancarios de la academia", async () => {
    const text = await transferInstructions(await as(guardian.user_id), { client: app });
    expect(text).toContain("Banco");
  });

  it("informar una transferencia la deja por conciliar, sin tocar el libro", async () => {
    const before = await rawBalance(pupilId);
    const { paymentId } = await report(45_000);

    const payment = await inCumbre((tx) =>
      tx.payment.findUniqueOrThrow({ where: { id: paymentId } }),
    );
    expect(payment).toMatchObject({
      method: "transfer",
      status: "pending_reconciliation",
      amount: 45_000,
      payerGuardianId: guardian.id,
      transferReference: "OP-123",
      journalEntryId: null,
    });
    expect(payment.transferredOn!.toISOString().slice(0, 10)).toBe("2027-09-09");
    expect(await rawBalance(pupilId)).toBe(before);

    const events = await inCumbre((tx) =>
      tx.outboxEvent.count({
        where: { type: "transfer.reported", payload: { path: ["payment_id"], equals: paymentId } },
      }),
    );
    expect(events).toBe(1);

    // Campanita a la dueña y a los admin, con el enlace a Cobros.
    const notices = await admin.notification.findMany({
      where: { dedupeKey: `transfer-reported:${paymentId}` },
    });
    const staff = new Set(
      memberships.filter((m) => m.role === "owner" || m.role === "admin").map((m) => m.user_id),
    );
    expect(new Set(notices.map((n) => n.userId))).toEqual(staff);
    expect(notices[0]).toMatchObject({
      kind: "transfer_pending",
      title: "Transferencia por conciliar",
      link: "/admin/cobros",
    });
    expect(notices[0]!.body).toContain("$45.000");
  });

  it("rechaza montos y fechas inválidos", async () => {
    for (const amount of [0, -5, 1.5, 20_000_000]) {
      await expect(report(amount)).rejects.toMatchObject({ code: "invalid_transfer" });
    }
    // Futuro, más de 90 días atrás, formato malo.
    for (const day of ["2027-09-11", "2027-06-01", "9/9/2027"]) {
      await expect(report(1000, day)).rejects.toMatchObject({ code: "invalid_transfer" });
    }
  });

  it("no se informa por un alumno ajeno ni lo hace un alumno menor", async () => {
    await expect(
      reportTransfer(
        await as(guardian.user_id),
        { studentId: notMine.id, amount: 1000, transferredOn: "2027-09-09" },
        { client: app, now: NOW },
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      reportTransfer(
        await as(minorStudent.user_id!),
        { studentId: minorStudent.id, amount: 1000, transferredOn: "2027-09-09" },
        { client: app, now: NOW },
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("la academia ve las pendientes; la familia no", async () => {
    const { paymentId } = await report(12_000);
    const list = await pendingTransfers(await as(adminId), { client: app });
    expect(list.find((t) => t.id === paymentId)).toMatchObject({
      studentId: pupilId,
      amount: 12_000,
      transferredOn: "2027-09-09",
      reference: "OP-123",
    });
    await expect(
      pendingTransfers(await as(guardian.user_id), { client: app }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("conciliar registra el monto que llegó al banco, con asiento y auditoría", async () => {
    const before = await rawBalance(pupilId);
    const { paymentId } = await report(50_000);
    const { journalEntryId } = await reconcileTransfer(
      await as(adminId),
      { paymentId, receivedAmount: 49_000 },
      { client: app, now: NOW },
    );

    const payment = await inCumbre((tx) =>
      tx.payment.findUniqueOrThrow({ where: { id: paymentId } }),
    );
    expect(payment).toMatchObject({
      status: "approved",
      amount: 49_000,
      journalEntryId,
      reconciledById: adminId,
    });
    const entry = await inCumbre((tx) =>
      tx.journalEntry.findUniqueOrThrow({
        where: { id: journalEntryId },
        include: { lines: true },
      }),
    );
    // 9 sep a mediodía en Chile.
    expect(entry.occurredAt.toISOString()).toBe("2027-09-09T15:00:00.000Z");
    expect(entry.lines.find((l) => l.account === "cash:bank")?.debit).toBe(49_000);
    expect(await rawBalance(pupilId)).toBe(before - 49_000);

    const audit = await inCumbre((tx) =>
      tx.auditLog.findFirstOrThrow({ where: { action: "payment.reconcile", entityId: paymentId } }),
    );
    expect(audit.before).toMatchObject({ amount: 50_000 });
    expect(audit.after).toMatchObject({ amount: 49_000 });
  });

  it("conciliar dos veces (o a la vez) genera un solo asiento", async () => {
    const admin = await as(adminId);
    const { paymentId } = await report(30_000);
    const results = await Promise.allSettled([
      reconcileTransfer(admin, { paymentId, receivedAmount: 30_000 }, { client: app, now: NOW }),
      reconcileTransfer(admin, { paymentId, receivedAmount: 30_000 }, { client: app, now: NOW }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await expect(
      reconcileTransfer(admin, { paymentId, receivedAmount: 30_000 }, { client: app, now: NOW }),
    ).rejects.toMatchObject({ code: "already_reviewed" });
    const entries = await inCumbre((tx) =>
      tx.journalEntry.count({ where: { reference: { path: ["payment_id"], equals: paymentId } } }),
    );
    expect(entries).toBe(1);
  });

  it("rechazar exige motivo, no toca el libro y la familia lo ve", async () => {
    const admin = await as(adminId);
    const before = await rawBalance(pupilId);
    const { paymentId } = await report(20_000);

    await expect(
      rejectTransfer(admin, { paymentId, reason: "no" }, { client: app, now: NOW }),
    ).rejects.toMatchObject({ code: "reason_required" });
    await rejectTransfer(
      admin,
      { paymentId, reason: "No aparece en la cartola del banco" },
      { client: app, now: NOW },
    );
    await expect(
      reconcileTransfer(admin, { paymentId, receivedAmount: 20_000 }, { client: app, now: NOW }),
    ).rejects.toMatchObject({ code: "already_reviewed" });
    expect(await rawBalance(pupilId)).toBe(before);

    const audit = await inCumbre((tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { action: "payment.rejectTransfer", entityId: paymentId },
      }),
    );
    expect(audit.reason).toBe("No aparece en la cartola del banco");

    const family = await familyBilling(await as(guardian.user_id), { client: app });
    const row = family.accounts
      .find((a) => a.studentId === pupilId)!
      .payments.find((p) => p.id === paymentId);
    expect(row).toMatchObject({
      status: "rejected",
      reviewNote: "No aparece en la cartola del banco",
      transferredOn: "2027-09-09",
    });
  });

  it("la familia no puede conciliar ni rechazar", async () => {
    const { paymentId } = await report(5_000);
    const family = await as(guardian.user_id);
    await expect(
      reconcileTransfer(family, { paymentId, receivedAmount: 5_000 }, { client: app }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      rejectTransfer(family, { paymentId, reason: "porque sí" }, { client: app }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});
