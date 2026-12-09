import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg } from "@/lib/db";
import { formatTimeCL, formatWeekdayCL } from "@/lib/format";
import { emitEvent } from "@/lib/outbox";
import { notify, userIdsWithRoles } from "@/modules/notifications/application/notifications";

import { UNMARKED_LOOKBACK_DAYS, unmarkedAlertsDue } from "../domain/attendance-alerts";

const DAY = 24 * 3_600_000;

export type AttendanceAlertsRun = { organizationId: string; notified: number };

/**
 * "Asistencia sin marcar" de un espacio: 2 h después de terminada la clase
 * avisa al profe; al día siguiente, también a la dueña y a los admin.
 * Idempotente: cada aviso tiene su clave (clase + destinatario).
 */
export async function sendAttendanceAlertsForOrg(
  client: PrismaClient,
  organizationId: string,
  { now = new Date() }: { now?: Date } = {},
): Promise<AttendanceAlertsRun> {
  return withOrg(
    organizationId,
    async (tx) => {
      const lessons = await tx.lesson.findMany({
        where: {
          status: { in: ["scheduled", "completed"] },
          endsAt: { lte: now, gte: new Date(now.getTime() - UNMARKED_LOOKBACK_DAYS * DAY) },
          attendees: { some: { attendance: "pending" } },
        },
        select: {
          id: true,
          startsAt: true,
          endsAt: true,
          subject: { select: { name: true } },
          group: { select: { name: true } },
          teacher: { select: { displayName: true, userId: true } },
          _count: { select: { attendees: { where: { attendance: "pending" } } } },
        },
        orderBy: { startsAt: "asc" },
      });

      let staff: string[] | null = null;
      let notified = 0;
      for (const lesson of lessons) {
        const due = unmarkedAlertsDue(lesson.endsAt, now);
        if (due.length === 0) continue;
        const title = lesson.group?.name ?? lesson.subject.name;
        const when = `${formatWeekdayCL(lesson.startsAt)} a las ${formatTimeCL(lesson.startsAt)}`;
        const pending = lesson._count.attendees;
        const who = pending === 1 ? "1 alumno" : `${pending} alumnos`;
        let created = 0;

        if (due.includes("teacher")) {
          created += await notify(tx, organizationId, {
            userIds: [lesson.teacher.userId],
            kind: "attendance_missing",
            title: "Asistencia sin marcar",
            body: `${title}, ${when}: falta marcar a ${who}.`,
            link: `/profe/clases/${lesson.id}`,
            dedupeKey: `attendance-missing:${lesson.id}:teacher`,
          });
        }
        if (due.includes("staff")) {
          staff ??= await userIdsWithRoles(tx, ["owner", "admin"]);
          created += await notify(tx, organizationId, {
            userIds: staff.filter((id) => id !== lesson.teacher.userId),
            kind: "attendance_missing",
            title: "Asistencia sin marcar",
            body: `${title} con ${lesson.teacher.displayName}, ${when}: falta marcar a ${who}.`,
            link: `/admin/clases/${lesson.id}`,
            dedupeKey: `attendance-missing:${lesson.id}:staff`,
          });
        }
        if (created > 0) {
          await emitEvent(tx, organizationId, "attendance.missing_alerted", {
            lessonId: lesson.id,
            audience: due,
          });
          notified += created;
        }
      }
      return { organizationId, notified };
    },
    { client },
  );
}

/** Tarea cada 15 minutos: avisos de asistencia sin marcar en todos los espacios. */
export async function runAttendanceAlertsJob(
  client: PrismaClient,
  options: { now?: Date } = {},
): Promise<AttendanceAlertsRun[]> {
  const orgs = await client.$queryRaw<{ id: string }[]>`
    SELECT scheduled_job_organization_ids() AS id`;
  const runs: AttendanceAlertsRun[] = [];
  for (const { id } of orgs) runs.push(await sendAttendanceAlertsForOrg(client, id, options));
  return runs;
}
