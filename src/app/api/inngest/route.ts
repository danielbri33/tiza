import { serve } from "inngest/next";

import { inngest } from "@/lib/inngest";
import { monthlyChargesJob } from "@/modules/billing/infrastructure/monthly-charges-job";
import { paymentRemindersJob } from "@/modules/billing/infrastructure/payment-reminders-job";
import { payrollCloseJob } from "@/modules/payroll/infrastructure/payroll-close-job";
import { missingSubmissionsJob } from "@/modules/tracking/infrastructure/missing-submissions-job";

/** Inngest llama a este endpoint para ejecutar las funciones (firmado en producción). */
export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [monthlyChargesJob, paymentRemindersJob, payrollCloseJob, missingSubmissionsJob],
});
