import { z } from "zod";

import type { Tx } from "@/lib/db";
import { emitEvent } from "@/lib/outbox";
import { can } from "@/modules/identity/domain/permissions";

import {
  familyStudentIds,
  TrackingError,
  type TrackingMember,
  type TrackingOptions,
  runAs,
} from "./common";

const optionalText = z
  .string()
  .trim()
  .max(2000)
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .default(null);

export const lessonNoteSchema = z.object({
  lessonId: z.uuid(),
  topic: z.string().trim().min(2).max(120),
  summary: z.string().trim().min(1).max(2000),
  publicNotes: optionalText,
  privateNotes: optionalText,
  /** false = solo el personal la ve. */
  visibleToFamily: z.boolean(),
});

export type LessonNoteInput = z.input<typeof lessonNoteSchema>;

export type LessonNoteView = {
  topic: string;
  summary: string;
  publicNotes: string | null;
  /** Solo para el personal; null para la familia. */
  privateNotes: string | null;
  visibleToFamily: boolean;
  authorName: string;
  updatedAt: Date;
};

type LessonForNote = {
  id: string;
  teacherId: string;
  status: string;
  startsAt: Date;
  attendees: { studentId: string }[];
};

async function loadLesson(tx: Tx, lessonId: string): Promise<LessonForNote | null> {
  return tx.lesson.findUnique({
    where: { id: lessonId },
    select: {
      id: true,
      teacherId: true,
      status: true,
      startsAt: true,
      attendees: { select: { studentId: true } },
    },
  });
}

/** El personal de esa clase: dueña y admin, o el profe que la dicta. */
function isStaffOf(member: TrackingMember, lesson: LessonForNote): boolean {
  const { actor } = member;
  return (
    actor.roles.includes("owner") ||
    actor.roles.includes("admin") ||
    (actor.teacherId !== undefined && actor.teacherId === lesson.teacherId)
  );
}

/** Escribe la nota: la dueña o el profe de la clase (SPEC: admin solo mira). */
function canWrite(member: TrackingMember, lesson: LessonForNote): boolean {
  const { actor } = member;
  return (
    can(actor, "tracking.edit") ||
    (actor.teacherId !== undefined && actor.teacherId === lesson.teacherId)
  );
}

/**
 * Guarda (crea o edita) la nota de una clase ya empezada y no cancelada.
 * Una nota por clase: la base lo garantiza con un índice único.
 */
export async function saveLessonNote(
  member: TrackingMember,
  input: LessonNoteInput,
  { client, now = new Date() }: TrackingOptions = {},
): Promise<void> {
  const parsed = lessonNoteSchema.safeParse(input);
  if (!parsed.success) throw new TrackingError("invalid_note");
  const data = parsed.data;

  await runAs(
    member,
    async (tx) => {
      const lesson = await loadLesson(tx, data.lessonId);
      if (!lesson) throw new TrackingError("not_found");
      if (!canWrite(member, lesson)) {
        throw new TrackingError(isStaffOf(member, lesson) ? "forbidden" : "not_found");
      }
      if (lesson.status.startsWith("cancelled")) throw new TrackingError("lesson_cancelled");
      if (lesson.startsAt > now) throw new TrackingError("lesson_not_started");

      const fields = {
        topic: data.topic,
        summary: data.summary,
        publicNotes: data.publicNotes,
        privateNotes: data.privateNotes,
        visibility: data.visibleToFamily
          ? ("guardians_and_students" as const)
          : ("staff_only" as const),
        authorId: member.actor.userId,
        updatedAt: now,
      };
      await tx.lessonNote.upsert({
        where: { lessonId: lesson.id },
        create: { organizationId: member.organizationId, lessonId: lesson.id, ...fields },
        update: fields,
      });
      await emitEvent(tx, member.organizationId, "lesson.note_saved", {
        lesson_id: lesson.id,
        topic: data.topic,
        visible_to_family: data.visibleToFamily,
      });
    },
    client,
  );
}

/**
 * La nota de una clase según quién mira:
 * - personal de la clase: completa, y `canEdit` si la puede escribir;
 * - familia de un alumno de la clase: solo si es visible, sin observaciones privadas;
 * - cualquier otro: not_found.
 */
export async function lessonNoteFor(
  member: TrackingMember,
  lessonId: string,
  { client }: TrackingOptions = {},
): Promise<{ note: LessonNoteView | null; canEdit: boolean }> {
  return runAs(
    member,
    async (tx) => {
      const lesson = await loadLesson(tx, lessonId);
      if (!lesson) throw new TrackingError("not_found");
      const staff = isStaffOf(member, lesson);
      const family = familyStudentIds(member.actor);
      const isFamily = lesson.attendees.some((a) => family.includes(a.studentId));
      if (!staff && !isFamily) throw new TrackingError("not_found");

      const row = await tx.lessonNote.findUnique({
        where: { lessonId },
        include: { author: { select: { name: true } } },
      });
      const canEdit = canWrite(member, lesson) && !lesson.status.startsWith("cancelled");
      if (!row) return { note: null, canEdit };
      const visibleToFamily = row.visibility === "guardians_and_students";
      if (!staff && !visibleToFamily) return { note: null, canEdit: false };
      return {
        note: {
          topic: row.topic,
          summary: row.summary,
          publicNotes: row.publicNotes,
          privateNotes: staff ? row.privateNotes : null,
          visibleToFamily,
          authorName: row.author.name,
          updatedAt: row.updatedAt,
        },
        canEdit,
      };
    },
    client,
  );
}

export type FamilyNote = {
  lessonId: string;
  startsAt: Date;
  title: string;
  teacherName: string;
  studentName: string;
  topic: string;
  summary: string;
  publicNotes: string | null;
};

/** Notas visibles de las clases recientes de los alumnos de la familia (más nuevas primero). */
export async function recentNotesForFamily(
  member: TrackingMember,
  { client, now = new Date(), days = 30 }: TrackingOptions & { days?: number } = {},
): Promise<FamilyNote[]> {
  const studentIds = familyStudentIds(member.actor);
  if (studentIds.length === 0) return [];
  return runAs(
    member,
    async (tx) => {
      const rows = await tx.lessonAttendee.findMany({
        where: {
          studentId: { in: studentIds },
          lesson: {
            startsAt: { gte: new Date(now.getTime() - days * 86_400_000), lte: now },
            notes: { some: { visibility: "guardians_and_students" } },
          },
        },
        include: {
          student: { select: { user: { select: { name: true } } } },
          lesson: {
            include: {
              teacher: { select: { displayName: true } },
              subject: { select: { name: true } },
              group: { select: { name: true } },
              notes: { where: { visibility: "guardians_and_students" } },
            },
          },
        },
      });
      return rows
        .flatMap((r) => {
          const note = r.lesson.notes[0];
          if (!note) return [];
          return [
            {
              lessonId: r.lesson.id,
              startsAt: r.lesson.startsAt,
              title: r.lesson.group?.name ?? r.lesson.subject.name,
              teacherName: r.lesson.teacher.displayName,
              studentName: r.student.user.name,
              topic: note.topic,
              summary: note.summary,
              publicNotes: note.publicNotes,
            },
          ];
        })
        .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime());
    },
    client,
  );
}
