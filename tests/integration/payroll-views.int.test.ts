import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { loadMember } from "@/modules/identity/application/membership";
import { payrollDetail, teacherPayrolls } from "@/modules/payroll/application/queries";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbreSeed = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);
const memberships = inCumbreSeed(seed.memberships);
const adminId = memberships.find(
  (m) => m.role === "admin" && memberships.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;
const guardianUserId = memberships.find(
  (m) => m.role === "guardian" && memberships.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;
const teachers = inCumbreSeed(seed.teachers);
const diego = teachers.find((t) => t.id.startsWith("1558db6b"))!;
const valentina = teachers.find((t) => t.id.startsWith("5082ec35"))!;
const periodId = (p: string) => seed.payroll_periods.find((x) => x.period === p)!.id;
const runOf = (teacherId: string, period: string) =>
  seed.payroll_runs.find((r) => r.teacher_id === teacherId && r.period_id === periodId(period))!;
const diegoNovember = runOf(diego.id, "2026-11");
const diegoDecember = runOf(diego.id, "2026-12");
const valentinaNovember = runOf(valentina.id, "2026-11");

describe("Vistas de liquidaciones", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  const as = async (userId: string) => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
  });

  afterAll(async () => {
    await app.$disconnect();
    await admin.$disconnect();
  });

  it("el profe ve sus liquidaciones, sin borradores ni las de otros", async () => {
    const rows = await teacherPayrolls(await as(diego.user_id), { client: app });
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(diegoNovember.id);
    expect(ids).not.toContain(valentinaNovember.id);
    expect(rows.every((r) => (r.status as string) !== "draft")).toBe(true);
    const own = await admin.payrollRun.count({
      where: { teacherId: diego.id, status: { not: "draft" } },
    });
    expect(rows).toHaveLength(own);
    // Más nuevas primero.
    expect([...rows].sort((a, b) => b.period.localeCompare(a.period))).toEqual(rows);
    expect(rows.find((r) => r.id === diegoNovember.id)).toMatchObject({
      period: "2026-11",
      status: "paid",
      gross: 168000,
      net: 142380,
    });
  });

  it("quien no es profe no tiene la lista", async () => {
    await expect(teacherPayrolls(await as(guardianUserId), { client: app })).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("el detalle trae cada clase, los ajustes y las objeciones", async () => {
    const detail = await payrollDetail(await as(diego.user_id), diegoNovember.id, { client: app });
    expect(detail).toMatchObject({
      period: "2026-11",
      teacherName: diego.display_name,
      gross: 168000,
      withholding: 25620,
      net: 142380,
      canObject: true,
    });
    expect(detail.lines).toHaveLength(7);
    expect(detail.lines.every((l) => l.subject.length > 0 && l.amount === 21000)).toBe(true);
    const times = detail.lines.map((l) => l.startsAt.getTime());
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(detail.adjustments.map((a) => a.amount)).toEqual([21000]);
  });

  it("el profe no ve la de otro ni su propio borrador (como si no existieran)", async () => {
    const member = await as(diego.user_id);
    await expect(
      payrollDetail(member, valentinaNovember.id, { client: app }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(payrollDetail(member, diegoDecember.id, { client: app })).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("el admin ve cualquiera, también borradores, pero no objeta", async () => {
    const member = await as(adminId);
    const draft = await payrollDetail(member, diegoDecember.id, { client: app });
    expect(draft.status).toBe("draft");
    const paid = await payrollDetail(member, valentinaNovember.id, { client: app });
    expect(paid.canObject).toBe(false);
    expect(paid.objections.map((o) => o.status)).toEqual(["resolved"]);
  });
});
