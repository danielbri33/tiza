import { getDb } from "@/lib/db";
import { inngest } from "@/lib/inngest";

import { runPayrollCloseJob } from "../application/prepare";

/**
 * El día 1 de cada mes a las 06:00 de Chile: cierra el mes anterior y deja un
 * borrador de liquidación por profe. Idempotente: un reintento solo recalcula
 * los borradores.
 */
export const payrollCloseJob = inngest.createFunction(
  {
    id: "payroll-close-month",
    triggers: [{ cron: "TZ=America/Santiago 0 6 1 * *" }],
  },
  async ({ step }) =>
    step.run("cerrar mes y preparar borradores", () => runPayrollCloseJob(getDb())),
);
