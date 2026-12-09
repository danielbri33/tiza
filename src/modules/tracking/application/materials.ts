import { z } from "zod";

import type { Tx } from "@/lib/db";
import { emitEvent } from "@/lib/outbox";
import { defaultStorage, type FileStorage } from "@/modules/files/infrastructure/storage";
import type { Actor } from "@/modules/identity/domain/permissions";

import {
  familyStudentIds,
  isOwnerOrAdmin,
  runAs,
  TrackingError,
  type TrackingMember,
  type TrackingOptions,
} from "./common";

export type MaterialsOptions = TrackingOptions & { storage?: FileStorage };

/** Inscripciones que dan acceso a los materiales del grupo. */
const ACTIVE_ENROLLMENT = { status: { in: ["active", "paused"] as ("active" | "paused")[] } };

const title = z.string().trim().min(2).max(120);
const target = {
  target: z.enum(["group", "student"]),
  targetId: z.uuid(),
};

export const materialSchema = z.discriminatedUnion("kind", [
  z.object({ ...target, title, kind: z.literal("file"), fileId: z.uuid() }),
  z.object({
    ...target,
    title,
    kind: z.literal("link"),
    url: z.url({ protocol: /^https?$/, hostname: z.regexes.domain }).max(2000),
  }),
]);

export type MaterialInput = z.input<typeof materialSchema>;

export type MaterialView = {
  id: string;
  title: string;
  kind: "file" | "link";
  url: string | null;
  file: { id: string; filename: string; sizeBytes: number } | null;
  target: { kind: "group" | "student"; id: string; name: string };
  authorName: string;
  createdAt: Date;
  canDelete: boolean;
};

/** Lo que hace falta para decidir quién ve un material. */
type Audience = {
  groupTeacherId: string | null;
  studentId: string | null;
  /** Alumnos que lo reciben: inscritos en el grupo o el alumno elegido. */
  studentIds: string[];
};

/**
 * ¿Lo ve? Dueña y admin, todo. El profe, lo de sus grupos y de sus alumnos.
 * Apoderado y alumno, lo que recibe alguno de sus alumnos.
 */
function canView(actor: Actor, audience: Audience): boolean {
  if (isOwnerOrAdmin(actor)) return true;
  if (actor.teacherId !== undefined) {
    if (audience.groupTeacherId === actor.teacherId) return true;
    if (audience.studentId && (actor.teacherStudentIds ?? []).includes(audience.studentId)) {
      return true;
    }
  }
  const mine = familyStudentIds(actor);
  return audience.studentIds.some((id) => mine.includes(id));
}

/** ¿Puede publicar para ese grupo o alumno? La dueña y el profe (SPEC: admin solo mira). */
function canPublish(actor: Actor, audience: Audience): boolean {
  if (actor.roles.includes("owner")) return true;
  if (actor.teacherId === undefined) return false;
  if (audience.groupTeacherId !== null) return audience.groupTeacherId === actor.teacherId;
  return (
    audience.studentId !== null && (actor.teacherStudentIds ?? []).includes(audience.studentId)
  );
}

const audienceSelect = {
  groupId: true,
  studentId: true,
  group: {
    select: {
      teacherId: true,
      enrollments: { where: ACTIVE_ENROLLMENT, select: { studentId: true } },
    },
  },
} as const;

type AudienceRow = {
  studentId: string | null;
  group: { teacherId: string; enrollments: { studentId: string }[] } | null;
};

function audienceOf(row: AudienceRow): Audience {
  return {
    groupTeacherId: row.group?.teacherId ?? null,
    studentId: row.studentId,
    studentIds: row.group
      ? row.group.enrollments.map((e) => e.studentId)
      : row.studentId
        ? [row.studentId]
        : [],
  };
}

async function loadTarget(tx: Tx, kind: "group" | "student", id: string): Promise<Audience | null> {
  if (kind === "group") {
    const group = await tx.group.findUnique({
      where: { id },
      select: {
        teacherId: true,
        enrollments: { where: ACTIVE_ENROLLMENT, select: { studentId: true } },
      },
    });
    return group && audienceOf({ studentId: null, group });
  }
  const student = await tx.student.findUnique({ where: { id }, select: { id: true } });
  return student && audienceOf({ studentId: student.id, group: null });
}

/**
 * Publica un material (archivo ya subido o enlace) para un grupo o un alumno.
 * El archivo debe haberlo subido la misma persona y no estar usado en otro lado.
 */
export async function publishMaterial(
  member: TrackingMember,
  input: MaterialInput,
  options: MaterialsOptions = {},
): Promise<{ id: string }> {
  const parsed = materialSchema.safeParse(input);
  if (!parsed.success) throw new TrackingError("invalid_material");
  const data = parsed.data;
  const { actor } = member;

  return runAs(
    member,
    async (tx) => {
      const audience = await loadTarget(tx, data.target, data.targetId);
      if (!audience || !canView(actor, audience)) throw new TrackingError("not_found");
      if (!canPublish(actor, audience)) throw new TrackingError("forbidden");

      if (data.kind === "file") {
        const file = await tx.file.findUnique({
          where: { id: data.fileId },
          select: {
            uploadedById: true,
            material: { select: { id: true } },
            assignments: { select: { id: true }, take: 1 },
            submissions: { select: { studentId: true }, take: 1 },
          },
        });
        const free =
          file !== null &&
          file.uploadedById === actor.userId &&
          file.material === null &&
          file.assignments.length === 0 &&
          file.submissions.length === 0;
        if (!free) throw new TrackingError("file_unavailable");
      }

      const material = await tx.material.create({
        data: {
          organizationId: member.organizationId,
          groupId: data.target === "group" ? data.targetId : null,
          studentId: data.target === "student" ? data.targetId : null,
          title: data.title,
          kind: data.kind,
          fileId: data.kind === "file" ? data.fileId : null,
          url: data.kind === "link" ? data.url : null,
          createdById: actor.userId,
        },
        select: { id: true },
      });
      await emitEvent(tx, member.organizationId, "material.published", {
        materialId: material.id,
        target: data.target,
        targetId: data.targetId,
        kind: data.kind,
      });
      return material;
    },
    options.client,
  );
}

/**
 * Borra un material. Lo hace quien lo publicó o la dueña. Si era un archivo,
 * también se borra el archivo (fila y objeto en el bucket).
 */
export async function deleteMaterial(
  member: TrackingMember,
  materialId: string,
  options: MaterialsOptions = {},
): Promise<void> {
  if (!z.uuid().safeParse(materialId).success) throw new TrackingError("not_found");
  const { actor } = member;

  const removedKey = await runAs(
    member,
    async (tx) => {
      const material = await tx.material.findUnique({
        where: { id: materialId },
        select: {
          ...audienceSelect,
          createdById: true,
          file: { select: { id: true, storageKey: true } },
        },
      });
      if (!material || !canView(actor, audienceOf(material))) throw new TrackingError("not_found");
      if (material.createdById !== actor.userId && !actor.roles.includes("owner")) {
        throw new TrackingError("forbidden");
      }

      await tx.material.delete({ where: { id: materialId } });
      if (material.file) await tx.file.delete({ where: { id: material.file.id } });
      await emitEvent(tx, member.organizationId, "material.deleted", { materialId });
      return material.file?.storageKey ?? null;
    },
    options.client,
  );

  // Después del commit: si falla, queda un objeto huérfano, nunca una fila sin archivo.
  if (removedKey) await (options.storage ?? defaultStorage()).remove(removedKey);
}

/**
 * ¿Puede descargar este archivo por ser parte de un material que ve?
 * La usa la descarga de archivos (`fileDownloadUrl`).
 */
export async function canReadMaterialFile(tx: Tx, actor: Actor, fileId: string): Promise<boolean> {
  const material = await tx.material.findUnique({ where: { fileId }, select: audienceSelect });
  return material !== null && canView(actor, audienceOf(material));
}

const viewSelect = {
  id: true,
  title: true,
  kind: true,
  url: true,
  createdAt: true,
  createdById: true,
  studentId: true,
  file: { select: { id: true, filename: true, sizeBytes: true } },
  group: { select: { id: true, name: true } },
  student: { select: { id: true, user: { select: { name: true } } } },
  createdBy: { select: { name: true } },
} as const;

type ViewRow = {
  id: string;
  title: string;
  kind: "file" | "link";
  url: string | null;
  createdAt: Date;
  createdById: string;
  file: { id: string; filename: string; sizeBytes: number } | null;
  group: { id: string; name: string } | null;
  student: { id: string; user: { name: string } } | null;
  createdBy: { name: string };
};

function toView(actor: Actor, row: ViewRow): MaterialView {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    url: row.kind === "link" ? row.url : null,
    file: row.file,
    target: row.group
      ? { kind: "group", id: row.group.id, name: row.group.name }
      : { kind: "student", id: row.student?.id ?? "", name: row.student?.user.name ?? "" },
    authorName: row.createdBy.name,
    createdAt: row.createdAt,
    canDelete: row.createdById === actor.userId || actor.roles.includes("owner"),
  };
}

export type PublishTargets = {
  groups: { id: string; name: string }[];
  students: { id: string; name: string }[];
};

/**
 * Para la página de materiales del profe (o de la dueña que también es profe):
 * los materiales de sus grupos y de sus alumnos, y a quién puede publicar.
 */
export async function teacherMaterials(
  member: TrackingMember,
  options: TrackingOptions = {},
): Promise<{ targets: PublishTargets; materials: MaterialView[] }> {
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
        tx.material.findMany({
          where: { OR: [{ group: { teacherId } }, { studentId: { in: studentIds } }] },
          select: viewSelect,
          orderBy: { createdAt: "desc" },
        }),
      ]);
      return {
        targets: { groups, students: students.map((s) => ({ id: s.id, name: s.user.name })) },
        materials: rows.map((row) => toView(actor, row)),
      };
    },
    options.client,
  );
}

/** Materiales de un grupo, para su página (dueña, admin o su profe). */
export async function groupMaterials(
  member: TrackingMember,
  groupId: string,
  options: TrackingOptions = {},
): Promise<{ materials: MaterialView[]; canPublish: boolean }> {
  const { actor } = member;
  return runAs(
    member,
    async (tx) => {
      const audience = await loadTarget(tx, "group", groupId);
      const staff =
        audience !== null &&
        (isOwnerOrAdmin(actor) ||
          (actor.teacherId !== undefined && audience.groupTeacherId === actor.teacherId));
      if (!audience || !staff) throw new TrackingError("not_found");
      const rows = await tx.material.findMany({
        where: { groupId },
        select: viewSelect,
        orderBy: { createdAt: "desc" },
      });
      return {
        materials: rows.map((row) => toView(actor, row)),
        canPublish: canPublish(actor, audience),
      };
    },
    options.client,
  );
}

/**
 * Para la familia: los materiales de cada uno de sus alumnos (de los grupos
 * donde está inscrito, activo o en pausa, y los que son solo para él).
 */
export async function familyMaterials(
  member: TrackingMember,
  options: TrackingOptions = {},
): Promise<{ studentId: string; studentName: string; materials: MaterialView[] }[]> {
  const ids = familyStudentIds(member.actor);
  if (ids.length === 0) return [];

  return runAs(
    member,
    async (tx) => {
      const students = await tx.student.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          user: { select: { name: true } },
          enrollments: { where: ACTIVE_ENROLLMENT, select: { groupId: true } },
        },
        orderBy: { user: { name: "asc" } },
      });
      return Promise.all(
        students.map(async (student) => {
          const rows = await tx.material.findMany({
            where: {
              OR: [
                { studentId: student.id },
                { groupId: { in: student.enrollments.map((e) => e.groupId) } },
              ],
            },
            select: viewSelect,
            orderBy: { createdAt: "desc" },
          });
          return {
            studentId: student.id,
            studentName: student.user.name,
            materials: rows.map((row) => ({ ...toView(member.actor, row), canDelete: false })),
          };
        }),
      );
    },
    options.client,
  );
}
