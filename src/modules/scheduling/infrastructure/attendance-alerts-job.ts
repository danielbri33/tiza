import { getDb } from "@/lib/db";
import { inngest } from "@/lib/inngest";

import { runAttendanceAlertsJob } from "../application/attendance-alerts";

/**
 * Cada 15 minutos: avisa en la campanita las clases con asistencia sin marcar
 * (al profe a las 2 h, a la academia al día siguiente). Idempotente.
 */
export const attendanceAlertsJob = inngest.createFunction(
  {
    id: "scheduling-attendance-alerts",
    triggers: [{ cron: "TZ=America/Santiago */15 * * * *" }],
  },
  async ({ step }) =>
    step.run("avisar asistencia sin marcar", () => runAttendanceAlertsJob(getDb())),
);
