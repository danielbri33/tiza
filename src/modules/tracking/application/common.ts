import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import type { Actor } from "@/modules/identity/domain/permissions";

/** Quién usa un caso de uso de seguimiento: su espacio y su Actor para can(). */
export type TrackingMember = { organizationId: string; actor: Actor };

export type TrackingOptions = { client?: PrismaClient; now?: Date };

/** ¿Es dueña o admin? (ven todo el seguimiento del espacio). */
export function isOwnerOrAdmin(actor: Actor): boolean {
  return actor.roles.includes("owner") || actor.roles.includes("admin");
}

const MESSAGES = {
  forbidden: "No tienes permiso para hacer esto.",
  not_found: "No encontramos eso en este espacio.",
  lesson_not_started: "La clase todavía no empieza: escribe la nota cuando la hayas hecho.",
  lesson_cancelled: "Esa clase se canceló: no lleva nota.",
  invalid_note: "Escribe el tema (2 a 120 caracteres) y un resumen (hasta 2000).",
  invalid_material:
    "Escribe un título (2 a 120 caracteres) y sube un archivo o pega un enlace que empiece con https://.",
  file_unavailable: "Ese archivo ya no está disponible: súbelo de nuevo.",
} as const;

export type TrackingErrorCode = keyof typeof MESSAGES;

/** Error esperado de seguimiento (se muestra a la persona). */
export class TrackingError extends Error {
  constructor(readonly code: TrackingErrorCode) {
    super(MESSAGES[code]);
    this.name = "TrackingError";
  }
}

export function runAs<T>(
  member: TrackingMember,
  fn: (tx: Tx) => Promise<T>,
  client?: PrismaClient,
): Promise<T> {
  return withOrg(member.organizationId, fn, { client, userId: member.actor.userId });
}

/** Alumnos que mira una familia: pupilos del apoderado y/o el propio alumno. */
export function familyStudentIds(actor: Actor): string[] {
  return [...(actor.guardianStudentIds ?? []), ...(actor.studentId ? [actor.studentId] : [])];
}
