import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import { loadMember } from "@/modules/identity/application/membership";
import {
  chargeMonthForOrg,
  generateMonthlyCharges,
  runMonthlyChargesJob,
  scheduledJobOrganizationIds,
} from "@/modules/billing/application/monthly-charges";
import { receivable } from "@/modules/billing/domain/accounts";

import { CUMBRE, IGNACIO, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbreSeed = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);

const groupA = inCumbreSeed(seed.groups).find((g) => g.id.startsWith("aba32a1c"))!;
const monthlyPlan = inCumbreSeed(seed.plans).find((p) => p.kind === "monthly")!;
const siblings = inCumbreSeed(seed.discounts).find((d) => d.percent_bp === 1000)!;
const withDiscount = new Set(seed.student_discounts.map((sd) => sd.student_id));
const noDiscount = inCumbreSeed(seed.students).filter((s) => !withDiscount.has(s.id));
/** Alumnos de este archivo (distintos al de ledger.int.test). */
const [fullMonth, newcomer, leaving] = [noDiscount[5]!, noDiscount[6]!, noDiscount[7]!];

const link = seed.student_guardians.find((sg) =>
  inCumbreSeed(seed.students).some((s) => s.id === sg.student_id),
)!;
const guardianUserId = seed.guardians.find((g) => g.id === link.guardian_id)!.user_id;

describe("Cargo mensual", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let newEnrollmentId: string;
  let leavingEnrollmentId: string;
  const ownEnrollmentIds: string[] = [];
  const inCumbre = <T>(fn: (tx: Tx) => Promise<T>) => withOrg(CUMBRE, fn, { client: app });
  const now = new Date("2027-06-01T10:00:00Z");

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    // Los grupos del seed terminan en diciembre de 2026: uno propio para 2027,
    // lunes y miércoles 17:00 (en junio de 2027 son 9 clases si no hay feriados).
    const group = await admin.group.create({
      data: {
        organizationId: CUMBRE,
        name: "Grupo de prueba cobros 2027",
        teacherId: groupA.teacher_id,
        subjectId: groupA.subject_id,
        capacity: 10,
        durationMinutes: 90,
        modality: "in_person",
        weeklySlots: [
          { weekday: 0, start_local: "17:00" },
          { weekday: 2, start_local: "17:00" },
        ],
        validFrom: new Date("2027-03-01T00:00:00Z"),
        validUntil: new Date("2027-12-31T00:00:00Z"),
      },
    });
    const enroll = (studentId: string, startsOn: string, endsOn: string | null = null) =>
      admin.enrollment.create({
        data: {
          organizationId: CUMBRE,
          studentId,
          groupId: group.id,
          planId: monthlyPlan.id,
          startsOn: new Date(`${startsOn}T00:00:00Z`),
          endsOn: endsOn ? new Date(`${endsOn}T00:00:00Z`) : null,
        },
      });
    ownEnrollmentIds.push((await enroll(fullMonth.id, "2027-03-01")).id);
    // Entra el miércoles 16 de junio, con 10 % de descuento.
    newEnrollmentId = (await enroll(newcomer.id, "2027-06-16")).id;
    ownEnrollmentIds.push(newEnrollmentId);
    await admin.studentDiscount.create({
      data: { organizationId: CUMBRE, studentId: newcomer.id, discountId: siblings.id },
    });
    // Se va el lunes 14 de junio.
    leavingEnrollmentId = (await enroll(leaving.id, "2027-03-01", "2027-06-14")).id;
    ownEnrollmentIds.push(leavingEnrollmentId);
  });

  afterAll(async () => {
    await app.$disconnect();
    await admin.$disconnect();
  });

  it("crea un cargo por inscripción, con su asiento y su evento", async () => {
    const result = await chargeMonthForOrg(CUMBRE, "2027-06", { client: app, now });
    // Las del seed no tienen clases en junio. Otros tests (grupos) pueden tener
    // inscripciones en 2027: se miran solo las 3 de este grupo.
    expect(result.noLessons).toBeGreaterThanOrEqual(inCumbreSeed(seed.enrollments).length);

    const all = await inCumbre((tx) => tx.charge.count({ where: { period: "2027-06" } }));
    expect(all).toBe(result.created);
    const charges = await inCumbre((tx) =>
      tx.charge.findMany({
        where: { period: "2027-06", enrollmentId: { in: ownEnrollmentIds } },
        include: { journalEntry: true },
      }),
    );
    expect(charges).toHaveLength(3);
    expect(charges.every((c) => c.dueOn.toISOString().startsWith("2027-06-05"))).toBe(true);
    expect(charges.every((c) => c.kind === "monthly")).toBe(true);

    const events = await inCumbre((tx) =>
      tx.outboxEvent.findMany({
        where: { type: "charge.created", payload: { path: ["period"], equals: "2027-06" } },
      }),
    );
    expect(events).toHaveLength(all);
  });

  it("quien entra a mitad de mes paga proporcional y con su descuento", async () => {
    const charge = await inCumbre((tx) =>
      tx.charge.findFirstOrThrow({
        where: { enrollmentId: newEnrollmentId, period: "2027-06" },
        include: { journalEntry: { include: { lines: true } } },
      }),
    );
    const account = receivable(newcomer.id);
    const gross = charge.journalEntry.lines.find((l) => l.account === account && l.debit > 0)!;
    const discount = charge.journalEntry.lines.find(
      (l) => l.account === "contra_revenue:discounts",
    )!;
    expect(gross.debit).toBeLessThan(monthlyPlan.price);
    expect(discount.debit).toBe(Math.floor(gross.debit / 10));
    expect(charge.amount).toBe(gross.debit - discount.debit);
    expect(charge.description).toContain("junio");
  });

  it("quien se va a mitad de mes paga solo hasta su último día", async () => {
    const rows = await inCumbre((tx) =>
      tx.charge.findMany({
        where: { period: "2027-06", studentId: { in: [fullMonth.id, leaving.id] } },
      }),
    );
    const full = rows.find((r) => r.studentId === fullMonth.id);
    const part = rows.find((r) => r.enrollmentId === leavingEnrollmentId);
    expect(full!.amount).toBe(monthlyPlan.price);
    expect(part!.amount).toBeGreaterThan(0);
    expect(part!.amount).toBeLessThan(monthlyPlan.price);
  });

  it("correrlo de nuevo no duplica nada", async () => {
    const again = await chargeMonthForOrg(CUMBRE, "2027-06", { client: app, now });
    expect(again.created).toBe(0);
    expect(again.alreadyCharged).toBe(
      await inCumbre((tx) => tx.charge.count({ where: { period: "2027-06" } })),
    );
  });

  it("dos pasadas a la vez tampoco duplican", async () => {
    const [a, b] = await Promise.all([
      chargeMonthForOrg(CUMBRE, "2027-07", { client: app, now }),
      chargeMonthForOrg(CUMBRE, "2027-07", { client: app, now }),
    ]);
    const stored = await inCumbre((tx) => tx.charge.count({ where: { period: "2027-07" } }));
    expect(a.created + b.created).toBe(stored);
    const own = await inCumbre((tx) =>
      tx.charge.count({ where: { period: "2027-07", enrollmentId: { in: ownEnrollmentIds } } }),
    );
    expect(own).toBe(2); // la que se fue en junio ya no tiene cargo en julio
  });

  it("una familia no puede generar cargos", async () => {
    const guardian = (await loadMember(guardianUserId, CUMBRE, app))!;
    await expect(
      generateMonthlyCharges({ organizationId: CUMBRE, actor: guardian.actor }, "2027-06", {
        client: app,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("la tarea programada ve todos los espacios", async () => {
    const ids = await scheduledJobOrganizationIds(app);
    expect(ids).toEqual(expect.arrayContaining([CUMBRE, IGNACIO]));
  });

  it("la tarea diaria solo cobra donde ya llegó el día de cobro", async () => {
    await admin.orgSettings.update({
      where: { organizationId: IGNACIO },
      data: { monthlyChargeDay: 3 },
    });
    try {
      // 1 de agosto, 06:00 en Chile: Cumbre cobra el día 1, Ignacio el 3.
      const results = await runMonthlyChargesJob(app, new Date("2027-08-01T10:00:00Z"));
      expect(results).toHaveLength(1);
      expect(results[0]!.period).toBe("2027-08");
      expect(await inCumbre((tx) => tx.charge.count({ where: { period: "2027-08" } }))).toBe(
        results[0]!.created,
      );
    } finally {
      await admin.orgSettings.update({
        where: { organizationId: IGNACIO },
        data: { monthlyChargeDay: 1 },
      });
    }
  });
});
