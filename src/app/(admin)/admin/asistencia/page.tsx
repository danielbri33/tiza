import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { requireMember } from "@/lib/current-member";
import { formatTimeCL, formatWeekdayCL } from "@/lib/format";
import { unmarkedLessons } from "@/modules/scheduling/application/attendance";

export const metadata: Metadata = { title: "Asistencia · Tiza" };

export default function AttendanceAdminPage() {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Asistencia sin marcar</h1>
        <p className="text-muted-foreground">
          Clases de los últimos 30 días cuyo plazo para marcar ya venció. Ábrelas para corregir con
          un motivo.
        </p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { organization, actor } = await requireMember(["owner", "admin"]);
  await connection();
  const lessons = await unmarkedLessons({ organizationId: organization.id, actor });
  if (lessons.length === 0) return <p>Todo al día: no hay clases sin marcar.</p>;
  return (
    <ul className="flex flex-col divide-y rounded-lg border">
      {lessons.map((l) => (
        <li key={l.id}>
          <Link
            href={`/admin/clases/${l.id}`}
            className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span>
              <span className="block font-medium">{l.title}</span>
              <span className="block text-muted-foreground first-letter:uppercase">
                {formatWeekdayCL(l.startsAt)}, {formatTimeCL(l.startsAt)} · {l.teacherName}
              </span>
            </span>
            <span className="rounded-md bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
              {l.pendingCount} sin marcar
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
