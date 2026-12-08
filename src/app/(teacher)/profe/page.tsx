import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { AttendanceForm } from "@/components/scheduling/attendance-form";
import { requireMember } from "@/lib/current-member";
import { formatTimeCL, formatWeekdayCL } from "@/lib/format";
import { type AttendanceLesson, teacherDay } from "@/modules/scheduling/application/attendance";

export const metadata: Metadata = { title: "Mis clases · Tiza" };

/** Cada página lee la sesión dentro de su propio Suspense (navegación instantánea). */
export default function TeacherHome() {
  return (
    <section className="flex flex-col gap-8">
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <TeacherHomeContent />
      </Suspense>
    </section>
  );
}

async function TeacherHomeContent() {
  const { actor, organization, user } = await requireMember(["teacher"]);
  if (!actor.teacherId) {
    return <p>Tu cuenta de profe aún no tiene ficha en este espacio.</p>;
  }
  await connection();
  const { today, pending } = await teacherDay({ organizationId: organization.id, actor });
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Hola, {user.name}</h1>
        <p className="text-muted-foreground">
          {today.length === 0
            ? "Hoy no tienes clases."
            : `Hoy tienes ${today.length} ${today.length === 1 ? "clase" : "clases"}.`}
        </p>
      </div>
      {today.length > 0 && <LessonList title="Mis clases de hoy" lessons={today} />}
      {pending.length > 0 && (
        <LessonList
          title="Por marcar de días anteriores"
          lessons={pending}
          note="Tienes hasta 48 h después de cada clase; luego solo la academia puede corregir."
        />
      )}
    </>
  );
}

function LessonList({
  title,
  lessons,
  note,
}: {
  title: string;
  lessons: AttendanceLesson[];
  note?: string;
}) {
  return (
    <section className="flex flex-col gap-4" aria-label={title}>
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">{title}</h2>
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </div>
      {lessons.map((l) => (
        <article key={l.id} className="flex flex-col gap-3 rounded-lg border p-4">
          <header className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-semibold">
              <Link href={`/profe/clases/${l.id}`} className="underline-offset-4 hover:underline">
                {l.title}
              </Link>
            </h3>
            <span className="text-sm text-muted-foreground first-letter:uppercase">
              {formatWeekdayCL(l.startsAt)}, {formatTimeCL(l.startsAt)}–{formatTimeCL(l.endsAt)} ·{" "}
              {l.modality === "online" ? "online" : "presencial"}
            </span>
          </header>
          {l.decision.allowed ? (
            <AttendanceForm lessonId={l.id} students={l.attendees} mode={l.decision.mode} />
          ) : (
            <p className="text-sm text-muted-foreground">
              {l.decision.reason === "not_started"
                ? `La asistencia se abre a las ${formatTimeCL(l.startsAt)}. Alumnos: ${l.attendees.map((a) => a.name).join(", ")}.`
                : "Ya no se puede marcar."}
            </p>
          )}
        </article>
      ))}
    </section>
  );
}
