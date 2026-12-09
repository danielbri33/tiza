import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { loadMember } from "@/modules/identity/application/membership";
import {
  markAttendance,
  teacherDay,
  unmarkedLessons,
} from "@/modules/scheduling/application/attendance";
import type { SchedulingMember } from "@/modules/scheduling/application/common";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbre = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);
const memberships = inCumbre(seed.memberships);
const ownerId = memberships.find((m) => m.role === "owner")!.user_id;
const adminId = memberships.find(
  (m) => m.role === "admin" && memberships.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;
const teacher = inCumbre(seed.teachers).find((t) => t.id.startsWith("75ad6f96"))!;
const otherTeacher = inCumbre(seed.teachers).find((t) => t.id.startsWith("70dfb14e"))!;
const subjectId = inCumbre(seed.subjects)[0]!.id;
const link = seed.student_guardians.find((sg) =>
  inCumbre(seed.students).some((s) => s.id === sg.student_id),
)!;
const guardianUserId = seed.guardians.find((g) => g.id === link.guardian_id)!.user_id;
const [s1, s2] = inCumbre(seed.students)
  .slice(10, 12)
  .map((s) => s.id);

// Abril 2027 en Chile: UTC-3 hasta el domingo 4, después UTC-4.
const cl = (date: string, time: string) => new Date(`${date}T${time}:00-04:00`);
const minutesAfter = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);

describe("Asistencia", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  const as = async (userId: string): Promise<SchedulingMember> => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });
  let profe: SchedulingMember;
  let otro: SchedulingMember;
  let adminM: SchedulingMember;
  let owner: SchedulingMember;
  let guardian: SchedulingMember;

  const lesson = async (startsAt: Date, students = [s1!, s2!], teacherId = teacher.id) =>
    (
      await admin.lesson.create({
        data: {
          organizationId: CUMBRE,
          teacherId,
          subjectId,
          startsAt,
          endsAt: minutesAfter(startsAt, 60),
          modality: "in_person",
          source: "booking",
          attendees: {
            create: students.map((studentId) => ({ organizationId: CUMBRE, studentId })),
          },
        },
      })
    ).id;

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    profe = await as(teacher.user_id);
    otro = await as(otherTeacher.user_id);
    adminM = await as(adminId);
    owner = await as(ownerId);
    guardian = await as(guardianUserId);
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("el profe marca durante la clase y, con todos marcados, queda dictada", async () => {
    const start = cl("2027-04-12", "15:00");
    const id = await lesson(start);
    const now = minutesAfter(start, 10);
    const first = await markAttendance(
      profe,
      { lessonId: id, marks: [{ studentId: s1!, attendance: "present" }] },
      { client: app, now },
    );
    expect(first).toEqual({ mode: "mark", changed: 1 });
    expect((await admin.lesson.findUniqueOrThrow({ where: { id } })).status).toBe("scheduled");

    await markAttendance(
      profe,
      { lessonId: id, marks: [{ studentId: s2!, attendance: "absent_notice" }] },
      { client: app, now },
    );
    const done = await admin.lesson.findUniqueOrThrow({
      where: { id },
      include: { attendees: true },
    });
    expect(done.status).toBe("completed");
    expect(done.attendees.every((a) => a.markedAt !== null)).toBe(true);
    const events = await admin.lessonEvent.findMany({ where: { lessonId: id } });
    expect(events.map((e) => e.type)).toEqual(["attendance_marked", "attendance_marked"]);

    // Marcar lo mismo otra vez no cambia nada.
    const again = await markAttendance(
      profe,
      { lessonId: id, marks: [{ studentId: s2!, attendance: "absent_notice" }] },
      { client: app, now },
    );
    expect(again.changed).toBe(0);
  });

  it("nadie marca antes de que empiece", async () => {
    const start = cl("2027-04-12", "17:00");
    const id = await lesson(start);
    await expect(
      markAttendance(
        profe,
        { lessonId: id, marks: [{ studentId: s1!, attendance: "present" }] },
        { client: app, now: minutesAfter(start, -5) },
      ),
    ).rejects.toMatchObject({ code: "attendance_not_started" });
  });

  it("pasado el plazo el profe queda bloqueado; el admin corrige con motivo y se audita", async () => {
    const start = cl("2027-04-13", "15:00");
    const id = await lesson(start);
    const late = minutesAfter(start, 60 + 48 * 60); // justo 48 h después del término
    const marks = [{ studentId: s1!, attendance: "present" as const }];
    await expect(
      markAttendance(profe, { lessonId: id, marks }, { client: app, now: late }),
    ).rejects.toMatchObject({ code: "attendance_locked" });
    await expect(
      markAttendance(adminM, { lessonId: id, marks }, { client: app, now: late }),
    ).rejects.toMatchObject({ code: "reason_required" });

    const result = await markAttendance(
      adminM,
      { lessonId: id, marks, reason: "El profe avisó por WhatsApp" },
      { client: app, now: late },
    );
    expect(result.mode).toBe("correct");
    const audit = await admin.auditLog.findFirstOrThrow({
      where: { action: "attendance.correct", entityId: id },
    });
    expect(audit.reason).toBe("El profe avisó por WhatsApp");
    const events = await admin.lessonEvent.findMany({ where: { lessonId: id } });
    expect(events.map((e) => e.type)).toEqual(["attendance_corrected"]);
  });

  it("otro profe y la familia no marcan", async () => {
    const start = cl("2027-04-13", "17:00");
    const id = await lesson(start, [link.student_id]);
    const now = minutesAfter(start, 5);
    const marks = [{ studentId: link.student_id, attendance: "present" as const }];
    await expect(
      markAttendance(otro, { lessonId: id, marks }, { client: app, now }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      markAttendance(guardian, { lessonId: id, marks }, { client: app, now }),
    ).rejects.toMatchObject({ code: "forbidden" });
    // El dueño sí.
    await markAttendance(owner, { lessonId: id, marks }, { client: app, now });
  });

  it("dos faltas sin aviso seguidas avisan una sola vez", async () => {
    const student = inCumbre(seed.students)[12]!.id;
    const streakEvents = () =>
      admin.outboxEvent
        .findMany({ where: { type: "attendance.absence_streak" } })
        .then((rows) =>
          rows.filter((r) => (r.payload as { studentId?: string }).studentId === student),
        );
    const before = (await streakEvents()).length;

    for (const [day, expected] of [
      ["2027-04-19", 0],
      ["2027-04-20", 1],
      ["2027-04-21", 1], // la tercera no repite el aviso
    ] as const) {
      const start = cl(day, "19:00");
      const id = await lesson(start, [student]);
      await markAttendance(
        profe,
        { lessonId: id, marks: [{ studentId: student, attendance: "absent_no_notice" }] },
        { client: app, now: minutesAfter(start, 15) },
      );
      expect((await streakEvents()).length - before).toBe(expected);
    }

    // Campanita: el apoderado (o el alumno, si no tiene) recibe un solo aviso.
    const notices = await admin.notification.findMany({
      where: { kind: "absences_in_row", dedupeKey: { startsWith: `absences-in-row:${student}:` } },
    });
    const guardianUsers = await admin.studentGuardian.findMany({
      where: { studentId: student },
      select: { guardian: { select: { userId: true } } },
    });
    const owner = await admin.student.findUniqueOrThrow({ where: { id: student } });
    const expectedUsers =
      guardianUsers.length > 0 ? guardianUsers.map((g) => g.guardian.userId) : [owner.userId];
    expect(notices.map((n) => n.userId).sort()).toEqual(expectedUsers.sort());
    expect(notices[0]).toMatchObject({ title: "2 faltas seguidas", link: "/familia/clases" });
  });

  it("Mis clases de hoy: las de hoy y las anteriores con plazo y sin marcar", async () => {
    const yesterday = await lesson(cl("2027-04-26", "16:00"));
    const today = await lesson(cl("2027-04-27", "16:00"));
    const old = await lesson(cl("2027-04-22", "16:00")); // plazo vencido
    const day = await teacherDay(profe, { client: app, now: cl("2027-04-27", "16:30") });
    expect(day.today.map((l) => l.id)).toContain(today);
    expect(day.today.find((l) => l.id === today)!.decision).toEqual({
      allowed: true,
      mode: "mark",
    });
    expect(day.pending.map((l) => l.id)).toContain(yesterday);
    expect(day.pending.map((l) => l.id)).not.toContain(old);

    const unmarked = await unmarkedLessons(adminM, { client: app, now: cl("2027-04-27", "16:30") });
    expect(unmarked.map((l) => l.id)).toContain(old);
    expect(unmarked.map((l) => l.id)).not.toContain(yesterday);
    await expect(unmarkedLessons(profe, { client: app })).rejects.toMatchObject({
      code: "forbidden",
    });
  });
});
