import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import { sellableProducts, sellPackage } from "@/modules/billing/application/sales";
import { ACCOUNTS, receivable } from "@/modules/billing/domain/accounts";
import { loadMember } from "@/modules/identity/application/membership";
import { listFreeSlots } from "@/modules/scheduling/application/availability";
import {
  confirmBooking,
  holdSlot,
  packageBalances,
} from "@/modules/scheduling/application/booking";
import type { SchedulingMember } from "@/modules/scheduling/application/common";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbreSeed = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);
const memberships = inCumbreSeed(seed.memberships);
const ownerId = memberships.find((m) => m.role === "owner")!.user_id;
/** Un profe que solo es profe (hay personas con varios roles). */
const teacherUserId = memberships.find(
  (m) => m.role === "teacher" && memberships.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;
const teacher = inCumbreSeed(seed.teachers).find((t) => t.id.startsWith("1558db6b"))!;
const packagePlan = inCumbreSeed(seed.plans).find((p) => p.kind === "package")!;
const monthlyPlan = inCumbreSeed(seed.plans).find((p) => p.kind === "monthly")!;
const singlePlan = inCumbreSeed(seed.plans).find((p) => p.kind === "single")!;
const subjectId = inCumbreSeed(seed.subjects)[0]!.id;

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

// Marzo 2027 (UTC-3): este archivo reserva la semana del 8 al 14 con este profe.
const NOW = new Date("2027-03-01T15:00:00Z");
const WEEK = { from: new Date("2027-03-08T03:00:00Z"), to: new Date("2027-03-14T03:00:00Z") };

describe("Paquetes y clase suelta", () => {
  let app: PrismaClient;
  let owner: SchedulingMember;
  let guardian: SchedulingMember;
  let teacherM: SchedulingMember;
  const inCumbre = <T>(fn: (tx: Tx) => Promise<T>) => withOrg(CUMBRE, fn, { client: app });
  const as = async (userId: string) => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });

  beforeAll(async () => {
    ({ app } = await connectAndSeed());
    owner = await as(ownerId);
    guardian = await as(guardianUserId);
    teacherM = await as(teacherUserId);
  });

  afterAll(async () => {
    await app.$disconnect();
  });

  it("lista los paquetes y el precio de la clase suelta por duración", async () => {
    const products = await sellableProducts(owner, [60, 90], { client: app });
    expect(products.packages.map((p) => p.id)).toContain(packagePlan.id);
    expect(products.packages.map((p) => p.id)).not.toContain(monthlyPlan.id);
    expect(products.single?.prices).toEqual({
      60: singlePlan.price,
      90: Math.floor((singlePlan.price * 90) / 60),
    });
  });

  it("la academia carga un paquete: créditos, vencimiento, asiento y cargo", async () => {
    const { packageId, chargeId } = await sellPackage(
      owner,
      { studentId: notMine.id, planId: packagePlan.id },
      { client: app, now: NOW },
    );
    const pkg = await inCumbre((tx) => tx.package.findUniqueOrThrow({ where: { id: packageId } }));
    expect(pkg.creditsMinutesTotal).toBe(packagePlan.credits_minutes);
    expect(pkg.purchasedOn.toISOString().slice(0, 10)).toBe("2027-03-01");
    expect(pkg.expiresOn.toISOString().slice(0, 10)).toBe("2027-05-30"); // + 90 días

    const charge = await inCumbre((tx) =>
      tx.charge.findUniqueOrThrow({
        where: { id: chargeId },
        include: { journalEntry: { include: { lines: true } } },
      }),
    );
    expect(charge).toMatchObject({ kind: "package", amount: packagePlan.price, packageId });
    expect(charge.dueOn.toISOString().slice(0, 10)).toBe("2027-03-01");
    expect(charge.journalEntry.lines.map((l) => [l.account, l.debit, l.credit])).toEqual(
      expect.arrayContaining([
        [receivable(notMine.id), packagePlan.price, 0],
        [ACCOUNTS.packages, 0, packagePlan.price],
      ]),
    );
    const events = await inCumbre((tx) =>
      tx.outboxEvent.count({
        where: { type: "package.sold", payload: { path: ["package_id"], equals: packageId } },
      }),
    );
    expect(events).toBe(1);
  });

  it("la familia compra un paquete para su pupilo y queda disponible para reservar", async () => {
    const before = await packageBalances(guardian, pupilId, { client: app, now: NOW });
    const { packageId } = await sellPackage(
      guardian,
      { studentId: pupilId, planId: packagePlan.id },
      { client: app, now: NOW },
    );
    const after = await packageBalances(guardian, pupilId, { client: app, now: NOW });
    expect(after.length).toBe(before.length + 1);
    expect(after.find((p) => p.id === packageId)?.remainingMinutes).toBe(
      packagePlan.credits_minutes,
    );
  });

  it("nadie compra paquetes para alumnos ajenos, y el profe no vende", async () => {
    await expect(
      sellPackage(guardian, { studentId: notMine.id, planId: packagePlan.id }, { client: app }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      sellPackage(teacherM, { studentId: pupilId, planId: packagePlan.id }, { client: app }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("un plan que no es paquete no se vende como paquete", async () => {
    await expect(
      sellPackage(owner, { studentId: pupilId, planId: monthlyPlan.id }, { client: app }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  describe("clase suelta", () => {
    const slot = async (durationMinutes: number, index = 0) => {
      const free = await listFreeSlots(
        owner,
        { teacherId: teacher.id, ...WEEK, durationMinutes, stepMinutes: 60 },
        { client: app, now: NOW },
      );
      return free[index]!.startsAt;
    };

    it("la academia la confirma: clase sin paquete y cargo que vence el día de la clase", async () => {
      const startsAt = await slot(90);
      const hold = await holdSlot(
        owner,
        { teacherId: teacher.id, studentId: notMine.id, startsAt, durationMinutes: 90 },
        { client: app, now: NOW },
      );
      const result = await confirmBooking(
        owner,
        { holdId: hold.id, subjectId, modality: "in_person", payWith: "single" },
        { client: app, now: NOW },
      );
      expect(result.packageId).toBeNull();
      const lesson = await inCumbre((tx) =>
        tx.lesson.findUniqueOrThrow({ where: { id: result.lessonId } }),
      );
      expect(lesson.packageId).toBeNull();

      const charge = await inCumbre((tx) =>
        tx.charge.findUniqueOrThrow({ where: { id: result.chargeId! } }),
      );
      expect(charge).toMatchObject({
        kind: "single",
        studentId: notMine.id,
        amount: Math.floor((singlePlan.price * 90) / 60),
      });
      // Clase en Chile (UTC-3): el día de la clase según la hora local.
      const localDay = new Date(startsAt.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
      expect(charge.dueOn.toISOString().slice(0, 10)).toBe(localDay);
    });

    it("la familia no puede cobrar una clase suelta sin pagar en línea", async () => {
      const startsAt = await slot(60, 3);
      const hold = await holdSlot(
        guardian,
        { teacherId: teacher.id, studentId: pupilId, startsAt, durationMinutes: 60 },
        { client: app, now: NOW },
      );
      await expect(
        confirmBooking(
          guardian,
          { holdId: hold.id, subjectId, modality: "online", payWith: "single" },
          { client: app, now: NOW },
        ),
      ).rejects.toMatchObject({ code: "forbidden" });
    });
  });
});
