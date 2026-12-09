import { getDb } from "@/lib/db";
import { inngest } from "@/lib/inngest";

import { runOutboxJob } from "../application/outbox";
import { outboxHandlers } from "./outbox-handlers";

/**
 * Cada minuto: publica los eventos pendientes del outbox (correo y, más
 * adelante, Google Sheets), con reintentos y espera creciente.
 */
export const outboxJob = inngest.createFunction(
  {
    id: "notifications-outbox",
    triggers: [{ cron: "* * * * *" }],
    concurrency: { limit: 1 },
  },
  async ({ step }) =>
    step.run("publicar eventos del outbox", () =>
      runOutboxJob(outboxHandlers, { client: getDb() }),
    ),
);
