import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { loadMember } from "@/modules/identity/application/membership";
import { addAdjustment } from "@/modules/payroll/application/adjustments";
import { answerObjection, createObjection } from "@/modules/payroll/application/objections";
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
const valentina = inCumbreSeed(seed.teachers).find((t) => t.id.startsWith("5082ec35"))!;
const diego = inCumbreSeed(seed.teachers).find((t) => t.id.startsWith("1558db6b"))!;

// Septiembre de 2028: ningún otro archivo usa ese mes.
const PERIOD = "2028-09";
const NOW = new Date("2028-09-20T15:00:00Z");

describe("Objeciones del profe", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let runId: string;
  const as = async (userId: string) => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });
  const object = async (userId: string, message = "Creo que falta la clase del jueves") =>
    createObjection(await as(userId), { runId, message }, { client: app });

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    await addAdjustment(
      await as(adminId),
      { teacherId: valentina.id, period: PERIOD, amount: 10000, reason: "Bono de septiembre" },
      { client: app, now: NOW },
    );
    runId = (
      await admin.payrollRun.findFirstOrThrow({
        where: { teacherId: valentina.id, period: { organizationId: CUMBRE, period: PERIOD } },
      })
    ).id;
  });

  afterAll(async () => {
    await app.$disconnect();
    await admin.$disconnect();
  });

  it("no se objeta un borrador (el profe todavía no lo ve)", async () => {
    await expect(object(valentina.user_id)).rejects.toMatchObject({ code: "not_objectable" });
  });

  it("en revisión el profe objeta la suya, con evento", async () => {
    await submitForReview(await as(adminId), runId, { client: app, now: NOW });
    const id = await object(valentina.user_id);
    const objection = await admin.payrollObjection.findUniqueOrThrow({ where: { id } });
    expect(objection).toMatchObject({
      status: "open",
      teacherId: valentina.id,
      message: "Creo que falta la clase del jueves",
    });
    expect(
      await admin.outboxEvent.count({
        where: {
          type: "payroll.objection_created",
          payload: { path: ["objection_id"], equals: id },
        },
      }),
    ).toBe(1);
  });

  it("nadie más objeta esa liquidación: ni otro profe ni el admin", async () => {
    await expect(object(diego.user_id)).rejects.toMatchObject({ code: "not_found" });
    await expect(object(adminId)).rejects.toMatchObject({ code: "not_found" });
  });

  it("valida el largo del mensaje", async () => {
    await expect(object(valentina.user_id, "  no ")).rejects.toMatchObject({
      code: "invalid_message",
    });
    await expect(object(valentina.user_id, "x".repeat(1001))).rejects.toMatchObject({
      code: "invalid_message",
    });
  });

  it("con una objeción abierta no se aprueba; respondida, sí", async () => {
    await expect(
      approvePayroll(await as(ownerId), runId, { client: app, now: NOW }),
    ).rejects.toMatchObject({ code: "open_objections" });

    const open = await admin.payrollObjection.findFirstOrThrow({
      where: { runId, status: "open" },
    });
    await expect(
      answerObjection(
        await as(valentina.user_id),
        { objectionId: open.id, response: "Me la respondo yo", resolve: true },
        { client: app },
      ),
    ).rejects.toMatchObject({ code: "forbidden" });

    await answerObjection(
      await as(adminId),
      { objectionId: open.id, response: "La clase del jueves fue feriado.", resolve: false },
      { client: app, now: NOW },
    );
    expect(
      await admin.payrollObjection.findUniqueOrThrow({ where: { id: open.id } }),
    ).toMatchObject({
      status: "answered",
      resolution: "La clase del jueves fue feriado.",
      resolvedById: adminId,
    });

    await approvePayroll(await as(ownerId), runId, { client: app, now: NOW });
  });

  it("aprobada se puede objetar; al resolverla queda cerrada", async () => {
    const id = await object(valentina.user_id, "Igual me falta el bono de agosto");
    await answerObjection(
      await as(ownerId),
      { objectionId: id, response: "Va como ajuste en octubre.", resolve: true },
      { client: app, now: NOW },
    );
    expect(await admin.payrollObjection.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: "resolved",
      resolvedById: ownerId,
    });
    await expect(
      answerObjection(
        await as(adminId),
        { objectionId: id, response: "Cambio de opinión", resolve: false },
        { client: app },
      ),
    ).rejects.toMatchObject({ code: "objection_closed" });
  });
});
