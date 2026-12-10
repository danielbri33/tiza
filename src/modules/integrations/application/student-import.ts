import { createHash } from "node:crypto";

import { z } from "zod";

import type { PrismaClient } from "@/generated/prisma/client";
import { auditLog } from "@/lib/audit";
import { type Tx, withOrg } from "@/lib/db";
import { emitEvent } from "@/lib/outbox";
import { InvitationError } from "@/modules/identity/application/invitations";
import { can } from "@/modules/identity/domain/permissions";

import { validateStudentRow } from "../domain/student-row";
import { readStudentsXlsx, type StudentFileRow, XlsxError } from "../infrastructure/xlsx";
import type { IntegrationsMember } from "./sheets";
import { type AppliedRow, applyStudentRow, lockStudents, StudentRowRejected } from "./student-rows";

/** 500 filas a unas diez consultas cada una no caben en los 5 s por defecto. */
const IMPORT_TIMEOUT_MS = 60_000;

/** Error esperado: el mensaje se muestra a la persona. */
export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportError";
  }
}

export type ImportFile = { name: string; bytes: Buffer };
type Options = { client?: PrismaClient; now?: Date };

export type ImportRowResult = {
  rowNumber: number;
  name: string;
  /** "error" = hay que corregir la fila en Excel. */
  outcome: AppliedRow["outcome"] | "error";
  errors: string[];
  /** Qué cambia en un alumno que ya existe. */
  changes: { field: string; before: string | null; after: string | null }[];
  /** A quién se le manda una invitación por correo. */
  invites: string[];
};

const countsSchema = z.object({
  total: z.number(),
  created: z.number(),
  invited: z.number(),
  updated: z.number(),
  unchanged: z.number(),
  errors: z.number(),
  emails: z.number(),
});
export type ImportCounts = z.infer<typeof countsSchema>;
/** Lo que queda en import_jobs: conteos y la huella del archivo, no los datos. */
const summarySchema = countsSchema.extend({ sha256: z.string() });

export type ImportPreview = { rows: ImportRowResult[]; counts: ImportCounts };

/** Deshace la transacción y saca el resultado: así la vista previa no guarda nada. */
class Rollback extends Error {
  constructor(readonly preview: ImportPreview) {
    super("rollback");
  }
}

/**
 * Vista previa: aplica el archivo de verdad dentro de una transacción y la
 * deshace. Lo que muestra es exactamente lo que pasaría, con todos los errores
 * de todas las filas. Solo se guarda el import_job.
 */
export async function previewStudentImport(
  member: IntegrationsMember,
  file: ImportFile,
  { client, now = new Date() }: Options = {},
): Promise<ImportPreview & { jobId: string }> {
  const rows = await readFile(member, file);
  const userId = member.actor.userId;
  const preview = await rolledBack(
    withOrg(
      member.organizationId,
      async (tx) => {
        throw new Rollback((await applyRows(tx, member, rows, now)).preview);
      },
      { client, userId, timeoutMs: IMPORT_TIMEOUT_MS },
    ),
  );
  const job = await withOrg(
    member.organizationId,
    (tx) =>
      tx.importJob.create({
        data: {
          organizationId: member.organizationId,
          kind: "students",
          filename: file.name.slice(0, 200),
          status: preview.counts.errors > 0 ? "failed" : "previewed",
          summary: { ...preview.counts, sha256: sha256(file.bytes) },
          createdById: userId,
        },
        select: { id: true },
      }),
    { client, userId },
  );
  return { ...preview, jobId: job.id };
}

export type CommitResult =
  | { status: "committed"; counts: ImportCounts }
  /** Algo cambió desde la vista previa y hay filas con error: no se guardó nada. */
  | { status: "rejected"; preview: ImportPreview };

/**
 * Confirma una vista previa: guarda todas las filas o ninguna. Recibe de nuevo
 * el archivo (Tiza no guarda datos de menores "por si acaso") y exige que sea
 * el mismo. Confirmar dos veces importa una sola vez.
 */
export async function commitStudentImport(
  member: IntegrationsMember,
  jobId: string,
  file: ImportFile,
  { client, now = new Date() }: Options = {},
): Promise<CommitResult> {
  const rows = await readFile(member, file);
  const { organizationId, actor } = member;
  if (!z.uuid().safeParse(jobId).success) throw new ImportError(NOT_FOUND);

  try {
    return await withOrg(
      organizationId,
      async (tx) => {
        await lockStudents(tx, organizationId);
        const job = await tx.importJob.findFirst({
          where: { id: jobId, kind: "students", createdById: actor.userId },
        });
        const summary = summarySchema.safeParse(job?.summary);
        if (!job || !summary.success) throw new ImportError(NOT_FOUND);
        if (job.status === "committed") {
          return { status: "committed" as const, counts: countsSchema.parse(job.summary) };
        }
        if (job.status !== "previewed") {
          throw new ImportError("El archivo tiene errores: corrígelo y vuelve a subirlo.");
        }
        if (summary.data.sha256 !== sha256(file.bytes)) {
          throw new ImportError("El archivo no es el de la vista previa. Vuelve a subirlo.");
        }

        const { preview, studentIds } = await applyRows(tx, member, rows, now);
        if (preview.counts.errors > 0) throw new Rollback(preview);

        await tx.importJob.update({
          where: { id: jobId },
          data: {
            status: "committed",
            summary: { ...preview.counts, sha256: summary.data.sha256 },
          },
        });
        await auditLog(tx, {
          organizationId,
          actorId: actor.userId,
          action: "student.import",
          entity: "import_job",
          entityId: jobId,
          after: { filename: job.filename, ...preview.counts },
        });
        if (studentIds.length > 0) {
          await emitEvent(tx, organizationId, "students.imported", { jobId, studentIds });
        }
        return { status: "committed" as const, counts: preview.counts };
      },
      { client, userId: actor.userId, timeoutMs: IMPORT_TIMEOUT_MS },
    );
  } catch (error) {
    if (error instanceof Rollback) return { status: "rejected", preview: error.preview };
    throw error;
  }
}

const NOT_FOUND = "Esa importación no existe. Vuelve a subir el archivo.";
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function readFile(member: IntegrationsMember, file: ImportFile): Promise<StudentFileRow[]> {
  if (!can(member.actor, "family.invite")) {
    throw new ImportError("No tienes permiso para importar alumnos.");
  }
  try {
    return await readStudentsXlsx(file.bytes);
  } catch (error) {
    if (error instanceof XlsxError) throw new ImportError(error.message);
    throw error;
  }
}

async function rolledBack(transaction: Promise<never>): Promise<ImportPreview> {
  try {
    return await transaction;
  } catch (error) {
    if (error instanceof Rollback) return error.preview;
    throw error;
  }
}

/** Aplica todas las filas y junta todos los errores (no para en el primero). */
async function applyRows(
  tx: Tx,
  inviter: IntegrationsMember,
  rows: readonly StudentFileRow[],
  now: Date,
): Promise<{ preview: ImportPreview; studentIds: string[] }> {
  const results: ImportRowResult[] = [];
  const studentIds: string[] = [];
  /** Alumno o invitación → la fila donde apareció primero. */
  const seen = new Map<string, number>();

  for (const { rowNumber, row } of rows) {
    const base = { rowNumber, name: String(row["Nombre"] ?? "").trim(), changes: [], invites: [] };
    const fail = (errors: string[]) => results.push({ ...base, outcome: "error", errors });

    const validated = validateStudentRow(row);
    if (!validated.ok) {
      fail(validated.errors.map((e) => e.message));
      continue;
    }
    // Si la fila se rechaza a medio aplicar, se deshace solo ella y se sigue revisando.
    await tx.$executeRaw`SAVEPOINT import_row`;
    try {
      const applied = await applyStudentRow(tx, validated.data, {
        inviter,
        now,
        deferEmails: true,
      });
      const first = seen.get(applied.id);
      if (first !== undefined) {
        throw new StudentRowRejected("Nombre", `Repite al alumno de la fila ${first}.`);
      }
      seen.set(applied.id, rowNumber);
      if (applied.student && (applied.outcome !== "unchanged" || applied.invitations.length > 0)) {
        studentIds.push(applied.student.id);
      }
      results.push({
        ...base,
        name: validated.data.name,
        outcome: applied.outcome,
        errors: [],
        changes: changesOf(applied),
        invites: applied.invitations.map((i) => i.email),
      });
    } catch (error) {
      if (!(error instanceof StudentRowRejected || error instanceof InvitationError)) throw error;
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT import_row`;
      fail([error.message]);
    }
    await tx.$executeRaw`RELEASE SAVEPOINT import_row`;
  }

  const count = (...outcomes: ImportRowResult["outcome"][]) =>
    results.filter((r) => outcomes.includes(r.outcome)).length;
  return {
    preview: {
      rows: results,
      counts: {
        total: results.length,
        created: count("created"),
        invited: count("invited"),
        updated: count("updated"),
        unchanged: count("unchanged", "invitation_pending"),
        errors: count("error"),
        emails: results.reduce((sum, r) => sum + r.invites.length, 0),
      },
    },
    studentIds,
  };
}

function changesOf({ before, student }: AppliedRow): ImportRowResult["changes"] {
  if (!before || !student) return [];
  const fields = [
    ["Nombre", "name"],
    ["Nivel", "level"],
    ["Colegio", "school"],
  ] as const;
  return fields
    .filter(([, key]) => before[key] !== student[key])
    .map(([field, key]) => ({ field, before: before[key], after: student[key] }));
}
