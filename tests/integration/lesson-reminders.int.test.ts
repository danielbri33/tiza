import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import type { Email } from "@/lib/email";
import type { GoogleProviderFactory } from "@/modules/scheduling/application/meeting-links";
import { sendLessonRemindersForOrg } from "@/modules/scheduling/application/reminders";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const cumbre = seed.memberships.filter((m) => m.organization_id === CUMBRE);
const staffIds = cumbre
  .filter((m) => m.role === "owner" || m.role === "admin")
  .map((m) => m.user_id);
const subject = seed.subjects.find((s) => s.organization_id === CUMBRE)!;

// Septiembre de 2029: ningún otro archivo usa ese mes.
const HOUR = 3_600_000;
const ROOM = "https://zoom.us/j/999888777";

/** Si algún profe de este archivo llega a Google, el test falla. */
const noGoogle: GoogleProviderFactory = async () => {
  throw new Error("no debería llamar a Google");
};

describe("Recordatorios de clase", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let outbox: Email[];
  const send = async (e: Email) => {
    outbox.push(e);
  };
  const run = (now: Date) =>
    sendLessonRemindersForOrg(app, CUMBRE, { now, send, google: noGoogle });

  const newUser = (name: string) =>
    admin.user.create({ data: { name, email: `${randomUUID()}@test.cl` } });

  /** Profe, alumno y apoderado propios de este archivo. */
  const cast = async (teacher: { fixedMeetingUrl?: string } = {}) => {
    const tUser = await newUser("Profe Recordatorio");
    await admin.membership.create({
      data: { organizationId: CUMBRE, userId: tUser.id, role: "teacher" },
    });
    const t = await admin.teacher.create({
      data: {
        organizationId: CUMBRE,
        userId: tUser.id,
        displayName: "Profe Recordatorio",
        defaultHourlyRate: 15000,
        ...teacher,
      },
    });
    const sUser = await newUser("Tomás Recordado");
    const student = await admin.student.create({
      data: { organizationId: CUMBRE, userId: sUser.id, isMinor: true },
    });
    const gUser = await newUser("Marta Apoderada");
    const guardian = await admin.guardian.create({
      data: { organizationId: CUMBRE, userId: gUser.id },
    });
    await admin.studentGuardian.create({
      data: {
        organizationId: CUMBRE,
        studentId: student.id,
        guardianId: guardian.id,
        relationship: "madre",
        isPayer: true,
      },
    });
    return { teacher: t, tUser, sUser, gUser, studentId: student.id };
  };

  const lesson = (
    teacherId: string,
    studentId: string,
    startsAt: Date,
    extra: { modality?: "online" | "in_person"; location?: string; meetingUrl?: string } = {},
  ) =>
    admin.lesson.create({
      data: {
        organizationId: CUMBRE,
        teacherId,
        subjectId: subject.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + HOUR),
        modality: extra.modality ?? "in_person",
        location: extra.location,
        meetingUrl: extra.meetingUrl,
        meetingProvider: extra.meetingUrl ? "fixed_link" : undefined,
        status: "scheduled",
        source: "booking",
        attendees: { create: [{ organizationId: CUMBRE, studentId }] },
      },
    });

  const to = (email: string) => outbox.filter((e) => e.to === email);

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("24 h y 1 h antes avisa una vez al profe, al alumno y al apoderado, con la dirección", async () => {
    const c = await cast();
    const startsAt = new Date("2029-09-05T20:00:00Z");
    await lesson(c.teacher.id, c.studentId, startsAt, { location: "Sala 3, Providencia" });

    // 25 h antes: todavía nada.
    outbox = [];
    await run(new Date(startsAt.getTime() - 25 * HOUR));
    expect(outbox).toHaveLength(0);

    // 23 h antes: recordatorio de 24 h a los tres.
    await run(new Date(startsAt.getTime() - 23 * HOUR));
    for (const u of [c.tUser, c.sUser, c.gUser]) expect(to(u.email)).toHaveLength(1);
    const forGuardian = to(c.gUser.email)[0]!;
    expect(forGuardian.text).toContain("Sala 3, Providencia");
    expect(forGuardian.text).toContain("Tomás Recordado");
    expect(forGuardian.text).toContain("/familia/clases/");
    expect(to(c.tUser.email)[0]!.text).toContain("/profe/clases/");

    // La tarea corre de nuevo 15 min después: no repite.
    await run(new Date(startsAt.getTime() - 23 * HOUR + 15 * 60_000));
    expect(outbox).toHaveLength(3);

    // 45 min antes: recordatorio de 1 h, también una vez.
    await run(new Date(startsAt.getTime() - 45 * 60_000));
    await run(new Date(startsAt.getTime() - 30 * 60_000));
    expect(outbox).toHaveLength(6);
    expect(to(c.sUser.email)[1]!.subject).not.toBe(to(c.sUser.email)[0]!.subject);

    // Ya empezada: nada más.
    await run(new Date(startsAt.getTime() + 10 * 60_000));
    expect(outbox).toHaveLength(6);
  });

  it("la clase online lleva el enlace; si se reagenda, se recuerda de nuevo", async () => {
    const c = await cast();
    const startsAt = new Date("2029-09-10T20:00:00Z");
    const l = await lesson(c.teacher.id, c.studentId, startsAt, {
      modality: "online",
      meetingUrl: ROOM,
    });

    outbox = [];
    await run(new Date(startsAt.getTime() - 2 * HOUR));
    expect(to(c.sUser.email)).toHaveLength(1);
    expect(to(c.sUser.email)[0]!.text).toContain(ROOM);

    const moved = new Date("2029-09-11T20:00:00Z");
    await admin.lesson.update({
      where: { id: l.id },
      data: { startsAt: moved, endsAt: new Date(moved.getTime() + HOUR) },
    });
    await run(new Date(moved.getTime() - 2 * HOUR));
    expect(to(c.sUser.email)).toHaveLength(2);
  });

  it("no recuerda a quien ya avisó que falta ni las clases canceladas", async () => {
    const c = await cast();
    const startsAt = new Date("2029-09-15T20:00:00Z");
    const l = await lesson(c.teacher.id, c.studentId, startsAt);
    await admin.lessonAttendee.update({
      where: { lessonId_studentId: { lessonId: l.id, studentId: c.studentId } },
      data: { attendance: "absent_notice" },
    });
    const other = await lesson(c.teacher.id, c.studentId, new Date("2029-09-15T22:00:00Z"));
    await admin.lesson.update({
      where: { id: other.id },
      data: { status: "cancelled_by_teacher" },
    });

    outbox = [];
    await run(new Date(startsAt.getTime() - 3 * HOUR));
    expect(to(c.sUser.email)).toHaveLength(0);
    expect(to(c.gUser.email)).toHaveLength(0);
    expect(to(c.tUser.email)).toHaveLength(1);
  });

  it("clase online sin enlace: avisa en la campanita y por correo al profe y a la academia, una vez", async () => {
    const c = await cast();
    const startsAt = new Date("2029-09-20T20:00:00Z");
    const l = await lesson(c.teacher.id, c.studentId, startsAt, { modality: "online" });
    const notices = () =>
      admin.notification.findMany({
        where: { organizationId: CUMBRE, kind: "lesson_missing_link", link: { not: null } },
        select: { userId: true, link: true, dedupeKey: true },
      });
    const mine = async () => (await notices()).filter((n) => n.dedupeKey?.includes(l.id));

    outbox = [];
    const first = await run(new Date(startsAt.getTime() - 20 * HOUR));
    expect(first.missingLinkAlerts).toBe(1);
    await run(new Date(startsAt.getTime() - 19 * HOUR));

    const created = await mine();
    expect(created.map((n) => n.userId).sort()).toEqual([c.tUser.id, ...staffIds].sort());
    expect(created.find((n) => n.userId === c.tUser.id)!.link).toBe("/profe/clases-online");
    expect(created.find((n) => n.userId === staffIds[0])!.link).toBe(`/admin/clases/${l.id}`);

    const alerts = outbox.filter((e) => e.subject.startsWith("Clase online sin enlace"));
    expect(alerts).toHaveLength(1 + staffIds.length);

    // El recordatorio al alumno dice que el enlace aparecerá en Tiza.
    expect(to(c.sUser.email)[0]!.text).toContain("El enlace aparecerá en Tiza");

    // Horas después sigue sin enlace, pero el aviso no se repite.
    const next = await run(new Date(startsAt.getTime() - 2 * HOUR));
    expect(next.missingLinkAlerts).toBe(0);
  });

  it("el enlace fijo del profe se pone antes de recordar", async () => {
    const c = await cast({ fixedMeetingUrl: ROOM });
    const startsAt = new Date("2029-09-25T20:00:00Z");
    await lesson(c.teacher.id, c.studentId, startsAt, { modality: "online" });

    outbox = [];
    const result = await run(new Date(startsAt.getTime() - 5 * HOUR));
    expect(result.missingLinkAlerts).toBe(0);
    expect(to(c.gUser.email)[0]!.text).toContain(ROOM);
  });
});
