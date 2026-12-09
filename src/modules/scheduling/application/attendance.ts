import type { PrismaClient } from "@/generated/prisma/client";
import { auditLog } from "@/lib/audit";
import { type Tx, withOrg } from "@/lib/db";
import { localDateKey } from "@/lib/format";
import { emitEvent } from "@/lib/outbox";
import { type Actor, can, type Role } from "@/modules/identity/domain/permissions";
import { notify } from "@/modules/notifications/application/notifications";

import { type Attendance, shouldAlertAbsences } from "../domain/absences";
import { type AttendanceDecision, canMarkAttendance } from "../domain/attendance-window";
import { localToUtc } from "../domain/availability";
import { SchedulingError, type SchedulingMember } from "./common";
import { loadSettings } from "./settings";

type Options = { client?: PrismaClient; now?: Date };
const HOUR = 3_600_000;

function run<T>(member: SchedulingMember, fn: (tx: Tx) => Promise<T>, client?: PrismaClient) {
  return withOrg(member.organizationId, fn, { client, userId: member.actor.userId });
}

/**
 * El rol con que actúa la persona sobre esta clase (el de mayor permiso):
 * dueño > admin > su profe. Si no es ninguno, el primero que tenga (la
 * regla pura devolverá "role").
 */
export function actingRole(actor: Actor, teacherId: string): Role {
  if (actor.roles.includes("owner")) return "owner";
  if (actor.roles.includes("admin")) return "admin";
  if (actor.roles.includes("teacher") && can(actor, "attendance.mark", { teacherId })) {
    return "teacher";
  }
  return actor.roles[0] ?? "student";
}

/**
 * Para pantallas que solo muestran la asistencia: mientras canMarkAttendance
 * [TÚ] no esté implementada, la clase se ve igual (sin el formulario).
 * Marcar sí usa `attendanceDecision` directo y falla con el error real.
 */
export function attendanceDecisionForView(
  ...args: Parameters<typeof attendanceDecision>
): AttendanceDecision {
  try {
    return attendanceDecision(...args);
  } catch (error) {
    if (error instanceof Error && error.message.includes("pendiente de implementar")) {
      return { allowed: false, reason: "locked" };
    }
    throw error;
  }
}

/** Qué puede hacer esta persona con la asistencia de la clase ahora. */
export function attendanceDecision(
  actor: Actor,
  lesson: { teacherId: string; startsAt: Date; endsAt: Date; status: string },
  now: Date,
  settings: { attendanceEditWindowHours: number },
): AttendanceDecision {
  if (lesson.status !== "scheduled" && lesson.status !== "completed") {
    return { allowed: false, reason: "locked" };
  }
  return canMarkAttendance(lesson, now, actingRole(actor, lesson.teacherId), settings);
}

// ── Lectura ─────────────────────────────────────────────────────────

export type AttendanceLesson = {
  id: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  modality: "in_person" | "online";
  decision: AttendanceDecision;
  attendees: { studentId: string; name: string; attendance: Attendance }[];
};

const lessonInclude = {
  subject: { select: { name: true } },
  group: { select: { name: true } },
  attendees: { include: { student: { select: { user: { select: { name: true } } } } } },
} as const;

/**
 * Clases del profe para "Mis clases de hoy": las de hoy (hora de Chile) y las
 * anteriores que todavía tiene plazo para marcar y tienen alumnos sin marcar.
 */
export async function teacherDay(
  member: SchedulingMember,
  { client, now = new Date() }: Options = {},
): Promise<{ today: AttendanceLesson[]; pending: AttendanceLesson[] }> {
  const teacherId = member.actor.teacherId;
  if (!teacherId) throw new SchedulingError("forbidden");
  return run(
    member,
    async (tx) => {
      const settings = await loadSettings(tx, member.organizationId);
      const today = localDateKey(now);
      const tomorrow = new Date(`${today}T12:00:00Z`);
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      const dayStart = localToUtc(today, "00:00");
      const dayEnd = localToUtc(tomorrow.toISOString().slice(0, 10), "00:00");

      const lessons = await tx.lesson.findMany({
        where: {
          teacherId,
          status: { in: ["scheduled", "completed"] },
          OR: [
            { startsAt: { gte: dayStart, lt: dayEnd } },
            {
              startsAt: { lt: dayStart },
              endsAt: { gt: new Date(now.getTime() - settings.attendanceEditWindowHours * HOUR) },
              attendees: { some: { attendance: "pending" } },
            },
          ],
        },
        include: lessonInclude,
        orderBy: { startsAt: "asc" },
      });
      const toView = (l: (typeof lessons)[number]): AttendanceLesson => ({
        id: l.id,
        title: l.group?.name ?? l.subject.name,
        startsAt: l.startsAt,
        endsAt: l.endsAt,
        modality: l.modality,
        decision: attendanceDecisionForView(member.actor, l, now, settings),
        attendees: l.attendees
          .map((a) => ({
            studentId: a.studentId,
            name: a.student.user.name,
            attendance: a.attendance,
          }))
          .sort((a, b) => a.name.localeCompare(b.name, "es")),
      });
      return {
        today: lessons.filter((l) => l.startsAt >= dayStart).map(toView),
        pending: lessons.filter((l) => l.startsAt < dayStart).map(toView),
      };
    },
    client,
  );
}

export type UnmarkedLesson = {
  id: string;
  title: string;
  teacherName: string;
  startsAt: Date;
  pendingCount: number;
};

/**
 * Para la academia: clases cuyo plazo de marcar ya venció y siguen con alumnos
 * sin marcar (la alerta "no se marcó en 48 h"). Las corrige el admin con motivo.
 */
export async function unmarkedLessons(
  member: SchedulingMember,
  { client, now = new Date(), days = 30 }: Options & { days?: number } = {},
): Promise<UnmarkedLesson[]> {
  if (!can(member.actor, "attendance.correct")) throw new SchedulingError("forbidden");
  return run(
    member,
    async (tx) => {
      const settings = await loadSettings(tx, member.organizationId);
      const closedBefore = new Date(now.getTime() - settings.attendanceEditWindowHours * HOUR);
      const lessons = await tx.lesson.findMany({
        where: {
          status: { in: ["scheduled", "completed"] },
          endsAt: { lte: closedBefore, gt: new Date(now.getTime() - days * 24 * HOUR) },
          attendees: { some: { attendance: "pending" } },
        },
        include: {
          subject: { select: { name: true } },
          group: { select: { name: true } },
          teacher: { select: { displayName: true } },
          _count: { select: { attendees: { where: { attendance: "pending" } } } },
        },
        orderBy: { startsAt: "desc" },
      });
      return lessons.map((l) => ({
        id: l.id,
        title: l.group?.name ?? l.subject.name,
        teacherName: l.teacher.displayName,
        startsAt: l.startsAt,
        pendingCount: l._count.attendees,
      }));
    },
    client,
  );
}

// ── Escritura ───────────────────────────────────────────────────────

export type MarkInput = {
  lessonId: string;
  marks: { studentId: string; attendance: Exclude<Attendance, "pending"> }[];
  /** Obligatorio cuando es una corrección (plazo vencido). */
  reason?: string;
};

/**
 * Marca (o corrige) la asistencia de una clase.
 * - Usa canMarkAttendance [TÚ] para decidir si se puede y en qué modo.
 * - En modo "correct" exige motivo y deja registro en la auditoría.
 * - Si ya no queda nadie sin marcar, la clase pasa a "dictada".
 * - Avisa (outbox) cada falta y cuando un alumno llega a N faltas seguidas.
 */
export async function markAttendance(
  member: SchedulingMember,
  input: MarkInput,
  { client, now = new Date() }: Options = {},
): Promise<{ mode: "mark" | "correct"; changed: number }> {
  return run(
    member,
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM lessons WHERE id = ${input.lessonId}::uuid FOR UPDATE`;
      const lesson = await tx.lesson.findUnique({
        where: { id: input.lessonId },
        include: { attendees: true },
      });
      if (!lesson) throw new SchedulingError("not_found");
      if (!can(member.actor, "attendance.mark", { teacherId: lesson.teacherId })) {
        throw new SchedulingError("forbidden");
      }
      const settings = await loadSettings(tx, member.organizationId);
      const decision = attendanceDecision(member.actor, lesson, now, settings);
      if (!decision.allowed) {
        if (decision.reason === "not_started") throw new SchedulingError("attendance_not_started");
        if (decision.reason === "locked") throw new SchedulingError("attendance_locked");
        throw new SchedulingError("forbidden");
      }
      const reason = input.reason?.trim();
      if (decision.mode === "correct" && !reason) throw new SchedulingError("reason_required");

      const current = new Map(lesson.attendees.map((a) => [a.studentId, a.attendance]));
      const changes: { studentId: string; from: Attendance; to: Attendance }[] = [];
      for (const mark of input.marks) {
        const from = current.get(mark.studentId);
        if (from === undefined) throw new SchedulingError("not_attendee");
        if (from === mark.attendance) continue;
        changes.push({ studentId: mark.studentId, from, to: mark.attendance });
        current.set(mark.studentId, mark.attendance);
      }
      if (changes.length === 0) return { mode: decision.mode, changed: 0 };

      for (const change of changes) {
        await tx.lessonAttendee.update({
          where: { lessonId_studentId: { lessonId: lesson.id, studentId: change.studentId } },
          data: { attendance: change.to, markedById: member.actor.userId, markedAt: now },
        });
      }
      const allMarked = [...current.values()].every((a) => a !== "pending");
      if (allMarked && lesson.status === "scheduled") {
        await tx.lesson.update({ where: { id: lesson.id }, data: { status: "completed" } });
      }

      const orgId = member.organizationId;
      await tx.lessonEvent.create({
        data: {
          organizationId: orgId,
          lessonId: lesson.id,
          type: decision.mode === "correct" ? "attendance_corrected" : "attendance_marked",
          actorId: member.actor.userId,
          data: { changes, ...(reason ? { reason } : {}) },
        },
      });
      if (decision.mode === "correct") {
        await auditLog(tx, {
          organizationId: orgId,
          actorId: member.actor.userId,
          action: "attendance.correct",
          entity: "lesson",
          entityId: lesson.id,
          before: changes.map((c) => ({ studentId: c.studentId, attendance: c.from })),
          after: changes.map((c) => ({ studentId: c.studentId, attendance: c.to })),
          reason,
        });
      }
      await emitEvent(tx, orgId, "attendance.marked", {
        lessonId: lesson.id,
        mode: decision.mode,
        changes,
      });

      // Faltas: cada una se avisa; y una racha que llega al umbral, también.
      for (const change of changes.filter((c) => c.to === "absent_no_notice")) {
        await emitEvent(tx, orgId, "attendance.absent", {
          lessonId: lesson.id,
          studentId: change.studentId,
        });
        const history = await tx.lessonAttendee.findMany({
          where: {
            studentId: change.studentId,
            lesson: {
              startsAt: { lte: lesson.startsAt },
              status: { in: ["scheduled", "completed"] },
            },
          },
          select: { attendance: true, lessonId: true },
          orderBy: { lesson: { startsAt: "desc" } },
          take: settings.consecutiveAbsencesAlert + 5,
        });
        if (
          shouldAlertAbsences(
            history.map((h) => h.attendance),
            settings.consecutiveAbsencesAlert,
          )
        ) {
          await emitEvent(tx, orgId, "attendance.absence_streak", {
            studentId: change.studentId,
            lessonId: lesson.id,
            streak: settings.consecutiveAbsencesAlert,
          });
          await notifyAbsenceStreak(tx, orgId, {
            studentId: change.studentId,
            lessonId: lesson.id,
            streak: settings.consecutiveAbsencesAlert,
          });
        }
      }
      return { mode: decision.mode, changed: changes.length };
    },
    client,
  );
}

/**
 * Campanita al apoderado (o al alumno, si no tiene) cuando el alumno llega a
 * N faltas seguidas sin aviso. Una vez por clase que completa la racha.
 */
async function notifyAbsenceStreak(
  tx: Tx,
  organizationId: string,
  { studentId, lessonId, streak }: { studentId: string; lessonId: string; streak: number },
) {
  const student = await tx.student.findUnique({
    where: { id: studentId },
    select: {
      userId: true,
      user: { select: { name: true } },
      guardians: { select: { guardian: { select: { userId: true } } } },
    },
  });
  if (!student) return;
  const guardianIds = student.guardians.map((g) => g.guardian.userId);
  await notify(tx, organizationId, {
    userIds: guardianIds.length > 0 ? guardianIds : [student.userId],
    kind: "absences_in_row",
    title: `${streak} faltas seguidas`,
    body: `${student.user.name} faltó sin aviso a sus últimas ${streak} clases.`,
    link: "/familia/clases",
    dedupeKey: `absences-in-row:${studentId}:${lessonId}`,
  });
}
