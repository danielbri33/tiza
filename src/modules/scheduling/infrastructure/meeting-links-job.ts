import { getDb } from "@/lib/db";
import { inngest } from "@/lib/inngest";

import { runMeetingLinksJob } from "../application/meeting-links";

/**
 * Cada 10 minutos: enlace (Google Meet o enlace fijo) para las clases online
 * de los próximos 30 días que no lo tienen. Idempotente.
 */
export const meetingLinksJob = inngest.createFunction(
  {
    id: "scheduling-meeting-links",
    triggers: [{ cron: "TZ=America/Santiago */10 * * * *" }],
  },
  async ({ step }) => step.run("poner enlace a clases online", () => runMeetingLinksJob(getDb())),
);
