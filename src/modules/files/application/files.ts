import { randomUUID } from "node:crypto";

import { z } from "zod";

import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import { emitEvent } from "@/lib/outbox";
import type { Actor } from "@/modules/identity/domain/permissions";
import { canReadAssignmentFile } from "@/modules/tracking/application/assignments";
import { canReadMaterialFile } from "@/modules/tracking/application/materials";

import { checkUpload, parseStorageKey, storageKeyFor, type UploadProblem } from "../domain/upload";
import { defaultStorage, type FileStorage } from "../infrastructure/storage";

export type FilesMember = { organizationId: string; actor: Actor };

export type FilesOptions = { client?: PrismaClient; storage?: FileStorage };

const MESSAGES = {
  not_found: "No encontramos ese archivo.",
  invalid_name: "El archivo no tiene un nombre válido.",
  empty: "El archivo está vacío.",
  too_large: "El archivo pesa más de 20 MB.",
  type_not_allowed:
    "Ese tipo de archivo no se puede subir. Usa PDF, imagen, Word, Excel o PowerPoint.",
  upload_missing: "El archivo no terminó de subir. Inténtalo de nuevo.",
} as const;

export type FileErrorCode = keyof typeof MESSAGES;

/** Error esperado al subir o descargar (se muestra a la persona). */
export class FileError extends Error {
  constructor(readonly code: FileErrorCode) {
    super(MESSAGES[code]);
    this.name = "FileError";
  }
}

function runAs<T>(member: FilesMember, fn: (tx: Tx) => Promise<T>, client?: PrismaClient) {
  return withOrg(member.organizationId, fn, { client, userId: member.actor.userId });
}

export const uploadRequestSchema = z.object({
  filename: z.string().max(1000),
  contentType: z.string().max(200),
  sizeBytes: z.number().int(),
});

export type UploadRequest = z.input<typeof uploadRequestSchema>;

export type UploadTicket = {
  key: string;
  url: string;
  /** Cabeceras que el navegador debe mandar tal cual en el PUT. */
  headers: { "content-type": string };
};

function fail(problem: UploadProblem): never {
  throw new FileError(problem);
}

/**
 * Paso 1 de la subida: valida el archivo y entrega una URL firmada (10 min)
 * para que el navegador lo suba directo al bucket, sin pasar por el servidor.
 * Aún no se guarda nada en la base: eso lo hace confirmUpload.
 */
export async function requestUpload(
  member: FilesMember,
  input: UploadRequest,
  options: FilesOptions = {},
): Promise<UploadTicket> {
  const data = uploadRequestSchema.parse(input);
  const check = checkUpload(data);
  if (!check.ok) fail(check.problem);

  const contentType = data.contentType.split(";")[0]!.trim().toLowerCase();
  const key = storageKeyFor({
    organizationId: member.organizationId,
    userId: member.actor.userId,
    fileId: randomUUID(),
    extension: check.extension,
  });
  const storage = options.storage ?? defaultStorage();
  const url = await storage.presignUpload(key, contentType, data.sizeBytes);
  return { key, url, headers: { "content-type": contentType } };
}

export const confirmUploadSchema = z.object({
  key: z.string().max(300),
  filename: z.string().max(1000),
});

export type ConfirmUpload = z.input<typeof confirmUploadSchema>;

export type StoredFile = {
  id: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
};

/**
 * Paso 2: el navegador ya subió el objeto. Se revisa en el bucket (tamaño y
 * tipo reales, no lo que dijo el navegador) y se registra en `files`.
 * - La clave debe ser de este espacio y de esta persona: nadie registra
 *   como propio un objeto ajeno.
 * - Idempotente: confirmar dos veces devuelve el mismo archivo.
 */
export async function confirmUpload(
  member: FilesMember,
  input: ConfirmUpload,
  options: FilesOptions = {},
): Promise<StoredFile> {
  const data = confirmUploadSchema.parse(input);
  const parts = parseStorageKey(data.key);
  if (
    !parts ||
    parts.organizationId !== member.organizationId ||
    parts.userId !== member.actor.userId
  ) {
    throw new FileError("not_found");
  }

  const storage = options.storage ?? defaultStorage();
  const select = { id: true, filename: true, contentType: true, sizeBytes: true } as const;

  const existing = await runAs(
    member,
    (tx) => tx.file.findUnique({ where: { storageKey: data.key }, select }),
    options.client,
  );
  if (existing) return existing;

  const stored = await storage.head(data.key);
  if (!stored) throw new FileError("upload_missing");

  const check = checkUpload({
    filename: data.filename,
    contentType: stored.contentType,
    sizeBytes: stored.sizeBytes,
  });
  if (!check.ok || check.extension !== parts.extension) {
    await storage.remove(data.key);
    fail(check.ok ? "type_not_allowed" : check.problem);
  }

  return runAs(
    member,
    async (tx) => {
      const file = await tx.file.create({
        data: {
          id: parts.fileId,
          organizationId: member.organizationId,
          storageKey: data.key,
          filename: check.filename,
          contentType: stored.contentType.split(";")[0]!.trim().toLowerCase(),
          sizeBytes: stored.sizeBytes,
          uploadedById: member.actor.userId,
        },
        select,
      });
      await emitEvent(tx, member.organizationId, "file.uploaded", {
        fileId: file.id,
        uploadedBy: member.actor.userId,
        sizeBytes: file.sizeBytes,
      });
      return file;
    },
    options.client,
  );
}

/**
 * URL firmada (10 min) para descargar un archivo con su nombre original.
 * Lo descargan quien lo subió, la dueña, el admin y quien ve el material, la
 * tarea (adjunto) o la entrega de la que es parte.
 * A quien no puede verlo se le responde "no encontrado" (no se revela que existe).
 */
export async function fileDownloadUrl(
  member: FilesMember,
  fileId: string,
  options: FilesOptions = {},
): Promise<string> {
  if (!z.uuid().safeParse(fileId).success) throw new FileError("not_found");
  const { actor } = member;
  const file = await runAs(
    member,
    async (tx) => {
      const row = await tx.file.findUnique({
        where: { id: fileId },
        select: { storageKey: true, filename: true, uploadedById: true },
      });
      if (!row) return null;
      const allowed =
        row.uploadedById === actor.userId ||
        actor.roles.includes("owner") ||
        actor.roles.includes("admin") ||
        (await canReadMaterialFile(tx, actor, fileId)) ||
        (await canReadAssignmentFile(tx, actor, fileId));
      return allowed ? row : null;
    },
    options.client,
  );
  if (!file) throw new FileError("not_found");

  const storage = options.storage ?? defaultStorage();
  return storage.presignDownload(file.storageKey, file.filename);
}
