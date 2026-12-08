import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg } from "@/lib/db";
import { can } from "@/modules/identity/domain/permissions";

import { localToUtc } from "../domain/availability";
import { SchedulingError, type SchedulingMember } from "./common";

/** Rango máximo que se puede pedir de una vez (vista mes + bordes). */
export const MAX_CALENDAR_DAYS = 45;

export type CalendarLesson = {
  id: string;
  title: string;
  teacherId: string;
  teacherName: string;
  subjectName: string;
  groupId: string | null;
  startsAt: Date;
  endsAt: Date;
  status: string;
  modality: "in_person" | "online";
  attendees: number;
};

export type CalendarQuery = {
  /** Días locales (America/Santiago) "YYYY-MM-DD"; `to` no se incluye. */
  from: string;
  to: string;
  /** Sin profe: calendario general (solo dueño y admin). */
  teacherId?: string;
};

/**
 * Clases que se cruzan con [from, to). Un profe solo puede pedir su propio
 * calendario; el general y el de otros profes son para dueño y admin.
 */
export async function listCalendar(
  member: SchedulingMember,
  { from, to, teacherId }: CalendarQuery,
  { client }: { client?: PrismaClient } = {},
): Promise<CalendarLesson[]> {
  const allowed = teacherId
    ? can(member.actor, "lesson.view", { teacherId })
    : can(member.actor, "group.manage");
  if (!allowed) throw new SchedulingError("forbidden");

  const start = localToUtc(from, "00:00");
  const end = localToUtc(to, "00:00");
  const days = (end.getTime() - start.getTime()) / 86_400_000;
  if (!(days > 0) || days > MAX_CALENDAR_DAYS + 1) throw new SchedulingError("invalid_range");

  const lessons = await withOrg(
    member.organizationId,
    (tx) =>
      tx.lesson.findMany({
        where: {
          startsAt: { lt: end },
          endsAt: { gt: start },
          ...(teacherId ? { teacherId } : {}),
        },
        orderBy: { startsAt: "asc" },
        include: {
          teacher: { select: { displayName: true } },
          subject: { select: { name: true } },
          group: { select: { name: true } },
          _count: { select: { attendees: true } },
        },
      }),
    { client, userId: member.actor.userId },
  );

  return lessons.map((l) => ({
    id: l.id,
    title: l.group?.name ?? l.subject.name,
    teacherId: l.teacherId,
    teacherName: l.teacher.displayName,
    subjectName: l.subject.name,
    groupId: l.groupId,
    startsAt: l.startsAt,
    endsAt: l.endsAt,
    status: l.status,
    modality: l.modality,
    attendees: l._count.attendees,
  }));
}
