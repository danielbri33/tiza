import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { loadMember } from "@/modules/identity/application/membership";
import { preparePayroll } from "@/modules/payroll/application/prepare";
import {
  approvePayroll,
  markPayrollPaid,
  returnToDraft,
  submitForReview,
} from "@/modules/payroll/application/workflow";

import { CUMBRE, connectAndSeed, pgCode, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbreSeed = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);
const memberships = inCumbreSeed(seed.memberships);
const ownerId = memberships.find((m) => m.role === "owner")!.user_id;
const adminId = memberships.find(
  (m) => m.role === "admin" && memberships.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;
const diego = inCumbreSeed(seed.teachers).find((t) => t.id.startsWith("1558db6b"))!;
const diegoGroup = seed.groups.find((g) => g.teacher_id === diego.id)!;

// Mayo de 2028: ningún otro archivo usa ese mes. Tasa 2028: 17 %. Diego: 14.000/h.
const PERIOD = "2028-05";
const NOW = new Date("2028-05-25T15:00:00Z");
const at = (day: number) => new Date(Date.UTC(2028, 4, day, 20)); // 16:00 en Chile (UTC-4)

describe("Flujo de una liquidación: revisión y aprobación", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let runId: string;
  const as = async (userId: string) => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });
  const statusOf = async () =>
    (await admin.payrollRun.findUniqueOrThrow({ where: { id: runId } })).status;

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    for (const day of [2, 9]) {
      await admin.lesson.create({
        data: {
          organizationId: CUMBRE,
          teacherId: diego.id,
          subjectId: diegoGroup.subject_id,
          groupId: diegoGroup.id,
          startsAt: at(day),
          endsAt: new Date(at(day).getTime() + 90 * 60_000),
          modality: "in_person",
          source: "recurring",
          status: "completed",
        },
      });
    }
    await preparePayroll(await as(adminId), PERIOD, { client: app, now: NOW });
    runId = (
      await admin.payrollRun.findFirstOrThrow({
        where: { teacherId: diego.id, period: { organizationId: CUMBRE, period: PERIOD } },
      })
    ).id;
  });

  afterAll(async () => {
    await app.$disconnect();
    await admin.$disconnect();
  });

  it("el borrador quedó con 2 clases de 90 min a 14.000", async () => {
    const run = await admin.payrollRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run).toMatchObject({ status: "draft", gross: 42000, withholding: 7140, net: 34860 });
  });

  it("la dueña no puede aprobar un borrador (antes va a revisión)", async () => {
    await expect(
      approvePayroll(await as(ownerId), runId, { client: app, now: NOW }),
    ).rejects.toMatchObject({ code: "wrong_status" });
  });

  it("un profe no envía a revisión", async () => {
    await expect(
      submitForReview(await as(diego.user_id), runId, { client: app }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("el admin la envía a revisión (con evento) y no la puede enviar dos veces", async () => {
    await submitForReview(await as(adminId), runId, { client: app, now: NOW });
    expect(await statusOf()).toBe("in_review");
    const events = await admin.outboxEvent.count({
      where: { type: "payroll.in_review", payload: { path: ["run_id"], equals: runId } },
    });
    expect(events).toBe(1);
    await expect(submitForReview(await as(adminId), runId, { client: app })).rejects.toMatchObject({
      code: "wrong_status",
    });
  });

  it("devolverla a borrador exige motivo y queda en la auditoría", async () => {
    const member = await as(adminId);
    await expect(
      returnToDraft(member, { runId, reason: "  ups " }, { client: app }),
    ).rejects.toMatchObject({ code: "reason_required" });

    await returnToDraft(
      member,
      { runId, reason: "Falta revisar la asistencia del 9" },
      { client: app },
    );
    expect(await statusOf()).toBe("draft");
    const audit = await admin.auditLog.findFirst({
      where: { action: "payroll.returnToDraft", entityId: runId },
    });
    expect(audit?.reason).toBe("Falta revisar la asistencia del 9");

    await submitForReview(member, runId, { client: app, now: NOW });
  });

  it("el admin no aprueba: solo la dueña", async () => {
    await expect(
      approvePayroll(await as(adminId), runId, { client: app, now: NOW }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("una objeción abierta impide aprobar", async () => {
    const objection = await admin.payrollObjection.create({
      data: {
        organizationId: CUMBRE,
        runId,
        teacherId: diego.id,
        message: "Creo que falta una clase",
      },
    });
    await expect(
      approvePayroll(await as(ownerId), runId, { client: app, now: NOW }),
    ).rejects.toMatchObject({ code: "open_objections" });
    await admin.payrollObjection.update({
      where: { id: objection.id },
      data: { status: "resolved", resolution: "Estaba bien", resolvedAt: NOW },
    });
  });

  it("la dueña aprueba: estado, asiento cuadrado, auditoría y evento", async () => {
    await approvePayroll(await as(ownerId), runId, { client: app, now: NOW });

    const run = await admin.payrollRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run).toMatchObject({ status: "approved", approvedById: ownerId, approvedAt: NOW });

    const entries = await admin.journalEntry.findMany({
      where: { reference: { path: ["run_id"], equals: runId } },
      include: { lines: { orderBy: { lineNo: "asc" } } },
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]!.lines.map((l) => [l.account, l.debit, l.credit])).toEqual([
      ["expense:teachers", 42000, 0],
      [`payable:teacher:${diego.id}`, 0, 34860],
      ["withholding:payable", 0, 7140],
    ]);

    expect(
      await admin.auditLog.count({ where: { action: "payroll.approve", entityId: runId } }),
    ).toBe(1);
    expect(
      await admin.outboxEvent.count({
        where: { type: "payroll.approved", payload: { path: ["run_id"], equals: runId } },
      }),
    ).toBe(1);
  });

  it("aprobar de nuevo no duplica el asiento", async () => {
    await expect(
      approvePayroll(await as(ownerId), runId, { client: app, now: NOW }),
    ).rejects.toMatchObject({ code: "wrong_status" });
    const entries = await admin.journalEntry.count({
      where: { reference: { path: ["run_id"], equals: runId } },
    });
    expect(entries).toBe(1);
  });

  it("aprobada es inmutable: ni el monto, ni las líneas, ni ajustes nuevos", async () => {
    const tryIt = async (fn: () => Promise<unknown>) => {
      try {
        await fn();
        return "ok";
      } catch (error) {
        return pgCode(error);
      }
    };
    expect(
      await tryIt(() => app.payrollRun.update({ where: { id: runId }, data: { gross: 1 } })),
    ).not.toBe("ok");
    expect(
      await tryIt(() =>
        admin.payrollAdjustment.create({
          data: {
            organizationId: CUMBRE,
            runId,
            amount: 1000,
            reason: "No debería entrar",
            createdById: adminId,
          },
        }),
      ),
    ).toBe("42501");
    expect(await tryIt(() => admin.payrollLine.deleteMany({ where: { runId } }))).toBe("42501");

    // Y preparar el mes de nuevo no la toca.
    const result = await preparePayroll(await as(adminId), PERIOD, { client: app, now: NOW });
    expect(result.prepared).toBe(0);
    expect(await statusOf()).toBe("approved");
  });

  describe("pago", () => {
    const PAID_AT = new Date("2028-06-05T14:00:00Z");

    it("el admin no la marca pagada: solo la dueña", async () => {
      await expect(
        markPayrollPaid(await as(adminId), runId, { client: app, now: PAID_AT }),
      ).rejects.toMatchObject({ code: "forbidden" });
    });

    it("la dueña la marca pagada y se cancela la cuenta por pagar", async () => {
      await markPayrollPaid(await as(ownerId), runId, { client: app, now: PAID_AT });

      const run = await admin.payrollRun.findUniqueOrThrow({ where: { id: runId } });
      expect(run).toMatchObject({ status: "paid", paidAt: PAID_AT, gross: 42000, net: 34860 });

      const payment = await admin.journalEntry.findFirstOrThrow({
        where: {
          reference: { path: ["type"], equals: "payroll_payment" },
          AND: [{ reference: { path: ["run_id"], equals: runId } }],
        },
        include: { lines: { orderBy: { lineNo: "asc" } } },
      });
      expect(payment.lines.map((l) => [l.account, l.debit, l.credit])).toEqual([
        [`payable:teacher:${diego.id}`, 34860, 0],
        ["cash:bank", 0, 34860],
      ]);

      // Lo que se le debía a Diego por esta liquidación quedó en 0.
      const payable = await admin.journalLine.findMany({
        where: {
          account: `payable:teacher:${diego.id}`,
          entry: { reference: { path: ["run_id"], equals: runId } },
        },
      });
      expect(payable.reduce((sum, l) => sum + l.debit - l.credit, 0)).toBe(0);

      expect(
        await admin.auditLog.count({ where: { action: "payroll.markPaid", entityId: runId } }),
      ).toBe(1);
      expect(
        await admin.outboxEvent.count({
          where: { type: "payroll.paid", payload: { path: ["run_id"], equals: runId } },
        }),
      ).toBe(1);
    });

    it("marcarla pagada de nuevo falla y no duplica el pago", async () => {
      await expect(
        markPayrollPaid(await as(ownerId), runId, { client: app, now: PAID_AT }),
      ).rejects.toMatchObject({ code: "wrong_status" });
      expect(
        await admin.journalEntry.count({
          where: { reference: { path: ["run_id"], equals: runId } },
        }),
      ).toBe(2);
    });

    it("pagada sigue inmutable", async () => {
      await expect(
        app.payrollRun.update({ where: { id: runId }, data: { status: "approved" } }),
      ).rejects.toThrow();
    });
  });
});
