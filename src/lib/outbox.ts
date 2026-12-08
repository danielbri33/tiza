import type { Prisma } from "@/generated/prisma/client";
import type { Tx } from "@/lib/db";

/**
 * Escribe un evento en outbox_events dentro de la transacción del caso de uso.
 * Un proceso aparte (Fase 8) los publica a Sheets, correo y paneles en vivo.
 * Si la transacción falla, el evento no queda: nunca se avisa algo que no pasó.
 */
export async function emitEvent(
  tx: Tx,
  organizationId: string,
  type: string,
  payload: Prisma.InputJsonValue,
): Promise<void> {
  await tx.outboxEvent.create({ data: { organizationId, type, payload } });
}
