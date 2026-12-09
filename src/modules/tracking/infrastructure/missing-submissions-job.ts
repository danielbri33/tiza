import { getDb } from "@/lib/db";
import { inngest } from "@/lib/inngest";

import { runMissingSubmissionsJob } from "../application/assignments";

/**
 * Todos los días a las 00:15 de Chile: las entregas pendientes de tareas que
 * vencieron ayer (o antes) quedan "no entregada". Idempotente.
 */
export const missingSubmissionsJob = inngest.createFunction(
  {
    id: "tracking-missing-submissions",
    triggers: [{ cron: "TZ=America/Santiago 15 0 * * *" }],
  },
  async ({ step }) =>
    step.run("marcar tareas no entregadas", () => runMissingSubmissionsJob(getDb())),
);
