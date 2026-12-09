import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg } from "@/lib/db";
import { type Email, type EmailSender, sendEmail } from "@/lib/email";
import { isUniqueViolation } from "@/lib/pg-error";

/** Tras este tiempo, un envío que quedó "en curso" (el proceso se cayó) se retoma. */
export const STALE_SENDING_MS = 10 * 60_000;

export type DeliveryResult =
  /** Se envió ahora. */
  | "sent"
  /** Ya se había enviado antes: no se repite. */
  | "already_sent"
  /** Otro proceso lo está enviando en este momento. */
  | "in_progress"
  /** Falló: queda registrado y se reintenta en la próxima llamada. */
  | "failed";

export type DeliveryOptions = { client: PrismaClient; send?: EmailSender; now?: Date };

/**
 * Manda un correo una sola vez por espacio y `dedupeKey` (por ejemplo
 * `lesson-reminder:24h:{lessonId}:{userId}`), aunque la tarea corra dos veces.
 *
 * 1. Toma el envío: crea la fila (UNIQUE) o retoma una fallida o trabada.
 * 2. Envía con la misma clave de idempotencia: si el proceso se cae después
 *    de enviar y antes de registrar, el reintento no duplica el correo.
 * 3. Registra el resultado. Un error no se lanza: queda `failed` para reintentar.
 */
export async function sendEmailOnce(
  organizationId: string,
  dedupeKey: string,
  email: Email,
  { client, send = sendEmail, now = new Date() }: DeliveryOptions,
): Promise<DeliveryResult> {
  const claimed = await claim(client, organizationId, dedupeKey, email, now);
  if (claimed.result) return claimed.result;

  let error: string | null = null;
  try {
    await send(email, { idempotencyKey: `${organizationId}:${dedupeKey}` });
  } catch (cause) {
    error = (cause instanceof Error ? cause.message : String(cause)).slice(0, 500);
    console.error(`No se pudo enviar el correo ${dedupeKey}`, cause);
  }

  await withOrg(
    organizationId,
    (tx) =>
      tx.emailDelivery.update({
        where: { id: claimed.id },
        data: error
          ? { status: "failed", lastError: error }
          : { status: "sent", sentAt: now, lastError: null },
      }),
    { client },
  );
  return error ? "failed" : "sent";
}

type Claim = { id: string; result?: undefined } | { id?: undefined; result: DeliveryResult };

async function claim(
  client: PrismaClient,
  organizationId: string,
  dedupeKey: string,
  email: Email,
  now: Date,
): Promise<Claim> {
  try {
    const row = await withOrg(
      organizationId,
      (tx) =>
        tx.emailDelivery.create({
          data: {
            organizationId,
            dedupeKey,
            toEmail: email.to,
            subject: email.subject,
            lastAttemptAt: now,
          },
          select: { id: true },
        }),
      { client },
    );
    return { id: row.id };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
  }

  // Ya existe: se retoma solo si falló o si quedó trabada "en curso".
  return withOrg(
    organizationId,
    async (tx) => {
      const where = { organizationId_dedupeKey: { organizationId, dedupeKey } };
      const row = await tx.emailDelivery.findUniqueOrThrow({
        where,
        select: { id: true, status: true },
      });
      if (row.status === "sent") return { result: "already_sent" as const };
      // Condición en el UPDATE: si dos procesos llegan juntos, solo uno la toma.
      const taken = await tx.emailDelivery.updateMany({
        where: {
          id: row.id,
          OR: [
            { status: "failed" },
            {
              status: "sending",
              lastAttemptAt: { lt: new Date(now.getTime() - STALE_SENDING_MS) },
            },
          ],
        },
        data: { status: "sending", attempts: { increment: 1 }, lastAttemptAt: now },
      });
      return taken.count === 1 ? { id: row.id } : { result: "in_progress" as const };
    },
    { client },
  );
}
