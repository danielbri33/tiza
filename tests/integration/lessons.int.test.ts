import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { loadMember } from "@/modules/identity/application/membership";
import { packageBalances } from "@/modules/scheduling/application/booking";
import type { SchedulingMember } from "@/modules/scheduling/application/common";
import {
  cancelLesson,
  getLesson,
  listOpenMakeups,
  makeupSeats,
  previewCancellation,
  rescheduleLesson,
  rescheduleOptions,
  useMakeup,
} from "@/modules/scheduling/application/lessons";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbre = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);
const ownerId = inCumbre(seed.memberships).find((m) => m.role === "owner")!.user_id;
const teacher = inCumbre(seed.teachers).find((t) => t.id.startsWith("5082ec35"))!;
const subjectId = seed.groups.find((g) => g.teacher_id === teacher.id)!.subject_id;
const monthlyPlan = inCumbre(seed.plans).find((p) => p.kind === "monthly")!;
const packagePlan = inCumbre(seed.plans).find((p) => p.kind === "package")!;
const link = seed.student_guardians.find((sg) =>
  inCumbre(seed.students).some((s) => s.id === sg.student_id),
)!;
const guardianUserId = seed.guardians.find((g) => g.id === link.guardian_id)!.user_id;
const pupilId = link.student_id;
const otherId = inCumbre(seed.students).find((s) => s.id !== pupilId)!.id;

// Febrero 2027 en Chile es UTC-3. "Ahora": viernes 5 a mediodía.
const NOW = new Date("2027-02-05T15:00:00Z");
/** Hora local de Chile en febrero 2027 → Date UTC. */
const cl = (date: string, time: string) => new Date(`${date}T${time}:00-03:00`);
const hoursBefore = (d: Date, h: number) => new Date(d.getTime() - h * 3_600_000);

describe("Cancelar, reagendar y recuperaciones", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let owner: SchedulingMember;
  let guardian: SchedulingMember;
  let groupId: string;
  let packageId: string;

  const groupLesson = async (startsAt: Date, students: string[], minutes = 90) => {
    const lesson = await admin.lesson.create({
      data: {
        organizationId: CUMBRE,
        teacherId: teacher.id,
        subjectId,
        groupId,
        startsAt,
        endsAt: new Date(startsAt.getTime() + minutes * 60_000),
        modality: "in_person",
        source: "recurring",
        attendees: {
          create: students.map((studentId) => ({ organizationId: CUMBRE, studentId })),
        },
      },
    });
    return lesson.id;
  };

  const individualLesson = async (startsAt: Date, minutes = 60) => {
    const lesson = await admin.lesson.create({
      data: {
        organizationId: CUMBRE,
        teacherId: teacher.id,
        subjectId,
        packageId,
        startsAt,
        endsAt: new Date(startsAt.getTime() + minutes * 60_000),
        modality: "online",
        source: "booking",
        attendees: { create: [{ organizationId: CUMBRE, studentId: pupilId }] },
      },
    });
    return lesson.id;
  };

  const remaining = async () =>
    (await packageBalances(owner, pupilId, { client: app, now: NOW })).find(
      (p) => p.id === packageId,
    )?.remainingMinutes;

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    owner = { organizationId: CUMBRE, actor: (await loadMember(ownerId, CUMBRE, app))!.actor };
    guardian = {
      organizationId: CUMBRE,
      actor: (await loadMember(guardianUserId, CUMBRE, app))!.actor,
    };
    const group = await admin.group.create({
      data: {
        organizationId: CUMBRE,
        name: `Grupo cancelaciones ${Date.now()}`,
        teacherId: teacher.id,
        subjectId,
        capacity: 2,
        durationMinutes: 90,
        modality: "in_person",
        weeklySlots: [],
        validFrom: new Date("2027-02-01T00:00:00Z"),
      },
    });
    groupId = group.id;
    await admin.enrollment.create({
      data: {
        organizationId: CUMBRE,
        studentId: pupilId,
        groupId,
        planId: monthlyPlan.id,
        startsOn: new Date("2027-02-01T00:00:00Z"),
      },
    });
    const pkg = await admin.package.create({
      data: {
        organizationId: CUMBRE,
        studentId: pupilId,
        planId: packagePlan.id,
        teacherId: teacher.id,
        purchasedOn: new Date("2027-02-01T00:00:00Z"),
        creditsMinutesTotal: 300,
        expiresOn: new Date("2027-04-30T00:00:00Z"),
      },
    });
    packageId = pkg.id;
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  describe("cancelar", () => {
    it("el profe cancela: la clase se cae y cada alumno recibe recuperación", async () => {
      const id = await groupLesson(cl("2027-02-08", "15:00"), [pupilId, otherId]);
      const outcome = await cancelLesson(
        owner,
        { lessonId: id, by: "teacher", reason: "Profe enferma" },
        { client: app, now: NOW },
      );
      expect(outcome.lessonStatus).toBe("cancelled_by_teacher");
      const lesson = await admin.lesson.findUniqueOrThrow({ where: { id } });
      expect(lesson).toMatchObject({
        status: "cancelled_by_teacher",
        cancellationReason: "Profe enferma",
      });
      const makeups = await admin.makeup.findMany({ where: { originLessonId: id } });
      expect(makeups.map((m) => m.studentId).sort()).toEqual([pupilId, otherId].sort());
      expect(makeups.every((m) => m.reason === "teacher_cancelled")).toBe(true);
      const events = await admin.lessonEvent.findMany({ where: { lessonId: id } });
      expect(events.map((e) => e.type)).toEqual(["cancelled"]);
    });

    it("la apoderada no puede cancelar como profe", async () => {
      const id = await groupLesson(cl("2027-02-08", "17:00"), [pupilId]);
      await expect(
        cancelLesson(guardian, { lessonId: id, by: "teacher" }, { client: app, now: NOW }),
      ).rejects.toMatchObject({ code: "forbidden" });
    });

    it("alumno de grupo a tiempo: la clase sigue, él queda ausente con aviso y con recuperación", async () => {
      const start = cl("2027-02-10", "15:00");
      const id = await groupLesson(start, [pupilId, otherId]);
      const input = { lessonId: id, by: "student" as const, studentId: pupilId };
      const preview = await previewCancellation(guardian, input, { client: app, now: NOW });
      expect(preview.lessonStatus).toBe("cancelled_in_time");
      await cancelLesson(guardian, input, { client: app, now: NOW });

      const lesson = await admin.lesson.findUniqueOrThrow({
        where: { id },
        include: { attendees: true },
      });
      expect(lesson.status).toBe("scheduled");
      const mine = lesson.attendees.find((a) => a.studentId === pupilId)!;
      expect(mine.attendance).toBe("absent_notice");
      const makeup = await admin.makeup.findFirstOrThrow({ where: { originLessonId: id } });
      expect(makeup).toMatchObject({ studentId: pupilId, reason: "cancelled_in_time" });
      expect(makeup.expiresOn.toISOString().slice(0, 10)).toBe("2027-03-12");
      await expect(cancelLesson(guardian, input, { client: app, now: NOW })).rejects.toMatchObject({
        code: "already_cancelled",
      });
    });

    it("alumno de grupo tarde: ausente con aviso, sin recuperación", async () => {
      const start = cl("2027-02-11", "15:00");
      const id = await groupLesson(start, [pupilId]);
      const outcome = await cancelLesson(
        guardian,
        { lessonId: id, by: "student", studentId: pupilId },
        { client: app, now: hoursBefore(start, 2) },
      );
      expect(outcome.lessonStatus).toBe("cancelled_late");
      expect(await admin.makeup.count({ where: { originLessonId: id } })).toBe(0);
    });

    it("individual a tiempo: se cancela y devuelve los minutos al paquete", async () => {
      const id = await individualLesson(cl("2027-02-09", "17:00"));
      const before = await remaining();
      await cancelLesson(
        guardian,
        { lessonId: id, by: "student", studentId: pupilId },
        { client: app, now: NOW },
      );
      expect((await admin.lesson.findUniqueOrThrow({ where: { id } })).status).toBe(
        "cancelled_in_time",
      );
      expect((await remaining())! - before!).toBe(60);
      expect(await admin.makeup.count({ where: { originLessonId: id } })).toBe(0);
    });

    it("individual tarde: se cancela pero los minutos se gastan", async () => {
      const start = cl("2027-02-09", "19:00");
      const id = await individualLesson(start);
      const before = await remaining();
      await cancelLesson(
        guardian,
        { lessonId: id, by: "student", studentId: pupilId },
        { client: app, now: hoursBefore(start, 3) },
      );
      expect((await admin.lesson.findUniqueOrThrow({ where: { id } })).status).toBe(
        "cancelled_late",
      );
      expect(await remaining()).toBe(before);
    });

    it("el alumno no cancela una clase que ya empezó", async () => {
      const start = cl("2027-02-12", "15:00");
      const id = await groupLesson(start, [pupilId]);
      await expect(
        cancelLesson(
          guardian,
          { lessonId: id, by: "student", studentId: pupilId },
          { client: app, now: new Date(start.getTime() + 60_000) },
        ),
      ).rejects.toMatchObject({ code: "lesson_started" });
    });
  });

  describe("reagendar", () => {
    it("la familia mueve una clase individual a un horario libre", async () => {
      const id = await individualLesson(cl("2027-02-15", "15:00"));
      const options = await rescheduleOptions(guardian, id, { client: app, now: NOW, days: 14 });
      const target = options.find(
        (s) => s.startsAt.getTime() === cl("2027-02-16", "16:00").getTime(),
      );
      expect(target).toBeDefined();
      await rescheduleLesson(
        guardian,
        { lessonId: id, startsAt: target!.startsAt },
        { client: app, now: NOW },
      );
      const lesson = await admin.lesson.findUniqueOrThrow({ where: { id } });
      expect(lesson.startsAt).toEqual(cl("2027-02-16", "16:00"));
      expect(lesson.endsAt).toEqual(cl("2027-02-16", "17:00"));
      const events = await admin.lessonEvent.findMany({ where: { lessonId: id } });
      expect(events.map((e) => e.type)).toEqual(["rescheduled"]);
    });

    it("la familia no reagenda con menos del plazo", async () => {
      const start = cl("2027-02-17", "15:00");
      const id = await individualLesson(start);
      await expect(
        rescheduleLesson(
          guardian,
          { lessonId: id, startsAt: cl("2027-02-18", "16:00") },
          { client: app, now: hoursBefore(start, 5) },
        ),
      ).rejects.toMatchObject({ code: "late_reschedule" });
    });

    it("la familia no mueve una clase de grupo; la academia sí", async () => {
      const id = await groupLesson(cl("2027-02-22", "15:00"), [pupilId]);
      await expect(
        rescheduleLesson(
          guardian,
          { lessonId: id, startsAt: cl("2027-02-23", "15:00") },
          { client: app, now: NOW },
        ),
      ).rejects.toMatchObject({ code: "group_reschedule" });
      await rescheduleLesson(
        owner,
        { lessonId: id, startsAt: cl("2027-02-23", "15:00") },
        { client: app, now: NOW },
      );
      expect((await admin.lesson.findUniqueOrThrow({ where: { id } })).startsAt).toEqual(
        cl("2027-02-23", "15:00"),
      );
    });

    it("no se mueve encima de otra clase del profe", async () => {
      const busy = cl("2027-02-24", "15:00");
      await groupLesson(busy, [otherId]);
      const id = await groupLesson(cl("2027-02-25", "15:00"), [pupilId]);
      await expect(
        rescheduleLesson(owner, { lessonId: id, startsAt: busy }, { client: app, now: NOW }),
      ).rejects.toMatchObject({ code: "slot_taken" });
      // La familia, con una individual, ni siquiera ve ese horario como libre.
      const single = await individualLesson(cl("2027-02-26", "15:00"));
      await expect(
        rescheduleLesson(guardian, { lessonId: single, startsAt: busy }, { client: app, now: NOW }),
      ).rejects.toMatchObject({ code: "slot_unavailable" });
    });
  });

  describe("recuperaciones", () => {
    it("se usa sumándose a otra clase de grupo con cupo, una sola vez", async () => {
      const origin = await groupLesson(cl("2027-02-01", "18:00"), [pupilId]);
      const makeup = await admin.makeup.create({
        data: {
          organizationId: CUMBRE,
          studentId: pupilId,
          originLessonId: origin,
          reason: "teacher_cancelled",
          expiresOn: new Date("2027-03-03T00:00:00Z"),
        },
      });
      const seatLesson = await groupLesson(cl("2027-03-01", "15:00"), [otherId]);
      const fullLesson = await groupLesson(cl("2027-03-02", "15:00"), [otherId]);
      const late = await groupLesson(cl("2027-03-04", "15:00"), [otherId]);

      const open = await listOpenMakeups(guardian, { client: app, now: NOW });
      expect(open.map((m) => m.id)).toContain(makeup.id);

      const seats = await makeupSeats(guardian, makeup.id, { client: app, now: NOW });
      const ids = seats.map((s) => s.lessonId);
      expect(ids).toContain(seatLesson);
      expect(ids).not.toContain(late); // después de que vence

      // Llenamos la otra clase para probar el cupo.
      await admin.lessonAttendee.create({
        data: {
          organizationId: CUMBRE,
          lessonId: fullLesson,
          studentId: inCumbre(seed.students)[5]!.id,
        },
      });
      await expect(
        useMakeup(
          guardian,
          { makeupId: makeup.id, lessonId: fullLesson },
          { client: app, now: NOW },
        ),
      ).rejects.toMatchObject({ code: "lesson_full" });

      await useMakeup(
        guardian,
        { makeupId: makeup.id, lessonId: seatLesson },
        { client: app, now: NOW },
      );
      expect(
        (await admin.makeup.findUniqueOrThrow({ where: { id: makeup.id } })).usedLessonId,
      ).toBe(seatLesson);
      await expect(
        useMakeup(
          guardian,
          { makeupId: makeup.id, lessonId: seatLesson },
          { client: app, now: NOW },
        ),
      ).rejects.toMatchObject({ code: "makeup_unavailable" });

      // Si cancela a tiempo la clase de recuperación, la recuperación vuelve.
      await cancelLesson(
        guardian,
        { lessonId: seatLesson, by: "student", studentId: pupilId },
        { client: app, now: NOW },
      );
      expect(
        (await admin.makeup.findUniqueOrThrow({ where: { id: makeup.id } })).usedLessonId,
      ).toBeNull();
      const detail = await getLesson(owner, seatLesson, { client: app, now: NOW });
      expect(detail.attendees.map((a) => a.studentId)).toEqual([otherId]);
    });

    it("en una clase de grupo, la apoderada solo ve a su pupilo", async () => {
      const id = await groupLesson(cl("2027-03-08", "15:00"), [pupilId, otherId]);
      const detail = await getLesson(guardian, id, { client: app, now: NOW });
      expect(detail.attendees.map((a) => a.studentId)).toEqual([pupilId]);
      expect(detail.can.seesAll).toBe(false);
      const full = await getLesson(owner, id, { client: app, now: NOW });
      expect(full.attendees).toHaveLength(2);
    });

    it("la apoderada solo ve el detalle de clases de sus pupilos", async () => {
      const id = await groupLesson(cl("2027-03-05", "15:00"), [otherId]);
      await expect(getLesson(guardian, id, { client: app, now: NOW })).rejects.toMatchObject({
        code: "not_found",
      });
    });
  });
});
