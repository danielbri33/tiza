import type { Metadata } from "next";
import Link from "next/link";

import { JoinLink } from "@/components/scheduling/meeting-link";
import { connection } from "next/server";
import { Suspense } from "react";

import { LESSON_STATUS_LABEL } from "@/components/scheduling/calendar-colors";
import { ATTENDANCE_LABEL } from "@/components/scheduling/lesson-text";
import { MakeupPicker } from "@/components/scheduling/makeup-picker";
import { requireMember } from "@/lib/current-member";
import { formatDateCL, formatTimeCL, formatWeekdayCL } from "@/lib/format";
import { listOpenMakeups, upcomingForFamily } from "@/modules/scheduling/application/lessons";
import { recentNotesForFamily } from "@/modules/tracking/application/notes";

export const metadata: Metadata = { title: "Clases · Tiza" };

export default function FamilyLessonsPage() {
  return (
    <section className="flex flex-col gap-8">
      <h1 className="text-2xl font-semibold">Clases</h1>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { organization, actor } = await requireMember(["guardian", "student"]);
  await connection();
  const member = { organizationId: organization.id, actor };
  const lessons = await upcomingForFamily(member);
  const makeups = await listOpenMakeups(member);
  const notes = await recentNotesForFamily(member);
  const many = new Set(lessons.map((l) => l.studentName)).size > 1;

  return (
    <>
      <section aria-labelledby="upcoming-title" className="flex flex-col gap-3">
        <h2 id="upcoming-title" className="text-lg font-semibold">
          Próximos 14 días
        </h2>
        {lessons.length === 0 ? (
          <p className="text-muted-foreground">No hay clases en los próximos días.</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border">
            {lessons.map((l) => {
              const note =
                l.status !== "scheduled"
                  ? LESSON_STATUS_LABEL[l.status]
                  : l.attendance !== "pending"
                    ? ATTENDANCE_LABEL[l.attendance]
                    : null;
              return (
                <li
                  key={`${l.id}-${l.studentName}`}
                  className="flex flex-wrap items-center gap-2 pr-3"
                >
                  <Link
                    href={`/familia/clases/${l.id}`}
                    className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 p-3 text-sm hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span>
                      <span className="block font-medium first-letter:uppercase">
                        {formatWeekdayCL(l.startsAt)}, {formatTimeCL(l.startsAt)}–
                        {formatTimeCL(l.endsAt)}
                      </span>
                      <span className="text-muted-foreground">
                        {l.title} · {l.teacherName}
                        {many && ` · ${l.studentName}`}
                      </span>
                    </span>
                    {note && <span className="text-muted-foreground">{note}</span>}
                  </Link>
                  {l.meeting.kind === "link" && l.meeting.state === "open" && (
                    <JoinLink url={l.meeting.url} />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="notes-title" className="flex flex-col gap-3">
        <h2 id="notes-title" className="text-lg font-semibold">
          Lo que se vio en clases
        </h2>
        {notes.length === 0 ? (
          <p className="text-muted-foreground">Aún no hay notas de clases del último mes.</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border">
            {notes.map((n) => (
              <li key={`${n.lessonId}-${n.studentName}`}>
                <Link
                  href={`/familia/clases/${n.lessonId}`}
                  className="flex flex-col gap-1 p-3 text-sm hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="text-muted-foreground">
                    {formatDateCL(n.startsAt)} · {n.title} · {n.teacherName}
                    {many && ` · ${n.studentName}`}
                  </span>
                  <span className="font-medium">{n.topic}</span>
                  <span>{n.summary}</span>
                  {n.publicNotes && <span className="text-muted-foreground">{n.publicNotes}</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="makeups-title" className="flex flex-col gap-3">
        <h2 id="makeups-title" className="text-lg font-semibold">
          Recuperaciones
        </h2>
        {makeups.length === 0 ? (
          <p className="text-muted-foreground">No hay recuperaciones pendientes.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {makeups.map((m) => (
              <li key={m.id} className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
                <span>
                  <span className="font-medium">{m.subjectName}</span>
                  {many || makeups.some((x) => x.studentId !== m.studentId)
                    ? ` · ${m.studentName}`
                    : ""}
                  <span className="block text-muted-foreground">
                    {m.reason === "teacher_cancelled" ? "El profe canceló" : "Cancelaste a tiempo"}{" "}
                    la clase del {formatDateCL(m.originStartsAt)} · vence el{" "}
                    {formatDateCL(new Date(`${m.expiresOn}T12:00:00Z`))}
                  </span>
                </span>
                <MakeupPicker makeupId={m.id} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
