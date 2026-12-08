import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { loadMember } from "@/modules/identity/application/membership";
import {
  addException,
  getAvailability,
  listFreeSlots,
  removeException,
  saveWeeklyRules,
  type SchedulingMember,
} from "@/modules/scheduling/application/availability";
import { overlaps } from "@/modules/scheduling/domain/intervals";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const cumbreTeachers = seed.teachers.filter((t) => t.organization_id === CUMBRE);
const ownerId =
  seed.memberships.find((m) => m.organization_id === CUMBRE && m.role === "owner")?.user_id ?? "";

describe("Disponibilidad", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let owner: SchedulingMember;
  const asMember = async (userId: string): Promise<SchedulingMember> => {
    const member = await loadMember(userId, CUMBRE, app);
    if (!member) throw new Error("miembro no encontrado");
    return { organizationId: CUMBRE, actor: member.actor };
  };

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    owner = await asMember(ownerId);
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("el seed trae el horario semanal de cada profe", async () => {
    const teacher = cumbreTeachers[0]!;
    const availability = await getAvailability(owner, teacher.id, { client: app });
    expect(availability.rules).toContainEqual({
      weekday: 0,
      startLocal: "15:00",
      endLocal: "21:00",
    });
  });

  it("un profe edita su horario, pero no el de otro", async () => {
    // Un profe que solo es profe (sin rol de admin).
    const [own, other] = cumbreTeachers.filter(
      (t) =>
        seed.memberships.filter((m) => m.organization_id === CUMBRE && m.user_id === t.user_id)
          .length === 1,
    );
    const teacher = await asMember(own!.user_id);
    const rules = [{ weekday: 1, startLocal: "16:00", endLocal: "20:00" }];

    await saveWeeklyRules(teacher, own!.id, rules, { client: app });
    expect((await getAvailability(teacher, own!.id, { client: app })).rules).toEqual(rules);

    await expect(saveWeeklyRules(teacher, other!.id, rules, { client: app })).rejects.toMatchObject(
      {
        code: "forbidden",
      },
    );
  });

  it("rechaza bloques que se pisan o al revés", async () => {
    const id = cumbreTeachers[0]!.id;
    await expect(
      saveWeeklyRules(
        owner,
        id,
        [
          { weekday: 2, startLocal: "15:00", endLocal: "18:00" },
          { weekday: 2, startLocal: "17:00", endLocal: "19:00" },
        ],
        { client: app },
      ),
    ).rejects.toMatchObject({ code: "overlap" });
    await expect(
      saveWeeklyRules(owner, id, [{ weekday: 2, startLocal: "18:00", endLocal: "15:00" }], {
        client: app,
      }),
    ).rejects.toMatchObject({ code: "invalid_range" });
  });

  it("los horarios libres no chocan con clases del profe", async () => {
    const lesson = await admin.lesson.findFirst({
      where: { organizationId: CUMBRE, status: "scheduled" },
      orderBy: { startsAt: "asc" },
    });
    expect(lesson).not.toBeNull();
    const dayStart = new Date(lesson!.startsAt.getTime() - 12 * 3_600_000);
    const dayEnd = new Date(lesson!.startsAt.getTime() + 12 * 3_600_000);

    const slots = await listFreeSlots(
      owner,
      { teacherId: lesson!.teacherId, from: dayStart, to: dayEnd, durationMinutes: 60 },
      { client: app, now: dayStart },
    );
    expect(slots.some((s) => overlaps(s, lesson!))).toBe(false);
  });

  it("un bloqueo quita horarios y al borrarlo vuelven", async () => {
    const teacherId = cumbreTeachers[0]!.id;
    const from = new Date("2027-03-01T03:00:00Z"); // lunes 1 de marzo de 2027, Chile
    const to = new Date("2027-03-02T03:00:00Z");
    const now = new Date("2027-02-01T00:00:00Z");
    await saveWeeklyRules(
      owner,
      teacherId,
      [{ weekday: 0, startLocal: "15:00", endLocal: "21:00" }],
      {
        client: app,
      },
    );
    const query = () =>
      listFreeSlots(
        owner,
        { teacherId, from, to, durationMinutes: 60, stepMinutes: 60 },
        { client: app, now },
      );

    expect(await query()).toHaveLength(6);
    const exceptionId = await addException(
      owner,
      teacherId,
      { kind: "unavailable", startsAt: from, endsAt: to, reason: "Vacaciones" },
      { client: app },
    );
    expect(await query()).toHaveLength(0);
    await removeException(owner, exceptionId, { client: app });
    expect(await query()).toHaveLength(6);
  });
});
