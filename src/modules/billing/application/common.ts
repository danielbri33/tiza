import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import type { Actor } from "@/modules/identity/domain/permissions";

/** Quién usa un caso de uso de cobros: su espacio y su Actor para can(). */
export type BillingMember = { organizationId: string; actor: Actor };

export type BillingOptions = { client?: PrismaClient; now?: Date };

const MESSAGES = {
  forbidden: "No tienes permiso para hacer esto.",
  not_found: "No encontramos lo que buscas en este espacio.",
  already_reversed: "Ese movimiento ya fue anulado.",
  no_single_plan: "Este espacio no vende clases sueltas.",
  nothing_owed: "No hay nada pendiente por pagar.",
  payments_not_configured: "La academia todavía no activa los pagos en línea.",
  already_reviewed: "Esa transferencia ya fue revisada.",
  invalid_transfer: "Revisa el monto y la fecha de la transferencia.",
  reason_required: "Escribe el motivo (al menos 5 letras).",
  refund_too_large: "El monto supera lo que queda por devolver de ese pago.",
  not_refundable: "Ese pago no se puede devolver.",
  refund_failed: "Mercado Pago no pudo hacer la devolución. Intenta de nuevo en unos minutos.",
  invalid_block_days: "Escribe un número de días entre 1 y 365.",
  hold_expired: "La retención del horario venció. Vuelve a elegirlo.",
} as const;

export type BillingErrorCode = keyof typeof MESSAGES;

/** Error esperado de cobros (se muestra a la persona). */
export class BillingError extends Error {
  constructor(readonly code: BillingErrorCode) {
    super(MESSAGES[code]);
    this.name = "BillingError";
  }
}

export function runAs<T>(
  member: BillingMember,
  fn: (tx: Tx) => Promise<T>,
  client?: PrismaClient,
): Promise<T> {
  return withOrg(member.organizationId, fn, { client, userId: member.actor.userId });
}
