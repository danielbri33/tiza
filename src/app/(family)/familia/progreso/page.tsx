import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { findProgress } from "@/components/tracking/find-progress";
import { ProgressView } from "@/components/tracking/progress-view";
import { requireMember } from "@/lib/current-member";
import { familyStudentIds } from "@/modules/tracking/application/common";

export const metadata: Metadata = { title: "Progreso · Tiza" };

export default function FamilyProgressPage() {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Progreso</h1>
        <p className="text-muted-foreground">
          Asistencia, notas, tareas y temas de los últimos 6 meses.
        </p>
      </div>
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
  const ids = [...new Set(familyStudentIds(actor))];
  const reports = (await Promise.all(ids.map((id) => findProgress(member, id)))).filter(
    (r) => r !== null,
  );
  if (reports.length === 0) {
    return <p className="text-muted-foreground">No hay alumnos asociados a tu cuenta.</p>;
  }
  return (
    <div className="flex flex-col gap-12">
      {reports.map((r) => (
        <ProgressView key={r.student.id} report={r} showName={reports.length > 1} />
      ))}
    </div>
  );
}
