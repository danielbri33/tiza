import { serve } from "inngest/next";

import { inngest } from "@/lib/inngest";
import { monthlyChargesJob } from "@/modules/billing/infrastructure/monthly-charges-job";
import { paymentRemindersJob } from "@/modules/billing/infrastructure/payment-reminders-job";
import { attendanceAlertsJob } from "@/modules/scheduling/infrastructure/attendance-alerts-job";
import { lessonRemindersJob } from "@/modules/scheduling/infrastructure/lesson-reminders-job";
import { meetingLinksJob } from "@/modules/scheduling/infrastructure/meeting-links-job";
import { payrollCloseJob } from "@/modules/payroll/infrastructure/payroll-close-job";
import { missingSubmissionsJob } from "@/modules/tracking/infrastructure/missing-submissions-job";
import { monthlyReportsJob } from "@/modules/tracking/infrastructure/monthly-reports-job";
import { outboxJob } from "@/modules/notifications/infrastructure/outbox-job";

/** Inngest llama a este endpoint para ejecutar las funciones (firmado en producción). */
export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [
    monthlyChargesJob,
    paymentRemindersJob,
    payrollCloseJob,
    missingSubmissionsJob,
    monthlyReportsJob,
    meetingLinksJob,
    lessonRemindersJob,
    attendanceAlertsJob,
    outboxJob,
  ],
});
