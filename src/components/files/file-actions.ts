"use server";

import { requireMember } from "@/lib/current-member";
import {
  confirmUpload,
  FileError,
  requestUpload,
  type StoredFile,
  type UploadTicket,
} from "@/modules/files/application/files";
import type { Role } from "@/modules/identity/domain/permissions";

const ANYONE: readonly Role[] = ["owner", "admin", "teacher", "guardian", "student"];

export type ActionResult<T> = { ok: true; value: T } | { ok: false; message: string };

async function attempt<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    if (error instanceof FileError) return { ok: false, message: error.message };
    throw error;
  }
}

/** Paso 1: pedir la URL firmada para subir directo al bucket. */
export async function requestUploadAction(input: {
  filename: string;
  contentType: string;
  sizeBytes: number;
}): Promise<ActionResult<UploadTicket>> {
  const { organization, actor } = await requireMember(ANYONE);
  return attempt(() => requestUpload({ organizationId: organization.id, actor }, input));
}

/** Paso 2: confirmar que el archivo quedó en el bucket y registrarlo. */
export async function confirmUploadAction(input: {
  key: string;
  filename: string;
}): Promise<ActionResult<StoredFile>> {
  const { organization, actor } = await requireMember(ANYONE);
  return attempt(() => confirmUpload({ organizationId: organization.id, actor }, input));
}
