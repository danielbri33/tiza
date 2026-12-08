import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { loadMember } from "@/modules/identity/application/membership";
import { listCalendar } from "@/modules/scheduling/application/calendar";
import type { SchedulingMember } from "@/modules/scheduling/application/common";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbre = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);
const memberships = inCumbre(seed.memberships);
const ownerId = memberships.find((m) => m.role === "owner")!.user_id;
const [teacherA, teacherB] = inCumbre(seed.teachers).filter(
  (t) => memberships.filter((m) => m.user_id === t.user_id).length === 1,
);

// Semana del lunes 9 al domingo 15 de noviembre de 2026 (Santiago, UTC-3).
const WEEK = { from: "2026-11-09", to: "2026-11-16" };
const inWeek = (l: { starts_at: string }) =>
  l.starts_at >= "2026-11-09T03:00:00Z" && l.starts_at < "2026-11-16T03:00:00Z";
const seedWeek = inCumbre(seed.lessons).filter(inWeek);

describe("Calendario", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let owner: SchedulingMember;
  let teacher: SchedulingMember;

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    owner = { organizationId: CUMBRE, actor: (await loadMember(ownerId, CUMBRE, app))!.actor };
    teacher = {
      organizationId: CUMBRE,
      actor: (await loadMember(teacherA!.user_id, CUMBRE, app))!.actor,
    };
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("el general trae todas las clases de la semana, en orden", async () => {
    const lessons = await listCalendar(owner, WEEK, { client: app });
    expect(lessons.map((l) => l.id).sort()).toEqual(seedWeek.map((l) => l.id).sort());
    const starts = lessons.map((l) => l.startsAt.getTime());
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });

  it("filtrado por profe solo trae las suyas", async () => {
    const lessons = await listCalendar(
      owner,
      { ...WEEK, teacherId: teacherB!.id },
      { client: app },
    );
    expect(lessons.length).toBe(seedWeek.filter((l) => l.teacher_id === teacherB!.id).length);
    expect(lessons.every((l) => l.teacherId === teacherB!.id)).toBe(true);
  });

  it("el profe ve su calendario", async () => {
    const lessons = await listCalendar(
      teacher,
      { ...WEEK, teacherId: teacherA!.id },
      { client: app },
    );
    expect(lessons.every((l) => l.teacherId === teacherA!.id)).toBe(true);
  });

  it("el profe no ve el general ni el de otro profe", async () => {
    await expect(listCalendar(teacher, WEEK, { client: app })).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(
      listCalendar(teacher, { ...WEEK, teacherId: teacherB!.id }, { client: app }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("rechaza rangos vacíos, al revés o muy largos", async () => {
    for (const range of [
      { from: "2026-11-09", to: "2026-11-09" },
      { from: "2026-11-16", to: "2026-11-09" },
      { from: "2026-01-01", to: "2026-12-31" },
    ]) {
      await expect(listCalendar(owner, range, { client: app })).rejects.toMatchObject({
        code: "invalid_range",
      });
    }
  });

  it("un rango de un día trae las clases de ese día local", async () => {
    const first = seedWeek.toSorted((a, b) => a.starts_at.localeCompare(b.starts_at))[0]!;
    // Pedimos solo el día local de la clase (UTC-3 en noviembre).
    const day = new Date(new Date(first.starts_at).getTime() - 3 * 3_600_000)
      .toISOString()
      .slice(0, 10);
    const next = new Date(`${day}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    const lessons = await listCalendar(
      owner,
      { from: day, to: next.toISOString().slice(0, 10) },
      { client: app },
    );
    expect(lessons.map((l) => l.id)).toContain(first.id);
  });
});
