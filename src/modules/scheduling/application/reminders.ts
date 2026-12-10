import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg } from "@/lib/db";
import type { EmailSender } from "@/lib/email";
import { appUrl } from "@/lib/env";
import { formatTimeCL, formatWeekdayCL } from "@/lib/format";
import { realEmail } from "@/lib/no-email";
import { emitEvent } from "@/lib/outbox";
import {
  type DeliveryResult,
  sendEmailOnce,
} from "@/modules/notifications/application/email-deliveries";
import { notify, userIdsWithRoles } from "@/modules/notifications/application/notifications";

import { missingLinkAlertDue, reminderDue, reminderKey } from "../domain/reminders";
import { lessonReminderEmail } from "../infrastructure/lesson-reminder-email";
import { ensureMeetingLinks, type GoogleProviderFactory } from "./meeting-links";

export type ReminderOptions = {
  now?: Date;
  send?: EmailSender;
  google?: GoogleProviderFactory;
};

export type RemindersRun = {
  organizationId: string;
  sent: number;
  alreadySent: number;
  failed: number;
  missingLinkAlerts: number;
};

const DAY = 24 * 3_600_000;

type Recipient = {
  userId: string;
  email: string;
  name: string;
  area: "profe" | "familia";
  studentNames: string[];
};

/**
 * Recordatorios de las clases de las próximas 24 h de un espacio (SPEC §6):
 * - Correo 24 h y 1 h antes al profe, a los alumnos que van y a sus
 *   apoderados, con el enlace (online) o la dirección (presencial).
 * - Clase online sin enlace: aviso en la campanita y correo al profe y a la
 *   academia, una sola vez.
 * Antes intenta ponerle enlace a lo que le falte. Idempotente: cada correo y
 * aviso tiene su clave única (cambia si la clase se reagenda).
 */
export async function sendLessonRemindersForOrg(
  client: PrismaClient,
  organizationId: string,
  { now = new Date(), send, google }: ReminderOptions = {},
): Promise<RemindersRun> {
  const run: RemindersRun = {
    organizationId,
    sent: 0,
    alreadySent: 0,
    failed: 0,
    missingLinkAlerts: 0,
  };
  await ensureMeetingLinks(organizationId, { client, now, google });

  const lessons = await withOrg(
    organizationId,
    (tx) =>
      tx.lesson.findMany({
        where: {
          status: "scheduled",
          startsAt: { gt: now, lte: new Date(now.getTime() + DAY) },
        },
        select: {
          id: true,
          startsAt: true,
          endsAt: true,
          status: true,
          modality: true,
          meetingUrl: true,
          location: true,
          organization: { select: { name: true } },
          subject: { select: { name: true } },
          group: { select: { name: true } },
          teacher: {
            select: { displayName: true, user: { select: { id: true, name: true, email: true } } },
          },
          attendees: {
            where: { attendance: "pending" },
            select: {
              student: {
                select: {
                  user: { select: { id: true, name: true, email: true } },
                  guardians: {
                    select: {
                      guardian: {
                        select: { user: { select: { id: true, name: true, email: true } } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: { startsAt: "asc" },
      }),
    { client },
  );

  const base = appUrl();
  for (const lesson of lessons) {
    const title = lesson.group?.name ?? lesson.subject.name;
    const kind = reminderDue(lesson.startsAt, now);

    if (kind) {
      const recipients = new Map<string, Recipient>();
      const add = (
        user: { id: string; name: string; email: string },
        area: Recipient["area"],
        studentName?: string,
      ) => {
        const current = recipients.get(user.id) ?? {
          userId: user.id,
          email: user.email,
          name: user.name,
          area,
          studentNames: [],
        };
        if (studentName && !current.studentNames.includes(studentName)) {
          current.studentNames.push(studentName);
        }
        recipients.set(user.id, current);
      };
      add(lesson.teacher.user, "profe");
      for (const { student } of lesson.attendees) {
        if (realEmail(student.user.email)) add(student.user, "familia");
        for (const { guardian } of student.guardians) {
          add(guardian.user, "familia", student.user.name);
        }
      }

      for (const r of recipients.values()) {
        const email = await lessonReminderEmail(r.email, {
          kind,
          organizationName: lesson.organization.name,
          recipientName: r.name,
          studentNames: r.studentNames,
          title,
          teacherName: lesson.teacher.displayName,
          startsAt: lesson.startsAt,
          endsAt: lesson.endsAt,
          modality: lesson.modality,
          meetingUrl: lesson.meetingUrl,
          location: lesson.location,
          lessonUrl: `${base}/${r.area}/clases/${lesson.id}`,
        });
        count(
          run,
          await sendEmailOnce(
            organizationId,
            reminderKey(kind, lesson.id, lesson.startsAt, r.userId),
            email,
            { client, send, now },
          ),
        );
      }
    }

    if (missingLinkAlertDue(lesson, now)) {
      const when = `${formatWeekdayCL(lesson.startsAt)} a las ${formatTimeCL(lesson.startsAt)}`;
      const key = `lesson-missing-link:${lesson.id}:${lesson.startsAt.toISOString()}`;
      const teacherId = lesson.teacher.user.id;
      const staffIds = await withOrg(
        organizationId,
        async (tx) => {
          const staff = (await userIdsWithRoles(tx, ["owner", "admin"])).filter(
            (id) => id !== teacherId,
          );
          const created =
            (await notify(tx, organizationId, {
              userIds: [teacherId],
              kind: "lesson_missing_link",
              title: "Clase online sin enlace",
              body: `${title}, ${when}. Pega tu sala o conecta Google Meet.`,
              link: "/profe/clases-online",
              dedupeKey: key,
            })) +
            (await notify(tx, organizationId, {
              userIds: staff,
              kind: "lesson_missing_link",
              title: "Clase online sin enlace",
              body: `${title} con ${lesson.teacher.displayName}, ${when}.`,
              link: `/admin/clases/${lesson.id}`,
              dedupeKey: key,
            }));
          if (created > 0) {
            await emitEvent(tx, organizationId, "lesson.missing_link_alerted", {
              lessonId: lesson.id,
            });
          }
          return created > 0 ? staff : null;
        },
        { client },
      );
      if (staffIds) run.missingLinkAlerts++;

      // Correo al profe y a la academia (una vez por persona).
      const people = await withOrg(
        organizationId,
        async (tx) =>
          tx.user.findMany({
            where: { id: { in: [teacherId, ...(staffIds ?? [])] } },
            select: { id: true, name: true, email: true },
          }),
        { client },
      );
      for (const p of people) {
        const path = p.id === teacherId ? "/profe/clases-online" : `/admin/clases/${lesson.id}`;
        count(
          run,
          await sendEmailOnce(
            organizationId,
            `${key}:${p.id}`,
            {
              to: p.email,
              subject: `Clase online sin enlace: ${title}, ${when}`,
              text: [
                `Hola, ${p.name}:`,
                "",
                `La clase ${title} con ${lesson.teacher.displayName} (${when}) es online y todavía no tiene enlace.`,
                p.id === teacherId
                  ? "Pega tu sala o conecta Google Meet en Tiza:"
                  : "Revisa la clase en Tiza:",
                `${base}${path}`,
              ].join("\n"),
            },
            { client, send, now },
          ),
        );
      }
    }
  }
  return run;
}

function count(run: RemindersRun, result: DeliveryResult) {
  if (result === "sent") run.sent++;
  else if (result === "failed") run.failed++;
  else run.alreadySent++;
}

/** Tarea cada 15 minutos: recordatorios de clase en todos los espacios. */
export async function runLessonRemindersJob(
  client: PrismaClient,
  options: ReminderOptions = {},
): Promise<RemindersRun[]> {
  const orgs = await client.$queryRaw<{ id: string }[]>`
    SELECT scheduled_job_organization_ids() AS id`;
  const runs: RemindersRun[] = [];
  for (const { id } of orgs) runs.push(await sendLessonRemindersForOrg(client, id, options));
  return runs;
}
