import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { requireMember } from "@/lib/current-member";
import { teacherProgressStudents } from "@/modules/tracking/application/progress";

export const metadata: Metadata = { title: "Progreso · Tiza" };

export default function TeacherProgressPage() {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Progreso</h1>
        <p className="text-muted-foreground">Elige un alumno para ver sus últimos 6 meses.</p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { organization, actor } = await requireMember(["teacher"]);
  await connection();
  const students = await teacherProgressStudents({ organizationId: organization.id, actor });
  if (students.length === 0) {
    return <p className="text-sm text-muted-foreground">Todavía no tienes alumnos.</p>;
  }
  return (
    <ul className="flex flex-col divide-y rounded-lg border">
      {students.map((s) => (
        <li key={s.id}>
          <Link
            href={`/profe/progreso/${s.id}`}
            className="block p-3 text-sm font-medium hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring"
          >
            {s.name}
          </Link>
        </li>
      ))}
    </ul>
  );
}
