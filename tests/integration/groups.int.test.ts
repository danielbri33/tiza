import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { loadMember } from "@/modules/identity/application/membership";
import type { SchedulingMember } from "@/modules/scheduling/application/common";
import {
  createGroup,
  type CreateGroupInput,
  endEnrollment,
  enrollStudent,
  generateMonthLessons,
  getGroup,
} from "@/modules/scheduling/application/groups";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbre = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);
const ownerId = inCumbre(seed.memberships).find((m) => m.role === "owner")?.user_id ?? "";
const onlyTeacher = inCumbre(seed.teachers).find(
  (t) => inCumbre(seed.memberships).filter((m) => m.user_id === t.user_id).length === 1,
)!;
const monthlyPlan = inCumbre(seed.plans).find((p) => p.kind === "monthly")!;
const otherPlan = inCumbre(seed.plans).find((p) => p.kind !== "monthly")!;
const [studentA, studentB] = inCumbre(seed.students);
const subject = inCumbre(seed.subjects)[0]!;

let counter = 0;
/** Grupo nuevo en 2027 (sin clases previas), los martes a una hora distinta cada vez. */
const newGroup = (overrides: Partial<CreateGroupInput> = {}): CreateGroupInput => {
  counter++;
  return {
    name: `Grupo de prueba ${counter}-${Date.now()}`,
    teacherId: onlyTeacher.id,
    subjectId: subject.id,
    capacity: 8,
    durationMinutes: 60,
    modality: "in_person",
    weeklySlots: [{ weekday: 1, startLocal: `${String(8 + counter).padStart(2, "0")}:00` }],
    validFrom: "2027-03-01",
    validUntil: "2027-12-31",
    ...overrides,
  };
};

describe("Grupos e inscripciones", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let owner: SchedulingMember;

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    const member = await loadMember(ownerId, CUMBRE, app);
    owner = { organizationId: CUMBRE, actor: member!.actor };
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("un profe no puede crear grupos", async () => {
    const member = await loadMember(onlyTeacher.user_id, CUMBRE, app);
    await expect(
      createGroup({ organizationId: CUMBRE, actor: member!.actor }, newGroup(), { client: app }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("respeta el cupo, no inscribe dos veces y exige plan mensual", async () => {
    const groupId = await createGroup(owner, newGroup({ capacity: 1 }), { client: app });
    const enroll = (studentId: string, planId = monthlyPlan.id) =>
      enrollStudent(owner, { groupId, studentId, planId, startsOn: "2027-03-01" }, { client: app });

    await expect(enroll(studentA!.id, otherPlan.id)).rejects.toMatchObject({
      code: "plan_not_monthly",
    });
    await enroll(studentA!.id);
    await expect(enroll(studentA!.id)).rejects.toMatchObject({ code: "already_enrolled" });
    await expect(enroll(studentB!.id)).rejects.toMatchObject({ code: "group_full" });
    expect((await getGroup(owner, groupId, { client: app })).enrolled).toBe(1);
  });

  it("dos inscripciones simultáneas no pasan el cupo", async () => {
    const groupId = await createGroup(owner, newGroup({ capacity: 1 }), { client: app });
    const results = await Promise.allSettled(
      [studentA!, studentB!].map((s) =>
        enrollStudent(
          owner,
          { groupId, studentId: s.id, planId: monthlyPlan.id, startsOn: "2027-03-01" },
          { client: app },
        ),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  describe("generar clases del mes (usa tu generateLessons)", () => {
    it("crea las clases con sus alumnos y es idempotente", async () => {
      const groupId = await createGroup(owner, newGroup(), { client: app });
      await enrollStudent(
        owner,
        { groupId, studentId: studentA!.id, planId: monthlyPlan.id, startsOn: "2027-03-01" },
        { client: app },
      );

      const first = await generateMonthLessons(
        owner,
        groupId,
        { year: 2027, month: 3 },
        { client: app },
      );
      expect(first.created).toBe(5); // martes de marzo 2027: 2, 9, 16, 23, 30
      const again = await generateMonthLessons(
        owner,
        groupId,
        { year: 2027, month: 3 },
        { client: app },
      );
      expect(again).toMatchObject({ created: 0, skippedExisting: 5 });

      const lessons = await admin.lesson.findMany({
        where: { groupId },
        include: { attendees: true, events: true },
      });
      expect(lessons).toHaveLength(5);
      expect(lessons.every((l) => l.attendees.length === 1 && l.events.length === 1)).toBe(true);
    });

    it("no crea una clase que choca con otra del mismo profe", async () => {
      const slot = { weekday: 3, startLocal: "19:00" }; // jueves
      const a = await createGroup(owner, newGroup({ weeklySlots: [slot] }), { client: app });
      const b = await createGroup(owner, newGroup({ weeklySlots: [slot] }), { client: app });
      await generateMonthLessons(owner, a, { year: 2027, month: 4 }, { client: app });
      const result = await generateMonthLessons(
        owner,
        b,
        { year: 2027, month: 4 },
        { client: app },
      );
      expect(result.created).toBe(0);
      expect(result.conflicts.length).toBeGreaterThan(0);
    });

    it("dar de baja saca al alumno de las clases siguientes, no de las anteriores", async () => {
      const groupId = await createGroup(owner, newGroup(), { client: app });
      const enrollmentId = await enrollStudent(
        owner,
        { groupId, studentId: studentB!.id, planId: monthlyPlan.id, startsOn: "2027-03-01" },
        { client: app },
      );
      await generateMonthLessons(owner, groupId, { year: 2027, month: 3 }, { client: app });
      await endEnrollment(owner, { enrollmentId, endsOn: "2027-03-16" }, { client: app });

      const lessons = await admin.lesson.findMany({
        where: { groupId },
        orderBy: { startsAt: "asc" },
        include: { attendees: true },
      });
      expect(lessons.map((l) => l.attendees.length)).toEqual([1, 1, 1, 0, 0]);
    });
  });
});
