import { getDb } from "@/lib/db";
import { inngest } from "@/lib/inngest";

import { runMonthlyChargesJob } from "../application/monthly-charges";

/**
 * Todos los días a las 06:00 de Chile: genera el cargo mensual en los
 * espacios cuyo día de cobro ya llegó. Es idempotente, así que un reintento
 * de Inngest o un día repetido no duplica cargos.
 */
export const monthlyChargesJob = inngest.createFunction(
  {
    id: "billing-monthly-charges",
    triggers: [{ cron: "TZ=America/Santiago 0 6 * * *" }],
  },
  async ({ step }) => step.run("generar cargos del mes", () => runMonthlyChargesJob(getDb())),
);
