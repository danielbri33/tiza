import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import type { Actor } from "@/modules/identity/domain/permissions";

/** Quién usa un caso de uso de liquidaciones: su espacio y su Actor para can(). */
export type PayrollMember = { organizationId: string; actor: Actor };

export type PayrollOptions = { client?: PrismaClient; now?: Date };

const MESSAGES = {
  forbidden: "No tienes permiso para hacer esto.",
  not_found: "No encontramos esa liquidación en este espacio.",
  invalid_period: "Elige un mes válido.",
  future_period: "Ese mes todavía no empieza.",
  missing_rate: "Falta la tasa de retención de ese año. Pídele al equipo de Tiza que la cargue.",
  negative_gross: "Los ajustes dejan el bruto bajo 0. Revisa los montos.",
  wrong_status: "Esa liquidación ya cambió de estado. Recarga la página.",
  not_prepared: "Prepara la liquidación antes de enviarla a revisión.",
  reason_required: "Escribe el motivo (al menos 5 letras).",
  open_objections: "El profe tiene objeciones sin responder. Respóndelas antes de aprobar.",
} as const;

export type PayrollErrorCode = keyof typeof MESSAGES;

/** Error esperado de liquidaciones (se muestra a la persona). */
export class PayrollError extends Error {
  constructor(readonly code: PayrollErrorCode) {
    super(MESSAGES[code]);
    this.name = "PayrollError";
  }
}

export function runAs<T>(
  member: PayrollMember,
  fn: (tx: Tx) => Promise<T>,
  client?: PrismaClient,
): Promise<T> {
  return withOrg(member.organizationId, fn, { client, userId: member.actor.userId });
}
