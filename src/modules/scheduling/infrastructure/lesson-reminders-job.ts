import { getDb } from "@/lib/db";
import { inngest } from "@/lib/inngest";

import { runLessonRemindersJob } from "../application/reminders";

/**
 * Cada 15 minutos: recordatorio de clase 24 h y 1 h antes y alerta de clase
 * online sin enlace. Idempotente (una entrega por clave).
 */
export const lessonRemindersJob = inngest.createFunction(
  {
    id: "scheduling-lesson-reminders",
    triggers: [{ cron: "TZ=America/Santiago */15 * * * *" }],
  },
  async ({ step }) =>
    step.run("enviar recordatorios de clase", () => runLessonRemindersJob(getDb())),
);
