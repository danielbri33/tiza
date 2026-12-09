import { z } from "zod";

import type { Tx } from "@/lib/db";
import { localDateKey } from "@/lib/format";
import { can } from "@/modules/identity/domain/permissions";

import { type StudentProgress, studentProgress } from "../domain/progress";
import {
  familyStudentIds,
  isOwnerOrAdmin,
  runAs,
  TrackingError,
  type TrackingMember,
  type TrackingOptions,
} from "./common";

/** Los `count` meses que terminan en `month` ("YYYY-MM"), del más antiguo al más nuevo. */
export function monthsEndingAt(month: string, count: number): string[] {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (count - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
}

export type ProgressReport = {
  student: { id: string; name: string };
  /** Del mes más antiguo al actual. */
  months: StudentProgress[];
};

/** Rango amplio (un día de margen a cada lado) que cubre esos meses en hora de Chile. */
export function monthRange(keys: string[]): { from: Date; to: Date } {
  const from = new Date(`${keys[0]}-01T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 1);
  const [ly, lm] = keys[keys.length - 1]!.split("-").map(Number) as [number, number];
  return { from, to: new Date(Date.UTC(ly, lm, 2)) };
}

/**
 * Calcula el progreso de un alumno en esos meses ("YYYY-MM", en orden) dentro
 * de una transacción ya abierta. El filtro exacto por mes lo hace el dominio.
 * - Las clases que canceló el profe no cuentan para la asistencia.
 * - `familyOnly`: solo temas de notas visibles para la familia.
 */
export async function loadProgressMonths(
  tx: Tx,
  studentId: string,
  keys: string[],
  familyOnly: boolean,
): Promise<StudentProgress[]> {
  const { from, to } = monthRange(keys);
  const lessonInRange = { startsAt: { gte: from, lt: to } };
  const [attendance, submissions, notes] = await Promise.all([
    tx.lessonAttendee.findMany({
      where: {
        studentId,
        lesson: { ...lessonInRange, status: { not: "cancelled_by_teacher" } },
      },
      select: { attendance: true, lesson: { select: { startsAt: true } } },
    }),
    tx.submission.findMany({
      where: { studentId, assignment: { dueOn: { gte: from, lt: to } } },
      select: { status: true, scoreTenths: true, assignment: { select: { dueOn: true } } },
    }),
    tx.lessonNote.findMany({
      where: {
        lesson: { ...lessonInRange, attendees: { some: { studentId } } },
        ...(familyOnly ? { visibility: "guardians_and_students" as const } : {}),
      },
      select: { topic: true, lesson: { select: { startsAt: true } } },
    }),
  ]);

  const att = attendance.map((a) => ({
    date: localDateKey(a.lesson.startsAt),
    attendance: a.attendance,
  }));
  const subs = submissions.map((s) => ({
    dueOn: s.assignment.dueOn.toISOString().slice(0, 10),
    status: s.status,
    scoreTenths: s.scoreTenths,
  }));
  const topics = notes.map((n) => ({ date: localDateKey(n.lesson.startsAt), topic: n.topic }));
  return keys.map((month) => studentProgress(att, subs, topics, month));
}

/**
 * Progreso de un alumno en los últimos `months` meses (SPEC §7): asistencia,
 * promedio, tareas entregadas y temas, mes a mes.
 * - Lo ven quienes pueden ver su seguimiento (`tracking.view`).
 * - La familia solo ve los temas de notas visibles para ella.
 */
export async function studentProgressReport(
  member: TrackingMember,
  studentId: string,
  options: TrackingOptions & { months?: number } = {},
): Promise<ProgressReport> {
  const { actor } = member;
  if (!z.uuid().safeParse(studentId).success || !can(actor, "tracking.view", { studentId })) {
    throw new TrackingError("not_found");
  }
  const keys = monthsEndingAt(
    localDateKey(options.now ?? new Date()).slice(0, 7),
    options.months ?? 6,
  );
  const staff = isOwnerOrAdmin(actor) || (actor.teacherStudentIds ?? []).includes(studentId);
  const familyOnly = !staff && familyStudentIds(actor).includes(studentId);

  return runAs(
    member,
    async (tx) => {
      const student = await tx.student.findUnique({
        where: { id: studentId },
        select: { id: true, user: { select: { name: true } } },
      });
      if (!student) throw new TrackingError("not_found");
      return {
        student: { id: student.id, name: student.user.name },
        months: await loadProgressMonths(tx, studentId, keys, familyOnly),
      };
    },
    options.client,
  );
}

/** Alumnos cuyo progreso puede abrir el profe (los que le hacen clases). */
export async function teacherProgressStudents(
  member: TrackingMember,
  options: TrackingOptions = {},
): Promise<{ id: string; name: string }[]> {
  const ids = [...(member.actor.teacherStudentIds ?? [])];
  if (ids.length === 0) return [];
  return runAs(
    member,
    async (tx) =>
      (
        await tx.student.findMany({
          where: { id: { in: ids } },
          select: { id: true, user: { select: { name: true } } },
          orderBy: { user: { name: "asc" } },
        })
      ).map((s) => ({ id: s.id, name: s.user.name })),
    options.client,
  );
}
