import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg } from "@/lib/db";
import type { EmailSender } from "@/lib/email";

import { errorText, OUTBOX_LEASE_MS, retryPlan } from "../domain/outbox";

/** Un evento tomado del outbox para publicarlo. */
export type OutboxEvent = {
  id: bigint;
  organizationId: string;
  type: string;
  payload: unknown;
  createdAt: Date;
  /** Intentos contando el actual (1 = primera vez). */
  attempts: number;
};

export type OutboxContext = { client: PrismaClient; now: Date; send?: EmailSender };

/**
 * Publica un evento (correo, Sheets…). Si lanza un error, se reintenta más
 * tarde; con PermanentOutboxError se da por fallido de inmediato. Debe ser
 * idempotente: un reintento puede repetir lo que ya alcanzó a hacer.
 */
export type OutboxHandler = (event: OutboxEvent, context: OutboxContext) => Promise<void>;

/** Manejadores por tipo de evento. Un tipo sin manejador se da por publicado. */
export type OutboxHandlers = Readonly<Record<string, OutboxHandler | undefined>>;

/** Error que no se arregla reintentando (por ejemplo, datos inválidos). */
export class PermanentOutboxError extends Error {
  override name = "PermanentOutboxError";
}

export type OutboxRun = {
  organizationId: string;
  published: number;
  retried: number;
  failed: number;
};

export type ProcessOptions = {
  client: PrismaClient;
  now?: Date;
  send?: EmailSender;
  batchSize?: number;
};

type ClaimedRow = {
  id: bigint;
  type: string;
  payload: unknown;
  created_at: Date;
  attempts: number;
};

/**
 * Procesa un lote de eventos pendientes de un espacio.
 *
 * 1. Los "arrienda" en una transacción corta: suma un intento y corre
 *    next_attempt_at unos minutos (FOR UPDATE SKIP LOCKED: si otra ejecución
 *    ya tomó uno, lo salta). Si el proceso muere a mitad, el arriendo vence y
 *    el evento se vuelve a tomar.
 * 2. Llama al manejador de cada uno, fuera de esa transacción (puede tardar:
 *    red, correo, Sheets).
 * 3. Lo marca publicado, o programa el reintento con espera creciente.
 */
export async function processOutboxForOrg(
  organizationId: string,
  handlers: OutboxHandlers,
  { client, now = new Date(), send, batchSize = 50 }: ProcessOptions,
): Promise<OutboxRun> {
  const run: OutboxRun = { organizationId, published: 0, retried: 0, failed: 0 };
  const leaseUntil = new Date(now.getTime() + OUTBOX_LEASE_MS);

  const claimed = await withOrg(
    organizationId,
    (tx) => tx.$queryRaw<ClaimedRow[]>`
      UPDATE outbox_events
      SET attempts = attempts + 1, next_attempt_at = ${leaseUntil}
      WHERE id IN (
        SELECT id FROM outbox_events
        WHERE status = 'pending' AND next_attempt_at <= ${now}
        ORDER BY id
        LIMIT ${batchSize}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, type, payload, created_at, attempts`,
    { client },
  );
  claimed.sort((a, b) => (a.id < b.id ? -1 : 1));

  for (const row of claimed) {
    const event: OutboxEvent = {
      id: row.id,
      organizationId,
      type: row.type,
      payload: row.payload,
      createdAt: row.created_at,
      attempts: row.attempts,
    };
    const handler = handlers[event.type];
    try {
      if (handler) await handler(event, { client, now, send });
      await finish(client, event, { status: "published", publishedAt: now, lastError: null });
      run.published++;
    } catch (error) {
      const plan =
        error instanceof PermanentOutboxError
          ? ({ status: "failed" } as const)
          : retryPlan(event.attempts, now);
      await finish(client, event, {
        lastError: errorText(error),
        ...(plan.status === "failed"
          ? { status: "failed" }
          : { status: "pending", nextAttemptAt: plan.nextAttemptAt }),
      });
      if (plan.status === "failed") run.failed++;
      else run.retried++;
    }
  }
  return run;
}

function finish(
  client: PrismaClient,
  event: OutboxEvent,
  data: {
    status: "published" | "pending" | "failed";
    publishedAt?: Date;
    nextAttemptAt?: Date;
    lastError: string | null;
  },
) {
  return withOrg(
    event.organizationId,
    (tx) => tx.outboxEvent.updateMany({ where: { id: event.id, status: "pending" }, data }),
    { client },
  );
}

/** Máximo de lotes por espacio en una ejecución (la siguiente sigue). */
const MAX_BATCHES = 10;

/** Tarea del procesador: todos los espacios con eventos pendientes que ya tocan. */
export async function runOutboxJob(
  handlers: OutboxHandlers,
  options: ProcessOptions,
): Promise<OutboxRun[]> {
  const now = options.now ?? new Date();
  const batchSize = options.batchSize ?? 50;
  const orgs = await options.client.$queryRaw<{ id: string }[]>`
    SELECT outbox_due_organization_ids(${now}) AS id`;
  const runs: OutboxRun[] = [];
  for (const { id } of orgs) {
    const total: OutboxRun = { organizationId: id, published: 0, retried: 0, failed: 0 };
    for (let i = 0; i < MAX_BATCHES; i++) {
      const r = await processOutboxForOrg(id, handlers, { ...options, now, batchSize });
      total.published += r.published;
      total.retried += r.retried;
      total.failed += r.failed;
      if (r.published + r.retried + r.failed < batchSize) break;
    }
    runs.push(total);
  }
  return runs;
}
