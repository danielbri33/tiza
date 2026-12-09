import Link from "next/link";
import { connection } from "next/server";

import { requireMember } from "@/lib/current-member";
import { formatDateTimeCL, formatTimeCL, formatWeekdayCL } from "@/lib/format";
import type { Role } from "@/modules/identity/domain/permissions";
import { SchedulingError } from "@/modules/scheduling/application/common";
import { getLesson } from "@/modules/scheduling/application/lessons";

import { LessonNoteSection } from "@/components/tracking/lesson-note-section";

import { LESSON_STATUS_LABEL } from "./calendar-colors";
import { AttendanceForm } from "./attendance-form";
import { LessonPanel } from "./lesson-panel";
import { MeetingLinkSection } from "./meeting-link";
import { ATTENDANCE_LABEL, EVENT_LABEL } from "./lesson-text";

/** Detalle de una clase con sus acciones. Se usa en las tres áreas. */
export async function LessonView({
  lessonId,
  roles,
  back,
}: {
  lessonId: string;
  roles: readonly Role[];
  back: { href: string; label: string };
}) {
  const { organization, actor } = await requireMember(roles);
  await connection();
  let lesson;
  try {
    lesson = await getLesson({ organizationId: organization.id, actor }, lessonId);
  } catch (error) {
    if (error instanceof SchedulingError) return <p>No encontramos esa clase.</p>;
    throw error;
  }
  const studentNames = new Map(lesson.attendees.map((a) => [a.studentId, a.name]));

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <Link
          href={back.href}
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          ← {back.label}
        </Link>
        <h1 className="text-2xl font-semibold">{lesson.title}</h1>
        <p className="first-letter:uppercase">
          {formatWeekdayCL(lesson.startsAt)}, {formatTimeCL(lesson.startsAt)}–
          {formatTimeCL(lesson.endsAt)}
        </p>
        <p className="text-muted-foreground">
          {lesson.subjectName} · {lesson.teacherName} ·{" "}
          {lesson.modality === "online" ? "online" : "presencial"} ·{" "}
          {LESSON_STATUS_LABEL[lesson.status] ?? lesson.status}
        </p>
        {lesson.cancellationReason && (
          <p className="text-sm">Motivo: {lesson.cancellationReason}</p>
        )}
      </div>

      <MeetingLinkSection
        meeting={lesson.meeting}
        isTeacher={actor.teacherId === lesson.teacherId}
      />

      <LessonPanel
        lessonId={lesson.id}
        isGroup={lesson.groupId !== null}
        cancelAsTeacher={lesson.can.cancelAsTeacher}
        students={lesson.can.cancelForStudents
          .map((id) => ({ id, name: studentNames.get(id) ?? "" }))
          .sort((a, b) => a.name.localeCompare(b.name, "es"))}
        canReschedule={lesson.can.reschedule}
      />

      <section aria-labelledby="attendees-title" className="flex flex-col gap-3">
        <h2 id="attendees-title" className="text-lg font-semibold">
          {lesson.can.seesAll ? `Alumnos (${lesson.attendees.length})` : "Tu alumno/a"}
        </h2>
        {lesson.attendance.allowed && lesson.attendees.length > 0 ? (
          <AttendanceForm
            lessonId={lesson.id}
            students={lesson.attendees}
            mode={lesson.attendance.mode}
          />
        ) : lesson.attendees.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin alumnos.</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border">
            {lesson.attendees.map((a) => (
              <li key={a.studentId} className="flex justify-between gap-3 p-3 text-sm">
                <span>{a.name}</span>
                <span className="text-muted-foreground">{ATTENDANCE_LABEL[a.attendance]}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <LessonNoteSection member={{ organizationId: organization.id, actor }} lessonId={lesson.id} />

      {lesson.events.length > 0 && (
        <section aria-labelledby="history-title" className="flex flex-col gap-3">
          <h2 id="history-title" className="text-lg font-semibold">
            Historial
          </h2>
          <ol className="flex flex-col gap-2 text-sm">
            {lesson.events.map((e, i) => (
              <li key={i}>
                <span className="font-medium">{EVENT_LABEL[e.type] ?? e.type}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · {formatDateTimeCL(e.at)}
                  {e.actorName && ` · ${e.actorName}`}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
