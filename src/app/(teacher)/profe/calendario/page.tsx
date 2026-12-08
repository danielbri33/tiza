import type { Metadata } from "next";
import { Suspense } from "react";

import { CalendarView } from "@/components/scheduling/calendar-view";
import { requireMember } from "@/lib/current-member";

export const metadata: Metadata = { title: "Mi calendario · Tiza" };

export default function TeacherCalendarPage() {
  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Mi calendario</h1>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { actor } = await requireMember(["teacher"]);
  if (!actor.teacherId) return <p>Tu cuenta de profe aún no tiene ficha en este espacio.</p>;
  return <CalendarView teacherId={actor.teacherId} lessonBase="/profe/clases" />;
}
