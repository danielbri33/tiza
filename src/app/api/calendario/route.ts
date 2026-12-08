import { NextResponse } from "next/server";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { wallTimeCL } from "@/lib/format-wall";
import { SchedulingError } from "@/modules/scheduling/application/common";
import { listCalendar } from "@/modules/scheduling/application/calendar";

const querySchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  teacher: z.uuid().optional(),
});

/** Clases para FullCalendar. Las horas van como reloj de Santiago. */
export async function GET(request: Request) {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const parsed = querySchema.safeParse(params);
  if (!parsed.success)
    return NextResponse.json({ error: "Parámetros inválidos." }, { status: 400 });

  const { organization, actor } = await requireMember(["owner", "admin", "teacher"]);
  // Un profe que no indica profe ve el suyo.
  const teacherId =
    parsed.data.teacher ??
    (actor.roles.includes("owner") || actor.roles.includes("admin") ? undefined : actor.teacherId);

  try {
    const lessons = await listCalendar(
      { organizationId: organization.id, actor },
      { from: parsed.data.from, to: parsed.data.to, teacherId },
    );
    return NextResponse.json(
      lessons.map((l) => ({
        id: l.id,
        title: l.title,
        start: wallTimeCL(l.startsAt),
        end: wallTimeCL(l.endsAt),
        extendedProps: {
          teacherId: l.teacherId,
          teacherName: l.teacherName,
          subjectName: l.subjectName,
          status: l.status,
          modality: l.modality,
          attendees: l.attendees,
        },
      })),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    if (error instanceof SchedulingError) {
      const status = error.code === "forbidden" ? 403 : 400;
      return NextResponse.json({ error: error.message }, { status });
    }
    throw error;
  }
}
