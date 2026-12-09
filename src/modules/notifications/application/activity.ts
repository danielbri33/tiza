import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg } from "@/lib/db";
import { can } from "@/modules/identity/domain/permissions";

import {
  ACTIVITY_TYPES,
  type ActivityItem,
  activityItem,
  SSE_HEARTBEAT,
  sseMessage,
  sseRetry,
} from "../domain/activity";
import type { NotificationsMember } from "./notifications";

type Options = { client?: PrismaClient };

export class ActivityForbiddenError extends Error {
  override name = "ActivityForbiddenError";
}

function guard(member: NotificationsMember) {
  if (!can(member.actor, "org.view")) throw new ActivityForbiddenError("forbidden");
}

const select = { id: true, type: true, payload: true, createdAt: true } as const;

/** Lo último que pasó en el espacio (para pintar el panel al cargar). */
export async function recentActivity(
  member: NotificationsMember,
  { client, limit = 10 }: Options & { limit?: number } = {},
): Promise<{ items: ActivityItem[]; lastId: string }> {
  guard(member);
  return withOrg(
    member.organizationId,
    async (tx) => {
      const [rows, last] = await Promise.all([
        tx.outboxEvent.findMany({
          where: { type: { in: ACTIVITY_TYPES } },
          select,
          orderBy: { id: "desc" },
          take: limit,
        }),
        tx.outboxEvent.findFirst({ select: { id: true }, orderBy: { id: "desc" } }),
      ]);
      return {
        items: rows.flatMap((r) => activityItem(r) ?? []),
        // El cursor es el último evento de CUALQUIER tipo: así el stream parte
        // justo después y no repite nada.
        lastId: (last?.id ?? 0n).toString(),
      };
    },
    { client, userId: member.actor.userId },
  );
}

/**
 * Eventos después de `afterId`, del más antiguo al más nuevo. Devuelve también
 * el nuevo cursor: el último id revisado, aunque no se muestre.
 */
export async function activitySince(
  member: NotificationsMember,
  afterId: bigint,
  { client, limit = 50 }: Options & { limit?: number } = {},
): Promise<{ items: ActivityItem[]; cursor: bigint }> {
  guard(member);
  const rows = await withOrg(
    member.organizationId,
    (tx) =>
      tx.outboxEvent.findMany({
        where: { id: { gt: afterId } },
        select,
        orderBy: { id: "asc" },
        take: limit,
      }),
    { client, userId: member.actor.userId },
  );
  return {
    items: rows.flatMap((r) => activityItem(r) ?? []),
    cursor: rows.at(-1)?.id ?? afterId,
  };
}

export type StreamOptions = Options & {
  /** Cada cuánto se consulta la base. */
  pollMs?: number;
  /** Cada cuánto se manda un latido. */
  heartbeatMs?: number;
  /** Duración máxima de una conexión; el navegador reconecta solo y sigue. */
  maxMs?: number;
  /** Se corta cuando el navegador cierra la conexión. */
  signal?: AbortSignal;
};

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

/**
 * Stream SSE de la actividad del espacio desde `cursor`.
 * - Cada mensaje lleva `id:`; si la conexión se corta, el navegador reconecta
 *   con la cabecera Last-Event-ID y el stream sigue desde ahí, sin perder
 *   eventos (el id del outbox solo crece).
 * - Al reconectar, el navegador manda el último id que RECIBIÓ. Si el lote
 *   terminó en eventos que no se muestran (internos), se manda un mensaje
 *   `{ type: "cursor" }` con ese id, para que no se vuelvan a revisar.
 * - Cierra después de `maxMs` (los servidores sin estado cortan conexiones
 *   largas); el navegador vuelve a conectar solo.
 */
export function activityStream(
  member: NotificationsMember,
  cursor: bigint,
  { client, pollMs = 2_000, heartbeatMs = 15_000, maxMs = 4 * 60_000, signal }: StreamOptions = {},
): ReadableStream<Uint8Array> {
  guard(member);
  const encoder = new TextEncoder();
  let closed = false;

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (text: string) => {
        if (!closed) controller.enqueue(encoder.encode(text));
      };
      const deadline = Date.now() + maxMs;
      let lastBeat = Date.now();
      write(sseRetry(3_000));
      try {
        while (!closed && !signal?.aborted && Date.now() < deadline) {
          const { items, cursor: next } = await activitySince(member, cursor, { client });
          for (const item of items) write(sseMessage(item.id, item));
          if (next !== cursor && items.at(-1)?.id !== next.toString()) {
            // Solo eventos internos al final: se avanza el cursor del navegador.
            write(sseMessage(next.toString(), { type: "cursor" }));
          }
          cursor = next;
          if (Date.now() - lastBeat >= heartbeatMs) {
            write(SSE_HEARTBEAT);
            lastBeat = Date.now();
          }
          await sleep(pollMs, signal);
        }
      } catch (error) {
        if (!closed) controller.error(error);
        closed = true;
        return;
      }
      if (!closed) {
        closed = true;
        controller.close();
      }
    },
    cancel() {
      closed = true;
    },
  });
}
