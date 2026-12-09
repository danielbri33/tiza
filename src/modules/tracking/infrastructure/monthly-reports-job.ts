import { getDb } from "@/lib/db";
import { inngest } from "@/lib/inngest";

import { runMonthlyReportsJob } from "../application/monthly-reports";

/**
 * El día 2 de cada mes a las 07:00 de Chile: reporte del mes anterior (PDF y
 * correo) para cada alumno con actividad. Idempotente: no duplica reportes y
 * reintenta los envíos que fallaron.
 */
export const monthlyReportsJob = inngest.createFunction(
  {
    id: "tracking-monthly-reports",
    triggers: [{ cron: "TZ=America/Santiago 0 7 2 * *" }],
  },
  async ({ step }) =>
    step.run("generar y enviar reportes del mes anterior", () => runMonthlyReportsJob(getDb())),
);
