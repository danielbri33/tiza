import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import { localDateKey } from "@/lib/format";
import { emitEvent } from "@/lib/outbox";
import { isExclusionViolation } from "@/lib/pg-error";
import { can } from "@/modules/identity/domain/permissions";

import { localToUtc } from "../domain/availability";
import { meetingInfo, type MeetingInfo } from "../domain/meeting";
import type { AttendanceDecision } from "../domain/attendance-window";
import {
  type Billing,
  type CancellationOutcome,
  cancellationOutcome,
} from "../domain/cancellation";
import { attendanceDecisionForView } from "./attendance";
import { freeSlotsIn } from "./availability";
import { type GoogleProviderFactory, syncMeetingEvent } from "./meeting-links";
import { SchedulingError, type SchedulingMember } from "./common";
import { loadSettings } from "./settings";

type Options = { client?: PrismaClient; now?: Date; google?: GoogleProviderFactory };

function run<T>(member: SchedulingMember, fn: (tx: Tx) => Promise<T>, client?: PrismaClient) {
  return withOrg(member.organizationId, fn, { client, userId: member.actor.userId });
}

const dateColumn = (iso: string) => new Date(`${iso}T00:00:00Z`);
const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const HOUR = 3_600_000;

/** ¿Es personal de la academia para esta clase? (dueño, admin o su profe) */
const isStaffFor = (member: SchedulingMember, teacherId: string) =>
  can(member.actor, "booking.manage", { teacherId }) &&
  member.actor.roles.some((r) => r === "owner" || r === "admin" || r === "teacher");

// ── Lectura ─────────────────────────────────────────────────────────

export type LessonDetail = {
  id: string;
  title: string;
  subjectId: string;
  subjectName: string;
  teacherId: string;
  teacherName: string;
  groupId: string | null;
  groupName: string | null;
  startsAt: Date;
  endsAt: Date;
  status: string;
  modality: "in_person" | "online";
  cancellationReason: string | null;
  /** Enlace de la clase online (solo lo ven participantes y personal). */
  meeting: MeetingInfo;
  attendees: { studentId: string; name: string; attendance: string }[];
  events: { type: string; at: Date; actorName: string | null; data: unknown }[];
  /** Si puede marcar o corregir la asistencia ahora. */
  attendance: AttendanceDecision;
  /** Lo que puede hacer quien mira la clase. */
  can: {
    /** Ve a todos los alumnos de la clase (academia y profe). */
    seesAll: boolean;
    cancelAsTeacher: boolean;
    /** Alumnos por los que puede cancelar (familia o academia). */
    cancelForStudents: string[];
    reschedule: boolean;
  };
};

/** Detalle de una clase. La ve su profe, la academia y la familia de sus alumnos. */
export async function getLesson(
  member: SchedulingMember,
  lessonId: string,
  { client, now = new Date() }: Options = {},
): Promise<LessonDetail> {
  return run(
    member,
    async (tx) => {
      const lesson = await tx.lesson.findUnique({
        where: { id: lessonId },
        include: {
          teacher: { select: { displayName: true } },
          subject: { select: { name: true } },
          group: { select: { name: true } },
          attendees: { include: { student: { select: { user: { select: { name: true } } } } } },
          events: { include: { actor: { select: { name: true } } }, orderBy: { at: "asc" } },
        },
      });
      if (!lesson) throw new SchedulingError("not_found");
      // La academia y el profe ven a todo el curso; la familia, solo a sus alumnos
      // (los nombres de otros alumnos, muchas veces menores, no son suyos).
      const seesAll = can(member.actor, "lesson.view", { teacherId: lesson.teacherId });
      const attendees = seesAll
        ? lesson.attendees
        : lesson.attendees.filter((a) =>
            can(member.actor, "lesson.view", { studentId: a.studentId }),
          );
      if (attendees.length === 0 && !seesAll) throw new SchedulingError("not_found");

      const settings = await loadSettings(tx, member.organizationId);
      const scheduled = lesson.status === "scheduled";
      const future = lesson.startsAt > now;
      const staff = isStaffFor(member, lesson.teacherId);
      const inWindow =
        lesson.startsAt.getTime() - now.getTime() >= settings.cancellationWindowHours * HOUR;

      return {
        id: lesson.id,
        title: lesson.group?.name ?? lesson.subject.name,
        subjectId: lesson.subjectId,
        subjectName: lesson.subject.name,
        teacherId: lesson.teacherId,
        teacherName: lesson.teacher.displayName,
        groupId: lesson.groupId,
        groupName: lesson.group?.name ?? null,
        startsAt: lesson.startsAt,
        endsAt: lesson.endsAt,
        status: lesson.status,
        modality: lesson.modality,
        cancellationReason: lesson.cancellationReason,
        meeting: meetingInfo(lesson, now),
        attendees: attendees
          .map((a) => ({
            studentId: a.studentId,
            name: a.student.user.name,
            attendance: a.attendance,
          }))
          .sort((a, b) => a.name.localeCompare(b.name, "es")),
        events: lesson.events
          .filter((e) => {
            if (seesAll) return true;
            const studentId = (e.data as { studentId?: unknown } | null)?.studentId;
            return (
              typeof studentId !== "string" || attendees.some((a) => a.studentId === studentId)
            );
          })
          .map((e) => ({
            type: e.type,
            at: e.at,
            actorName: e.actor?.name ?? null,
            data: e.data,
          })),
        attendance: seesAll
          ? attendanceDecisionForView(member.actor, lesson, now, settings)
          : { allowed: false, reason: "role" },
        can: {
          seesAll,
          cancelAsTeacher: scheduled && staff,
          cancelForStudents:
            scheduled && future
              ? attendees
                  .filter(
                    (a) =>
                      a.attendance === "pending" &&
                      can(member.actor, "booking.manage", {
                        studentId: a.studentId,
                        teacherId: lesson.teacherId,
                      }),
                  )
                  .map((a) => a.studentId)
              : [],
          reschedule:
            scheduled &&
            future &&
            (staff ||
              (lesson.groupId === null &&
                inWindow &&
                lesson.attendees.some((a) =>
                  can(member.actor, "booking.manage", { studentId: a.studentId }),
                ))),
        },
      };
    },
    client,
  );
}

// ── Cancelar ────────────────────────────────────────────────────────

export type CancelInput =
  | { lessonId: string; by: "teacher"; reason?: string }
  | { lessonId: string; by: "student"; studentId: string; reason?: string };

type Plan = {
  outcome: CancellationOutcome;
  /** Si la cancelación es de un alumno dentro de un grupo, la clase sigue. */
  attendeeOnly: boolean;
  /** Recuperación usada para venir a esta clase (se devuelve si cancela a tiempo). */
  usedMakeupId: string | null;
};

async function planCancellation(
  tx: Tx,
  member: SchedulingMember,
  input: CancelInput,
  now: Date,
): Promise<{ plan: Plan; lesson: { id: string; teacherId: string; startsAt: Date } }> {
  const lesson = await tx.lesson.findUnique({
    where: { id: input.lessonId },
    include: { attendees: true },
  });
  if (!lesson) throw new SchedulingError("not_found");
  if (lesson.status !== "scheduled") throw new SchedulingError("not_cancellable");
  const settings = await loadSettings(tx, member.organizationId);

  if (input.by === "teacher") {
    if (!isStaffFor(member, lesson.teacherId)) throw new SchedulingError("forbidden");
    return {
      lesson,
      plan: {
        outcome: cancellationOutcome(lesson.startsAt, now, settings, "teacher", "monthly"),
        attendeeOnly: false,
        usedMakeupId: null,
      },
    };
  }

  const { studentId } = input;
  if (!can(member.actor, "booking.manage", { studentId, teacherId: lesson.teacherId })) {
    throw new SchedulingError("forbidden");
  }
  const attendee = lesson.attendees.find((a) => a.studentId === studentId);
  if (!attendee) throw new SchedulingError("not_found");
  if (attendee.attendance !== "pending") throw new SchedulingError("already_cancelled");
  if (lesson.startsAt <= now) throw new SchedulingError("lesson_started");

  const usedMakeup = await tx.makeup.findFirst({
    where: { studentId, usedLessonId: lesson.id },
  });
  let billing: Billing = "single";
  if (lesson.packageId) billing = "package";
  else if (lesson.groupId && !usedMakeup) {
    const day = dateColumn(localDateKey(lesson.startsAt));
    const enrollment = await tx.enrollment.findFirst({
      where: {
        studentId,
        groupId: lesson.groupId,
        startsOn: { lte: day },
        OR: [{ endsOn: null }, { endsOn: { gte: day } }],
      },
    });
    if (enrollment) billing = "monthly";
  }

  return {
    lesson,
    plan: {
      outcome: cancellationOutcome(lesson.startsAt, now, settings, "student", billing),
      attendeeOnly: lesson.groupId !== null,
      usedMakeupId: usedMakeup?.id ?? null,
    },
  };
}

/** Qué pasaría si se cancela ahora (para mostrarlo antes de confirmar). */
export async function previewCancellation(
  member: SchedulingMember,
  input: CancelInput,
  { client, now = new Date() }: Options = {},
): Promise<CancellationOutcome> {
  return run(
    member,
    async (tx) => (await planCancellation(tx, member, input, now)).plan.outcome,
    client,
  );
}

/**
 * Cancela una clase según `cancellationOutcome`:
 * - El profe (o la academia por él): se cancela la clase y cada alumno recibe
 *   una recuperación.
 * - Un alumno de una clase individual: se cancela la clase (a tiempo o tarde).
 * - Un alumno de un grupo: la clase sigue; él queda "ausente con aviso" y, a
 *   tiempo y con plan mensual, recibe una recuperación.
 */
export async function cancelLesson(
  member: SchedulingMember,
  input: CancelInput,
  { client, now = new Date(), google }: Options = {},
): Promise<CancellationOutcome> {
  const outcome = await run(
    member,
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM lessons WHERE id = ${input.lessonId}::uuid FOR UPDATE`;
      const { plan, lesson } = await planCancellation(tx, member, input, now);
      const { outcome } = plan;
      const reason = input.reason?.trim() || null;
      const orgId = member.organizationId;
      const makeupFor = async (studentId: string) => {
        if (!outcome.makeup) return;
        await tx.makeup.create({
          data: {
            organizationId: orgId,
            studentId,
            originLessonId: lesson.id,
            reason: outcome.makeup.reason,
            expiresOn: dateColumn(outcome.makeup.expiresOn),
          },
        });
      };
      const eventData = {
        by: input.by,
        outcome: { ...outcome, makeup: outcome.makeup },
        reason,
        ...(input.by === "student" ? { studentId: input.studentId } : {}),
      };

      if (input.by === "teacher") {
        await tx.lesson.update({
          where: { id: lesson.id },
          data: { status: outcome.lessonStatus, cancellationReason: reason },
        });
        const attendees = await tx.lessonAttendee.findMany({
          where: { lessonId: lesson.id, attendance: "pending" },
        });
        for (const a of attendees) await makeupFor(a.studentId);
        await tx.lessonEvent.create({
          data: {
            organizationId: orgId,
            lessonId: lesson.id,
            type: "cancelled",
            actorId: member.actor.userId,
            data: eventData,
          },
        });
        await emitEvent(tx, orgId, "lesson.cancelled", { lessonId: lesson.id, ...eventData });
        return outcome;
      }

      const { studentId } = input;
      if (plan.attendeeOnly) {
        if (plan.usedMakeupId && outcome.lessonStatus === "cancelled_in_time") {
          // Vino con una recuperación y avisa a tiempo: se le devuelve y deja el cupo.
          await tx.makeup.update({
            where: { id: plan.usedMakeupId },
            data: { usedLessonId: null },
          });
          await tx.lessonAttendee.delete({
            where: { lessonId_studentId: { lessonId: lesson.id, studentId } },
          });
        } else {
          await tx.lessonAttendee.update({
            where: { lessonId_studentId: { lessonId: lesson.id, studentId } },
            data: { attendance: "absent_notice", markedById: member.actor.userId, markedAt: now },
          });
          await makeupFor(studentId);
        }
      } else {
        await tx.lesson.update({
          where: { id: lesson.id },
          data: { status: outcome.lessonStatus, cancellationReason: reason },
        });
        await makeupFor(studentId);
      }
      await tx.lessonEvent.create({
        data: {
          organizationId: orgId,
          lessonId: lesson.id,
          type: plan.attendeeOnly ? "attendee_cancelled" : "cancelled",
          actorId: member.actor.userId,
          data: eventData,
        },
      });
      await emitEvent(tx, orgId, plan.attendeeOnly ? "attendance.cancelled" : "lesson.cancelled", {
        lessonId: lesson.id,
        ...eventData,
      });
      return outcome;
    },
    client,
  );
  await syncMeetingEvent(member.organizationId, input.lessonId, "cancelled", { client, google });
  return outcome;
}

// ── Reagendar ───────────────────────────────────────────────────────

/** Horarios libres para mover una clase (su propio horario no cuenta como ocupado). */
export async function rescheduleOptions(
  member: SchedulingMember,
  lessonId: string,
  { days = 14, client, now = new Date() }: Options & { days?: number } = {},
) {
  return run(
    member,
    async (tx) => {
      const lesson = await tx.lesson.findUnique({ where: { id: lessonId } });
      if (!lesson) throw new SchedulingError("not_found");
      const today = localDateKey(now);
      const end = new Date(`${today}T12:00:00Z`);
      end.setUTCDate(end.getUTCDate() + days);
      return freeSlotsIn(
        tx,
        {
          teacherId: lesson.teacherId,
          from: localToUtc(today, "00:00"),
          to: localToUtc(isoDate(end), "00:00"),
          durationMinutes: Math.round(
            (lesson.endsAt.getTime() - lesson.startsAt.getTime()) / 60_000,
          ),
          ignoreLessonId: lesson.id,
        },
        now,
      );
    },
    client,
  );
}

/**
 * Mueve una clase a otro horario (misma duración y profe).
 * - Academia y profe: cuando quieran antes de que empiece.
 * - Familia: solo clases individuales y con la anticipación del plazo de
 *   cancelación; el nuevo horario debe estar libre en la disponibilidad.
 */
export async function rescheduleLesson(
  member: SchedulingMember,
  input: { lessonId: string; startsAt: Date },
  { client, now = new Date(), google }: Options = {},
): Promise<void> {
  try {
    await run(
      member,
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM lessons WHERE id = ${input.lessonId}::uuid FOR UPDATE`;
        const lesson = await tx.lesson.findUnique({
          where: { id: input.lessonId },
          include: { attendees: true },
        });
        if (!lesson) throw new SchedulingError("not_found");
        if (lesson.status !== "scheduled") throw new SchedulingError("not_cancellable");
        if (lesson.startsAt <= now) throw new SchedulingError("lesson_started");
        if (input.startsAt <= now) throw new SchedulingError("slot_unavailable");

        const duration = lesson.endsAt.getTime() - lesson.startsAt.getTime();
        const staff = isStaffFor(member, lesson.teacherId);
        if (!staff) {
          const family = lesson.attendees.some((a) =>
            can(member.actor, "booking.manage", { studentId: a.studentId }),
          );
          if (!family) throw new SchedulingError("forbidden");
          if (lesson.groupId) throw new SchedulingError("group_reschedule");
          const settings = await loadSettings(tx, member.organizationId);
          if (lesson.startsAt.getTime() - now.getTime() < settings.cancellationWindowHours * HOUR) {
            throw new SchedulingError("late_reschedule");
          }
          const day = localDateKey(input.startsAt);
          const next = new Date(`${day}T12:00:00Z`);
          next.setUTCDate(next.getUTCDate() + 1);
          const free = await freeSlotsIn(
            tx,
            {
              teacherId: lesson.teacherId,
              from: localToUtc(day, "00:00"),
              to: localToUtc(isoDate(next), "00:00"),
              durationMinutes: Math.round(duration / 60_000),
              ignoreLessonId: lesson.id,
            },
            now,
          );
          if (!free.some((s) => s.startsAt.getTime() === input.startsAt.getTime())) {
            throw new SchedulingError("slot_unavailable");
          }
        }

        const endsAt = new Date(input.startsAt.getTime() + duration);
        await tx.lesson.update({
          where: { id: lesson.id },
          data: { startsAt: input.startsAt, endsAt },
        });
        const data = {
          from: lesson.startsAt.toISOString(),
          to: input.startsAt.toISOString(),
        };
        await tx.lessonEvent.create({
          data: {
            organizationId: member.organizationId,
            lessonId: lesson.id,
            type: "rescheduled",
            actorId: member.actor.userId,
            data,
          },
        });
        await emitEvent(tx, member.organizationId, "lesson.rescheduled", {
          lessonId: lesson.id,
          ...data,
        });
      },
      client,
    );
  } catch (error) {
    // El nuevo horario choca con otra clase del profe (restricción EXCLUDE).
    if (isExclusionViolation(error)) throw new SchedulingError("slot_taken");
    throw error;
  }
  await syncMeetingEvent(member.organizationId, input.lessonId, "moved", { client, google });
}

// ── Recuperaciones ──────────────────────────────────────────────────

export type OpenMakeup = {
  id: string;
  studentId: string;
  studentName: string;
  subjectName: string;
  reason: "teacher_cancelled" | "cancelled_in_time";
  originStartsAt: Date;
  expiresOn: string;
};

/** Recuperaciones sin usar y vigentes de los alumnos que esta persona maneja. */
export async function listOpenMakeups(
  member: SchedulingMember,
  { client, now = new Date() }: Options = {},
): Promise<OpenMakeup[]> {
  return run(
    member,
    async (tx) => {
      const makeups = await tx.makeup.findMany({
        where: { usedLessonId: null, expiresOn: { gte: dateColumn(localDateKey(now)) } },
        include: {
          student: { select: { user: { select: { name: true } } } },
          originLesson: { select: { startsAt: true, subject: { select: { name: true } } } },
        },
        orderBy: { expiresOn: "asc" },
      });
      return makeups
        .filter((m) => can(member.actor, "booking.manage", { studentId: m.studentId }))
        .map((m) => ({
          id: m.id,
          studentId: m.studentId,
          studentName: m.student.user.name,
          subjectName: m.originLesson.subject.name,
          reason: m.reason,
          originStartsAt: m.originLesson.startsAt,
          expiresOn: isoDate(m.expiresOn),
        }));
    },
    client,
  );
}

export type MakeupSeat = {
  lessonId: string;
  groupName: string;
  teacherName: string;
  startsAt: Date;
  endsAt: Date;
  freeSeats: number;
};

async function findMakeup(tx: Tx, member: SchedulingMember, makeupId: string, now: Date) {
  const makeup = await tx.makeup.findUnique({
    where: { id: makeupId },
    include: { originLesson: { select: { subjectId: true } } },
  });
  if (!makeup) throw new SchedulingError("not_found");
  if (!can(member.actor, "booking.manage", { studentId: makeup.studentId })) {
    throw new SchedulingError("forbidden");
  }
  if (makeup.usedLessonId || isoDate(makeup.expiresOn) < localDateKey(now)) {
    throw new SchedulingError("makeup_unavailable");
  }
  return makeup;
}

/**
 * Clases de grupo donde se puede usar la recuperación: misma asignatura,
 * futuras, antes de que venza, con cupo y sin el alumno ya inscrito.
 */
export async function makeupSeats(
  member: SchedulingMember,
  makeupId: string,
  { client, now = new Date() }: Options = {},
): Promise<MakeupSeat[]> {
  return run(
    member,
    async (tx) => {
      const makeup = await findMakeup(tx, member, makeupId, now);
      const lastDay = new Date(`${isoDate(makeup.expiresOn)}T12:00:00Z`);
      lastDay.setUTCDate(lastDay.getUTCDate() + 1);
      const lessons = await tx.lesson.findMany({
        where: {
          status: "scheduled",
          subjectId: makeup.originLesson.subjectId,
          groupId: { not: null },
          startsAt: { gt: now, lt: localToUtc(isoDate(lastDay), "00:00") },
          attendees: { none: { studentId: makeup.studentId } },
        },
        include: {
          group: { select: { name: true, capacity: true } },
          teacher: { select: { displayName: true } },
          _count: { select: { attendees: true } },
        },
        orderBy: { startsAt: "asc" },
        take: 50,
      });
      return lessons
        .map((l) => ({
          lessonId: l.id,
          groupName: l.group!.name,
          teacherName: l.teacher.displayName,
          startsAt: l.startsAt,
          endsAt: l.endsAt,
          freeSeats: l.group!.capacity - l._count.attendees,
        }))
        .filter((l) => l.freeSeats > 0);
    },
    client,
  );
}

/** Usa una recuperación sumando al alumno a una clase de grupo con cupo. */
export async function useMakeup(
  member: SchedulingMember,
  input: { makeupId: string; lessonId: string },
  { client, now = new Date() }: Options = {},
): Promise<void> {
  await run(
    member,
    async (tx) => {
      // Bloquea la recuperación (no se usa dos veces) y la clase (cupo).
      await tx.$queryRaw`SELECT id FROM makeups WHERE id = ${input.makeupId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM lessons WHERE id = ${input.lessonId}::uuid FOR UPDATE`;
      const makeup = await findMakeup(tx, member, input.makeupId, now);
      const lesson = await tx.lesson.findUnique({
        where: { id: input.lessonId },
        include: { group: { select: { capacity: true } }, attendees: true },
      });
      if (
        !lesson ||
        !lesson.group ||
        lesson.status !== "scheduled" ||
        lesson.startsAt <= now ||
        lesson.subjectId !== makeup.originLesson.subjectId ||
        localDateKey(lesson.startsAt) > isoDate(makeup.expiresOn)
      ) {
        throw new SchedulingError("slot_unavailable");
      }
      if (lesson.attendees.some((a) => a.studentId === makeup.studentId)) {
        throw new SchedulingError("already_enrolled");
      }
      if (lesson.attendees.length >= lesson.group.capacity)
        throw new SchedulingError("lesson_full");

      await tx.lessonAttendee.create({
        data: {
          organizationId: member.organizationId,
          lessonId: lesson.id,
          studentId: makeup.studentId,
        },
      });
      await tx.makeup.update({ where: { id: makeup.id }, data: { usedLessonId: lesson.id } });
      await tx.lessonEvent.create({
        data: {
          organizationId: member.organizationId,
          lessonId: lesson.id,
          type: "makeup_joined",
          actorId: member.actor.userId,
          data: { makeupId: makeup.id, studentId: makeup.studentId },
        },
      });
      await emitEvent(tx, member.organizationId, "makeup.used", {
        makeupId: makeup.id,
        lessonId: lesson.id,
        studentId: makeup.studentId,
      });
    },
    client,
  );
}

// ── Próximas clases (familia) ───────────────────────────────────────

export type UpcomingLesson = {
  id: string;
  title: string;
  teacherName: string;
  studentName: string;
  startsAt: Date;
  endsAt: Date;
  status: string;
  attendance: string;
  meeting: MeetingInfo;
};

/** Clases de los próximos días de los alumnos que esta persona puede ver. */
export async function upcomingForFamily(
  member: SchedulingMember,
  { days = 14, client, now = new Date() }: Options & { days?: number } = {},
): Promise<UpcomingLesson[]> {
  const studentIds = [
    ...(member.actor.guardianStudentIds ?? []),
    ...(member.actor.studentId ? [member.actor.studentId] : []),
  ];
  if (studentIds.length === 0) return [];
  return run(
    member,
    async (tx) => {
      const rows = await tx.lessonAttendee.findMany({
        where: {
          studentId: { in: studentIds },
          lesson: { startsAt: { gte: now, lt: new Date(now.getTime() + days * 24 * HOUR) } },
        },
        include: {
          student: { select: { user: { select: { name: true } } } },
          lesson: {
            include: {
              teacher: { select: { displayName: true } },
              subject: { select: { name: true } },
              group: { select: { name: true } },
            },
          },
        },
      });
      return rows
        .map((r) => ({
          id: r.lesson.id,
          title: r.lesson.group?.name ?? r.lesson.subject.name,
          teacherName: r.lesson.teacher.displayName,
          studentName: r.student.user.name,
          startsAt: r.lesson.startsAt,
          endsAt: r.lesson.endsAt,
          status: r.lesson.status,
          attendance: r.attendance,
          meeting: meetingInfo(r.lesson, now),
        }))
        .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    },
    client,
  );
}
