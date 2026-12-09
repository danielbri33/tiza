import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { sendAttendanceAlertsForOrg } from "@/modules/scheduling/application/attendance-alerts";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const cumbre = seed.memberships.filter((m) => m.organization_id === CUMBRE);
const staffIds = [
  ...new Set(cumbre.filter((m) => m.role === "owner" || m.role === "admin").map((m) => m.user_id)),
];
const subject = seed.subjects.find((s) => s.organization_id === CUMBRE)!;

// Octubre de 2029: ningún otro archivo usa ese mes.
const HOUR = 3_600_000;

describe("Alerta de asistencia sin marcar", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let teacherId: string;
  let teacherUserId: string;
  let studentId: string;

  const run = (now: Date) => sendAttendanceAlertsForOrg(app, CUMBRE, { now });
  const lesson = (startsAt: Date, status: "scheduled" | "cancelled_by_teacher" = "scheduled") =>
    admin.lesson.create({
      data: {
        organizationId: CUMBRE,
        teacherId,
        subjectId: subject.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + HOUR),
        modality: "in_person",
        status,
        source: "booking",
        attendees: { create: [{ organizationId: CUMBRE, studentId }] },
      },
    });
  const noticesFor = (lessonId: string) =>
    admin.notification.findMany({
      where: {
        kind: "attendance_missing",
        dedupeKey: { startsWith: `attendance-missing:${lessonId}:` },
      },
      select: { userId: true, link: true, body: true },
    });

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    const user = await admin.user.create({
      data: { name: "Profe Olvidadiza", email: `${randomUUID()}@test.cl` },
    });
    await admin.membership.create({
      data: { organizationId: CUMBRE, userId: user.id, role: "teacher" },
    });
    const teacher = await admin.teacher.create({
      data: {
        organizationId: CUMBRE,
        userId: user.id,
        displayName: "Profe Olvidadiza",
        defaultHourlyRate: 15000,
      },
    });
    const sUser = await admin.user.create({
      data: { name: "Alumna sin marcar", email: `${randomUUID()}@test.cl` },
    });
    const student = await admin.student.create({
      data: { organizationId: CUMBRE, userId: sUser.id, isMinor: false },
    });
    teacherId = teacher.id;
    teacherUserId = user.id;
    studentId = student.id;
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("a las 2 h avisa al profe; al día siguiente, también a la academia; cada uno una vez", async () => {
    const startsAt = new Date("2029-10-03T20:00:00Z");
    const { id } = await lesson(startsAt);
    const end = startsAt.getTime() + HOUR;

    await run(new Date(end + HOUR));
    expect(await noticesFor(id)).toHaveLength(0);

    const first = await run(new Date(end + 2 * HOUR));
    expect(first.notified).toBe(1);
    await run(new Date(end + 3 * HOUR));
    const toTeacher = await noticesFor(id);
    expect(toTeacher).toEqual([
      expect.objectContaining({ userId: teacherUserId, link: `/profe/clases/${id}` }),
    ]);
    expect(toTeacher[0]!.body).toContain("falta marcar a 1 alumno");

    const nextDay = await run(new Date(end + 25 * HOUR));
    expect(nextDay.notified).toBe(staffIds.length);
    await run(new Date(end + 26 * HOUR));
    const all = await noticesFor(id);
    expect(all.map((n) => n.userId).sort()).toEqual([teacherUserId, ...staffIds].sort());
    expect(all.find((n) => n.userId === staffIds[0])!.link).toBe(`/admin/clases/${id}`);
  });

  it("no avisa si ya está marcada, si se canceló o si es de hace más de 7 días", async () => {
    const marked = await lesson(new Date("2029-10-10T20:00:00Z"));
    await admin.lessonAttendee.update({
      where: { lessonId_studentId: { lessonId: marked.id, studentId } },
      data: { attendance: "present" },
    });
    const cancelled = await lesson(new Date("2029-10-10T22:00:00Z"), "cancelled_by_teacher");
    const old = await lesson(new Date("2029-10-01T20:00:00Z"));

    await run(new Date("2029-10-11T20:00:00Z"));
    expect(await noticesFor(marked.id)).toHaveLength(0);
    expect(await noticesFor(cancelled.id)).toHaveLength(0);
    expect(await noticesFor(old.id)).toHaveLength(0);
  });
});
