import { getDb } from "@/lib/db";
import { inngest } from "@/lib/inngest";

import { runPaymentRemindersJob } from "../application/delinquency";

/**
 * Todos los días a las 09:00 de Chile: recordatorios de pago (3 días antes,
 * el día del vencimiento y 7 días después). Idempotente: un reintento no
 * avisa dos veces.
 */
export const paymentRemindersJob = inngest.createFunction(
  {
    id: "billing-payment-reminders",
    triggers: [{ cron: "TZ=America/Santiago 0 9 * * *" }],
  },
  async ({ step }) => step.run("enviar recordatorios", () => runPaymentRemindersJob(getDb())),
);
