import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { loadMember } from "@/modules/identity/application/membership";
import { addAdjustment, removeAdjustment } from "@/modules/payroll/application/adjustments";
import { approvePayroll, submitForReview } from "@/modules/payroll/application/workflow";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbreSeed = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);
const memberships = inCumbreSeed(seed.memberships);
const ownerId = memberships.find((m) => m.role === "owner")!.user_id;
const adminId = memberships.find(
  (m) => m.role === "admin" && memberships.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;
const tomas = inCumbreSeed(seed.teachers).find((t) => t.id.startsWith("75ad6f96"))!;

// Julio y agosto de 2028: ningún otro archivo usa esos meses. Tasa 2028: 17 %.
const JULY = "2028-07";
const AUGUST = "2028-08";
const IN_JULY = new Date("2028-07-20T15:00:00Z");
const IN_AUGUST = new Date("2028-08-10T15:00:00Z");

describe("Ajustes de liquidación", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  const as = async (userId: string) => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });
  const runIn = (period: string) =>
    admin.payrollRun.findFirst({
      where: { teacherId: tomas.id, period: { organizationId: CUMBRE, period } },
      include: { adjustments: true },
    });
  const adjust = async (amount: number, reason = "Reemplazo de una clase", period = JULY) =>
    addAdjustment(
      await as(adminId),
      { teacherId: tomas.id, period, amount, reason },
      { client: app, now: period === JULY ? IN_JULY : IN_AUGUST },
    );

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
  });

  afterAll(async () => {
    await app.$disconnect();
    await admin.$disconnect();
  });

  it("un ajuste crea el borrador si no existía y lo recalcula", async () => {
    const id = await adjust(10000);
    const run = await runIn(JULY);
    expect(run).toMatchObject({ status: "draft", gross: 10000, withholding: 1700, net: 8300 });
    expect(run!.adjustments.map((a) => [a.id, a.amount, a.reason, a.createdById])).toEqual([
      [id, 10000, "Reemplazo de una clase", adminId],
    ]);
    const audit = await admin.auditLog.findFirst({
      where: { action: "payroll.adjust", entityId: id },
    });
    expect(audit?.reason).toBe("Reemplazo de una clase");
  });

  it("un ajuste negativo descuenta", async () => {
    await adjust(-4000, "Clase que no se hizo");
    expect(await runIn(JULY)).toMatchObject({ gross: 6000, withholding: 1020, net: 4980 });
  });

  it("no deja el bruto bajo 0 (y no guarda el ajuste)", async () => {
    await expect(adjust(-7000, "Descuento demasiado grande")).rejects.toMatchObject({
      code: "negative_gross",
    });
    const run = await runIn(JULY);
    expect(run!.adjustments).toHaveLength(2);
    expect(run!.gross).toBe(6000);
  });

  it("valida monto, motivo, mes y permisos", async () => {
    await expect(adjust(0)).rejects.toMatchObject({ code: "invalid_adjustment" });
    await expect(adjust(10.5)).rejects.toMatchObject({ code: "invalid_adjustment" });
    await expect(adjust(10_000_001)).rejects.toMatchObject({ code: "invalid_adjustment" });
    await expect(adjust(1000, " ok ")).rejects.toMatchObject({ code: "reason_required" });
    await expect(adjust(1000, "Bono de agosto", AUGUST).then(() => "ok")).resolves.toBe("ok");
    await expect(
      addAdjustment(
        await as(adminId),
        { teacherId: tomas.id, period: "2028-09", amount: 1000, reason: "Mes futuro" },
        { client: app, now: IN_AUGUST },
      ),
    ).rejects.toMatchObject({ code: "future_period" });
    await expect(
      addAdjustment(
        await as(tomas.user_id),
        { teacherId: tomas.id, period: JULY, amount: 1000, reason: "Me lo subo yo" },
        { client: app, now: IN_JULY },
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("quitar un ajuste de un borrador lo recalcula y queda en la auditoría", async () => {
    const run = await runIn(JULY);
    const negative = run!.adjustments.find((a) => a.amount === -4000)!;
    await removeAdjustment(await as(adminId), negative.id, { client: app });
    expect(await runIn(JULY)).toMatchObject({ gross: 10000, net: 8300 });
    expect(
      await admin.auditLog.count({
        where: { action: "payroll.removeAdjustment", entityId: negative.id },
      }),
    ).toBe(1);
  });

  it("con la liquidación aprobada, la corrección va al mes siguiente", async () => {
    const run = (await runIn(JULY))!;
    await submitForReview(await as(adminId), run.id, { client: app, now: IN_AUGUST });
    await approvePayroll(await as(ownerId), run.id, { client: app, now: IN_AUGUST });

    await expect(adjust(2000, "Faltó una clase de julio")).rejects.toMatchObject({
      code: "run_locked",
    });
    await expect(
      removeAdjustment(await as(adminId), run.adjustments[0]!.id, { client: app }),
    ).rejects.toMatchObject({ code: "run_locked" });

    await adjust(2000, "Faltó una clase de julio", AUGUST);
    const august = await runIn(AUGUST);
    expect(august!.adjustments.map((a) => a.amount).sort()).toEqual([1000, 2000]);
    expect(august).toMatchObject({ status: "draft", gross: 3000 });
    expect(await runIn(JULY)).toMatchObject({ status: "approved", gross: 10000 });
  });
});
