import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { loadMember } from "@/modules/identity/application/membership";
import type { TrackingMember } from "@/modules/tracking/application/common";
import {
  monthsEndingAt,
  studentProgressReport,
  teacherProgressStudents,
} from "@/modules/tracking/application/progress";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const cumbre = seed.memberships.filter((m) => m.organization_id === CUMBRE);
const adminId = cumbre.find(
  (m) => m.role === "admin" && cumbre.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;
const diego = seed.teachers.find((t) => t.id.startsWith("1558db6b"))!;
const valentina = seed.teachers.find((t) => t.id.startsWith("5082ec35"))!;
const diegoGroup = seed.groups.find((g) => g.teacher_id === diego.id)!;
const enrolled = new Set(
  seed.enrollments
    .filter((e) => e.group_id === diegoGroup.id && e.status !== "ended")
    .map((e) => e.student_id),
);
const studentUsers = new Set(cumbre.filter((m) => m.role === "student").map((m) => m.user_id));
const guardianOf = (studentId: string) => {
  const link = seed.student_guardians.find((sg) => sg.student_id === studentId);
  return link && seed.guardians.find((g) => g.id === link.guardian_id)!.user_id;
};
const alumno = seed.students.find(
  (s) => enrolled.has(s.id) && studentUsers.has(s.user_id) && guardianOf(s.id),
)!;
const guardianId = guardianOf(alumno.id)!;
const otherGuardianId = seed.student_guardians
  .map((sg) => guardianOf(sg.student_id)!)
  .find(
    (g) =>
      g &&
      g !== guardianId &&
      !seed.student_guardians.some(
        (sg) => sg.student_id === alumno.id && guardianOf(sg.student_id) === g,
      ),
  )!;

// Diciembre de 2028 y enero de 2029: ningún otro archivo usa esos meses.
const NOW = new Date("2029-01-20T15:00:00Z");

describe("Progreso del alumno", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  const as = async (userId: string): Promise<TrackingMember> => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });
  const report = async (userId: string) =>
    studentProgressReport(await as(userId), alumno.id, { client: app, now: NOW, months: 2 });

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());

    const lesson = async (
      iso: string,
      attendance: "present" | "absent_notice" | "pending",
      status: "completed" | "cancelled_by_teacher" = "completed",
    ) => {
      const startsAt = new Date(iso);
      return admin.lesson.create({
        data: {
          organizationId: CUMBRE,
          teacherId: diego.id,
          subjectId: diegoGroup.subject_id,
          groupId: diegoGroup.id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 90 * 60_000),
          modality: "in_person",
          source: "recurring",
          status,
          attendees: { create: [{ organizationId: CUMBRE, studentId: alumno.id, attendance }] },
        },
      });
    };
    const dec1 = await lesson("2028-12-05T20:00:00Z", "present");
    await lesson("2028-12-12T20:00:00Z", "present");
    await lesson("2028-12-19T20:00:00Z", "absent_notice");
    await lesson("2028-12-21T20:00:00Z", "absent_notice", "cancelled_by_teacher");
    // 31 dic a las 22:00 en Chile ya es 1 ene en UTC: cuenta para diciembre.
    const dec31 = await lesson("2029-01-01T01:00:00Z", "pending");
    await lesson("2029-01-09T20:00:00Z", "present");

    const note = (
      lessonId: string,
      topic: string,
      visibility: "staff_only" | "guardians_and_students",
    ) =>
      admin.lessonNote.create({
        data: {
          organizationId: CUMBRE,
          lessonId,
          authorId: diego.user_id,
          topic,
          summary: "Resumen.",
          visibility,
        },
      });
    await note(dec1.id, "Inferencias", "guardians_and_students");
    await note(dec31.id, "Solo para el equipo", "staff_only");

    const task = async (dueOn: string, status: "graded" | "pending", scoreTenths: number | null) =>
      admin.assignment.create({
        data: {
          organizationId: CUMBRE,
          groupId: diegoGroup.id,
          teacherId: diego.id,
          title: `Tarea ${dueOn}`,
          dueOn: new Date(`${dueOn}T00:00:00Z`),
          submissions: {
            create: [{ organizationId: CUMBRE, studentId: alumno.id, status, scoreTenths }],
          },
        },
      });
    await task("2028-12-10", "graded", 55);
    await task("2028-12-20", "graded", 60);
    await task("2029-01-25", "pending", null);
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("arma los meses hacia atrás, cruzando el año", () => {
    expect(monthsEndingAt("2029-01", 3)).toEqual(["2028-11", "2028-12", "2029-01"]);
    expect(monthsEndingAt("2028-12", 1)).toEqual(["2028-12"]);
  });

  it("el profe ve asistencia, promedio, tareas y todos los temas por mes", async () => {
    const { student, months } = await report(diego.user_id);
    expect(student.id).toBe(alumno.id);
    expect(months.map((m) => m.month)).toEqual(["2028-12", "2029-01"]);

    const [dec, jan] = months;
    // La clase que canceló el profe no cuenta; la del 31 está pendiente.
    expect(dec).toMatchObject({
      present: 2,
      marked: 3,
      attendanceBp: 6666,
      averageTenths: 58,
      gradedCount: 2,
      submitted: 2,
      assigned: 2,
      topics: ["Inferencias", "Solo para el equipo"],
    });
    expect(jan).toMatchObject({
      present: 1,
      marked: 1,
      attendanceBp: 10000,
      averageTenths: null,
      submitted: 0,
      assigned: 1,
      topics: [],
    });
  });

  it("la familia no ve los temas de notas solo para el equipo", async () => {
    for (const userId of [guardianId, alumno.user_id]) {
      const { months } = await report(userId);
      expect(months[0]!.topics).toEqual(["Inferencias"]);
      expect(months[0]!.attendanceBp).toBe(6666);
    }
    expect((await report(adminId)).months[0]!.topics).toHaveLength(2);
  });

  it("otros no lo ven: otro apoderado, otro profe, un id inválido", async () => {
    for (const userId of [otherGuardianId, valentina.user_id]) {
      await expect(report(userId)).rejects.toMatchObject({ code: "not_found" });
    }
    await expect(
      studentProgressReport(await as(adminId), "no-es-uuid", { client: app, now: NOW }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("el profe tiene la lista de sus alumnos", async () => {
    const list = await teacherProgressStudents(await as(diego.user_id), { client: app });
    expect(list.map((s) => s.id)).toContain(alumno.id);
  });
});
