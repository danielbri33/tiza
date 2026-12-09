import { z } from "zod";

import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import { localDateKey } from "@/lib/format";
import { emitEvent } from "@/lib/outbox";
import { defaultStorage, type FileStorage } from "@/modules/files/infrastructure/storage";
import type { Actor } from "@/modules/identity/domain/permissions";

import { effectiveStatus, isLate, parseGrade, type SubmissionStatus } from "../domain/grades";
import {
  assertFileFree,
  familyStudentIds,
  isOwnerOrAdmin,
  runAs,
  TrackingError,
  type TrackingMember,
  type TrackingOptions,
} from "./common";

export type AssignmentsOptions = TrackingOptions & { storage?: FileStorage };

/** Inscripciones que reciben las tareas del grupo (igual que los materiales). */
const ACTIVE_ENROLLMENT = { status: { in: ["active", "paused"] as ("active" | "paused")[] } };

/** "YYYY-MM-DD" de una columna `date` (se guarda a medianoche UTC). */
const dateKey = (d: Date) => d.toISOString().slice(0, 10);
const dateValue = (key: string) => new Date(`${key}T00:00:00Z`);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .default(null);

export const assignmentSchema = z.object({
  target: z.enum(["group", "student"]),
  targetId: z.uuid(),
  title: z.string().trim().min(2).max(120),
  instructions: optionalText(4000),
  dueOn: z.iso.date(),
  attachmentFileId: z
    .union([z.uuid(), z.literal("")])
    .nullable()
    .default(null)
    .transform((v) => v || null),
});

export type AssignmentInput = z.input<typeof assignmentSchema>;

// ── Permisos ────────────────────────────────────────────────────────

type AssignmentAccess = {
  teacherId: string;
  groupTeacherId: string | null;
  /** Alumnos que la recibieron (tienen fila de entrega). */
  studentIds: string[];
};

/** Personal de la tarea: dueña, admin y su profe (o el del grupo). */
function isStaffOf(actor: Actor, a: AssignmentAccess): boolean {
  if (isOwnerOrAdmin(actor)) return true;
  return (
    actor.teacherId !== undefined &&
    (a.teacherId === actor.teacherId || a.groupTeacherId === actor.teacherId)
  );
}

function canView(actor: Actor, a: AssignmentAccess): boolean {
  if (isStaffOf(actor, a)) return true;
  const mine = familyStudentIds(actor);
  return a.studentIds.some((id) => mine.includes(id));
}

/** Califica la dueña o el profe de la tarea (SPEC: admin solo mira). */
function canGrade(actor: Actor, a: AssignmentAccess): boolean {
  return (
    actor.roles.includes("owner") ||
    (actor.teacherId !== undefined && a.teacherId === actor.teacherId)
  );
}

const accessSelect = {
  teacherId: true,
  group: { select: { teacherId: true } },
  submissions: { select: { studentId: true } },
} as const;

function accessOf(row: {
  teacherId: string;
  group: { teacherId: string } | null;
  submissions: { studentId: string }[];
}): AssignmentAccess {
  return {
    teacherId: row.teacherId,
    groupTeacherId: row.group?.teacherId ?? null,
    studentIds: row.submissions.map((s) => s.studentId),
  };
}

// ── Crear ───────────────────────────────────────────────────────────

/**
 * Crea una tarea para un grupo o un alumno, con una entrega pendiente por cada
 * alumno que la recibe (los inscritos activos o en pausa del grupo, hoy).
 * - Profe: para sus grupos y sus alumnos; la tarea queda a su nombre.
 * - Dueña: para cualquier grupo (queda a nombre del profe del grupo), o para un
 *   alumno si también es profe.
 * - La fecha de entrega es desde hoy (hora de Chile).
 */
export async function createAssignment(
  member: TrackingMember,
  input: AssignmentInput,
  options: TrackingOptions = {},
): Promise<{ id: string }> {
  const parsed = assignmentSchema.safeParse(input);
  const now = options.now ?? new Date();
  if (!parsed.success || parsed.data.dueOn < localDateKey(now)) {
    throw new TrackingError("invalid_assignment");
  }
  const data = parsed.data;
  const { actor } = member;
  const isOwner = actor.roles.includes("owner");

  return runAs(
    member,
    async (tx) => {
      let teacherId: string;
      let studentIds: string[];
      if (data.target === "group") {
        const group = await tx.group.findUnique({
          where: { id: data.targetId },
          select: {
            teacherId: true,
            enrollments: { where: ACTIVE_ENROLLMENT, select: { studentId: true } },
          },
        });
        const mine = actor.teacherId !== undefined && group?.teacherId === actor.teacherId;
        if (!group || !(isOwnerOrAdmin(actor) || mine)) throw new TrackingError("not_found");
        if (!isOwner && !mine) throw new TrackingError("forbidden");
        teacherId = group.teacherId;
        studentIds = [...new Set(group.enrollments.map((e) => e.studentId))];
      } else {
        const student = await tx.student.findUnique({
          where: { id: data.targetId },
          select: { id: true },
        });
        const teaches = (actor.teacherStudentIds ?? []).includes(data.targetId);
        if (!student || !(isOwnerOrAdmin(actor) || teaches)) throw new TrackingError("not_found");
        if (actor.teacherId === undefined || !(teaches || isOwner)) {
          throw new TrackingError("forbidden");
        }
        teacherId = actor.teacherId;
        studentIds = [student.id];
      }

      if (data.attachmentFileId) await assertFileFree(tx, actor, data.attachmentFileId);

      const assignment = await tx.assignment.create({
        data: {
          organizationId: member.organizationId,
          groupId: data.target === "group" ? data.targetId : null,
          studentId: data.target === "student" ? data.targetId : null,
          teacherId,
          title: data.title,
          instructions: data.instructions,
          dueOn: dateValue(data.dueOn),
          attachmentFileId: data.attachmentFileId,
        },
        select: { id: true },
      });
      await tx.submission.createMany({
        data: studentIds.map((studentId) => ({
          organizationId: member.organizationId,
          assignmentId: assignment.id,
          studentId,
        })),
      });
      await emitEvent(tx, member.organizationId, "assignment.created", {
        assignmentId: assignment.id,
        target: data.target,
        targetId: data.targetId,
        dueOn: data.dueOn,
        students: studentIds.length,
      });
      return assignment;
    },
    options.client,
  );
}

// ── Entregar ────────────────────────────────────────────────────────

export const submitSchema = z.object({ assignmentId: z.uuid(), fileId: z.uuid() });

/**
 * El alumno entrega su archivo (SPEC: entrega el alumno; el apoderado mira).
 * Se puede entregar atrasado y reemplazar la entrega mientras no esté
 * calificada; el archivo anterior se borra.
 */
export async function submitAssignment(
  member: TrackingMember,
  input: { assignmentId: string; fileId: string },
  options: AssignmentsOptions = {},
): Promise<void> {
  const parsed = submitSchema.safeParse(input);
  if (!parsed.success) {
    throw new TrackingError(
      z.uuid().safeParse(input.fileId).success ? "not_found" : "file_required",
    );
  }
  const { assignmentId, fileId } = parsed.data;
  const { actor } = member;
  const studentId = actor.studentId;
  const now = options.now ?? new Date();

  const replacedKey = await runAs(
    member,
    async (tx) => {
      const submission = studentId
        ? await tx.submission.findUnique({
            where: { assignmentId_studentId: { assignmentId, studentId } },
            select: { status: true, file: { select: { id: true, storageKey: true } } },
          })
        : null;
      if (!studentId || !submission) {
        // El apoderado (u otro) que sí la ve recibe "prohibido"; el resto, "no encontrado".
        const assignment = await tx.assignment.findUnique({
          where: { id: assignmentId },
          select: accessSelect,
        });
        if (assignment && canView(actor, accessOf(assignment))) {
          throw new TrackingError("forbidden");
        }
        throw new TrackingError("not_found");
      }
      if (submission.status === "graded") throw new TrackingError("already_graded");
      await assertFileFree(tx, actor, fileId);

      await tx.submission.update({
        where: { assignmentId_studentId: { assignmentId, studentId } },
        data: { status: "submitted", fileId, submittedAt: now },
      });
      if (submission.file) await tx.file.delete({ where: { id: submission.file.id } });
      await emitEvent(tx, member.organizationId, "submission.submitted", {
        assignmentId,
        studentId,
        fileId,
      });
      return submission.file?.storageKey ?? null;
    },
    options.client,
  );

  if (replacedKey) await (options.storage ?? defaultStorage()).remove(replacedKey);
}

// ── Calificar ───────────────────────────────────────────────────────

export const gradeSchema = z.object({
  assignmentId: z.uuid(),
  studentId: z.uuid(),
  grade: z.string().max(10),
  feedback: optionalText(2000),
});

export type GradeInput = z.input<typeof gradeSchema>;

/**
 * Califica una entrega de 1,0 a 7,0 con comentario. La dueña o el profe de la
 * tarea. Se puede calificar aunque no haya entrega (ej. un 1,0 por no entregar)
 * y corregir una nota ya puesta.
 */
export async function gradeSubmission(
  member: TrackingMember,
  input: GradeInput,
  options: TrackingOptions = {},
): Promise<void> {
  const parsed = gradeSchema.safeParse(input);
  const scoreTenths = parsed.success ? parseGrade(parsed.data.grade) : null;
  if (!parsed.success || scoreTenths === null) throw new TrackingError("invalid_grade");
  const { assignmentId, studentId, feedback } = parsed.data;
  const { actor } = member;
  const now = options.now ?? new Date();

  await runAs(
    member,
    async (tx) => {
      const assignment = await tx.assignment.findUnique({
        where: { id: assignmentId },
        select: accessSelect,
      });
      if (!assignment) throw new TrackingError("not_found");
      const access = accessOf(assignment);
      if (!isStaffOf(actor, access)) throw new TrackingError("not_found");
      if (!canGrade(actor, access)) throw new TrackingError("forbidden");
      if (!access.studentIds.includes(studentId)) throw new TrackingError("not_found");

      await tx.submission.update({
        where: { assignmentId_studentId: { assignmentId, studentId } },
        data: { status: "graded", scoreTenths, feedback, gradedById: actor.userId, gradedAt: now },
      });
      await emitEvent(tx, member.organizationId, "submission.graded", {
        assignmentId,
        studentId,
        scoreTenths,
      });
    },
    options.client,
  );
}

// ── Archivos ────────────────────────────────────────────────────────

/**
 * ¿Puede descargar este archivo por ser adjunto de una tarea que ve, o una
 * entrega que ve (el alumno, su familia y el personal de la tarea)?
 */
export async function canReadAssignmentFile(
  tx: Tx,
  actor: Actor,
  fileId: string,
): Promise<boolean> {
  const attached = await tx.assignment.findFirst({
    where: { attachmentFileId: fileId },
    select: accessSelect,
  });
  if (attached && canView(actor, accessOf(attached))) return true;

  const submission = await tx.submission.findFirst({
    where: { fileId },
    select: { studentId: true, assignment: { select: accessSelect } },
  });
  if (!submission) return false;
  return (
    isStaffOf(actor, accessOf(submission.assignment)) ||
    familyStudentIds(actor).includes(submission.studentId)
  );
}

// ── Consultas ───────────────────────────────────────────────────────

export type AssignmentSummary = {
  id: string;
  title: string;
  dueOn: string;
  target: { kind: "group" | "student"; name: string };
  teacherName: string;
  total: number;
  submitted: number;
  graded: number;
};

const summarySelect = {
  id: true,
  title: true,
  dueOn: true,
  group: { select: { name: true } },
  student: { select: { user: { select: { name: true } } } },
  teacher: { select: { user: { select: { name: true } } } },
  submissions: { select: { status: true } },
} as const;

type SummaryRow = {
  id: string;
  title: string;
  dueOn: Date;
  group: { name: string } | null;
  student: { user: { name: string } } | null;
  teacher: { user: { name: string } };
  submissions: { status: SubmissionStatus }[];
};

function toSummary(row: SummaryRow): AssignmentSummary {
  return {
    id: row.id,
    title: row.title,
    dueOn: dateKey(row.dueOn),
    target: row.group
      ? { kind: "group", name: row.group.name }
      : { kind: "student", name: row.student?.user.name ?? "" },
    teacherName: row.teacher.user.name,
    total: row.submissions.length,
    submitted: row.submissions.filter((s) => s.status === "submitted" || s.status === "graded")
      .length,
    graded: row.submissions.filter((s) => s.status === "graded").length,
  };
}

export type AssignmentTargets = {
  groups: { id: string; name: string }[];
  students: { id: string; name: string }[];
};

/** Página de tareas del profe: sus tareas y a quién puede asignarlas. */
export async function teacherAssignments(
  member: TrackingMember,
  options: TrackingOptions = {},
): Promise<{ targets: AssignmentTargets; assignments: AssignmentSummary[] }> {
  const { actor } = member;
  if (actor.teacherId === undefined) throw new TrackingError("forbidden");
  const teacherId = actor.teacherId;
  const studentIds = [...(actor.teacherStudentIds ?? [])];

  return runAs(
    member,
    async (tx) => {
      const [groups, students, rows] = await Promise.all([
        tx.group.findMany({
          where: { teacherId },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        }),
        tx.student.findMany({
          where: { id: { in: studentIds } },
          select: { id: true, user: { select: { name: true } } },
          orderBy: { user: { name: "asc" } },
        }),
        tx.assignment.findMany({
          where: { OR: [{ teacherId }, { group: { teacherId } }] },
          select: summarySelect,
          orderBy: [{ dueOn: "desc" }, { createdAt: "desc" }],
        }),
      ]);
      return {
        targets: { groups, students: students.map((s) => ({ id: s.id, name: s.user.name })) },
        assignments: rows.map(toSummary),
      };
    },
    options.client,
  );
}

/** Tareas de un grupo, para su página (dueña y admin). */
export async function groupAssignments(
  member: TrackingMember,
  groupId: string,
  options: TrackingOptions = {},
): Promise<{ assignments: AssignmentSummary[]; canCreate: boolean }> {
  const { actor } = member;
  if (!isOwnerOrAdmin(actor)) throw new TrackingError("not_found");
  return runAs(
    member,
    async (tx) => {
      const rows = await tx.assignment.findMany({
        where: { groupId },
        select: summarySelect,
        orderBy: [{ dueOn: "desc" }, { createdAt: "desc" }],
      });
      return { assignments: rows.map(toSummary), canCreate: actor.roles.includes("owner") };
    },
    options.client,
  );
}

export type SubmissionRow = {
  studentId: string;
  studentName: string;
  status: SubmissionStatus;
  file: { id: string; filename: string; sizeBytes: number } | null;
  submittedAt: Date | null;
  late: boolean;
  scoreTenths: number | null;
  feedback: string | null;
};

export type AssignmentDetail = {
  id: string;
  title: string;
  instructions: string | null;
  dueOn: string;
  target: { kind: "group" | "student"; name: string };
  teacherName: string;
  attachment: { id: string; filename: string; sizeBytes: number } | null;
  submissions: SubmissionRow[];
  canGrade: boolean;
};

const fileSelect = { select: { id: true, filename: true, sizeBytes: true } } as const;

/** Detalle de una tarea para el personal: entregas de cada alumno y notas. */
export async function assignmentDetail(
  member: TrackingMember,
  assignmentId: string,
  options: TrackingOptions = {},
): Promise<AssignmentDetail> {
  if (!z.uuid().safeParse(assignmentId).success) throw new TrackingError("not_found");
  const { actor } = member;
  const today = localDateKey(options.now ?? new Date());

  return runAs(
    member,
    async (tx) => {
      const row = await tx.assignment.findUnique({
        where: { id: assignmentId },
        select: {
          ...summarySelect,
          ...accessSelect,
          group: { select: { name: true, teacherId: true } },
          instructions: true,
          attachment: fileSelect,
          submissions: {
            select: {
              studentId: true,
              status: true,
              submittedAt: true,
              scoreTenths: true,
              feedback: true,
              file: fileSelect,
              student: { select: { user: { select: { name: true } } } },
            },
            orderBy: { student: { user: { name: "asc" } } },
          },
        },
      });
      if (!row || !isStaffOf(actor, accessOf(row))) throw new TrackingError("not_found");
      const dueOn = dateKey(row.dueOn);
      return {
        id: row.id,
        title: row.title,
        instructions: row.instructions,
        dueOn,
        target: toSummary(row).target,
        teacherName: row.teacher.user.name,
        attachment: row.attachment,
        canGrade: canGrade(actor, accessOf(row)),
        submissions: row.submissions.map((s) => ({
          studentId: s.studentId,
          studentName: s.student.user.name,
          status: effectiveStatus(s.status, dueOn, today),
          file: s.file,
          submittedAt: s.submittedAt,
          late: isLate(s.submittedAt && localDateKey(s.submittedAt), dueOn),
          scoreTenths: s.scoreTenths,
          feedback: s.feedback,
        })),
      };
    },
    options.client,
  );
}

export type FamilyAssignment = {
  id: string;
  title: string;
  instructions: string | null;
  dueOn: string;
  teacherName: string;
  subject: string;
  attachment: { id: string; filename: string; sizeBytes: number } | null;
  submission: Omit<SubmissionRow, "studentId" | "studentName">;
  /** Solo el propio alumno entrega, y mientras no esté calificada. */
  canSubmit: boolean;
};

/** Tareas de cada alumno de la familia, de la más próxima a la más antigua. */
export async function familyAssignments(
  member: TrackingMember,
  options: TrackingOptions = {},
): Promise<{ studentId: string; studentName: string; assignments: FamilyAssignment[] }[]> {
  const ids = familyStudentIds(member.actor);
  if (ids.length === 0) return [];
  const today = localDateKey(options.now ?? new Date());

  return runAs(
    member,
    async (tx) => {
      const students = await tx.student.findMany({
        where: { id: { in: ids } },
        select: { id: true, user: { select: { name: true } } },
        orderBy: { user: { name: "asc" } },
      });
      const rows = await tx.submission.findMany({
        where: { studentId: { in: ids } },
        select: {
          studentId: true,
          status: true,
          submittedAt: true,
          scoreTenths: true,
          feedback: true,
          file: fileSelect,
          assignment: {
            select: {
              id: true,
              title: true,
              instructions: true,
              dueOn: true,
              attachment: fileSelect,
              group: { select: { name: true } },
              teacher: { select: { user: { select: { name: true } } } },
            },
          },
        },
        orderBy: { assignment: { dueOn: "desc" } },
      });
      return students.map((student) => ({
        studentId: student.id,
        studentName: student.user.name,
        assignments: rows
          .filter((r) => r.studentId === student.id)
          .map((r) => {
            const dueOn = dateKey(r.assignment.dueOn);
            const status = effectiveStatus(r.status, dueOn, today);
            return {
              id: r.assignment.id,
              title: r.assignment.title,
              instructions: r.assignment.instructions,
              dueOn,
              teacherName: r.assignment.teacher.user.name,
              subject: r.assignment.group?.name ?? "Tarea individual",
              attachment: r.assignment.attachment,
              submission: {
                status,
                file: r.file,
                submittedAt: r.submittedAt,
                late: isLate(r.submittedAt && localDateKey(r.submittedAt), dueOn),
                scoreTenths: r.scoreTenths,
                feedback: r.feedback,
              },
              canSubmit: member.actor.studentId === student.id && status !== "graded",
            };
          }),
      }));
    },
    options.client,
  );
}

// ── Tarea programada ────────────────────────────────────────────────

/**
 * Todos los días: las entregas pendientes cuya fecha ya pasó quedan "no
 * entregada". Idempotente: solo toca las que siguen pendientes.
 */
export async function runMissingSubmissionsJob(
  client: PrismaClient,
  now: Date = new Date(),
): Promise<{ organizationId: string; marked: number }[]> {
  const today = dateValue(localDateKey(now));
  const orgs = await client.$queryRaw<{ id: string }[]>`
    SELECT scheduled_job_organization_ids() AS id`;
  const results: { organizationId: string; marked: number }[] = [];
  for (const { id: organizationId } of orgs) {
    const marked = await withOrg(
      organizationId,
      async (tx) => {
        const due = await tx.submission.findMany({
          where: { status: "pending", assignment: { dueOn: { lt: today } } },
          select: { assignmentId: true, studentId: true },
        });
        if (due.length === 0) return 0;
        await tx.submission.updateMany({
          where: { status: "pending", OR: due.map((d) => ({ ...d })) },
          data: { status: "missing" },
        });
        for (const d of due) {
          await emitEvent(tx, organizationId, "submission.missing", d);
        }
        return due.length;
      },
      { client },
    );
    results.push({ organizationId, marked });
  }
  return results;
}
