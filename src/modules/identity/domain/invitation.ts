import type { Role } from "./permissions";

/** Una invitación vence 7 días después de creada (sección 2 de la SPEC). */
export const INVITATION_TTL_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export function invitationExpiresAt(now: Date): Date {
  return new Date(now.getTime() + INVITATION_TTL_DAYS * DAY_MS);
}

export type InvitationStatus = "pending" | "accepted" | "expired";

/** Aceptada gana sobre vencida: una invitación usada no "vence" después. */
export function invitationStatus(
  invitation: { acceptedAt: Date | null; expiresAt: Date },
  now: Date,
): InvitationStatus {
  if (invitation.acceptedAt) return "accepted";
  return now.getTime() < invitation.expiresAt.getTime() ? "pending" : "expired";
}

/** Los correos se comparan sin mayúsculas ni espacios (Better Auth los guarda así). */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

const STAFF: readonly Role[] = ["owner", "admin", "teacher"];

/** Personal (entra con contraseña o Google) vs. familias (enlace mágico). */
export function isStaffRole(role: Role): boolean {
  return STAFF.includes(role);
}
