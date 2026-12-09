import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { findProgress } from "@/components/tracking/find-progress";
import { ProgressView } from "@/components/tracking/progress-view";
import { requireMember } from "@/lib/current-member";

export const metadata: Metadata = { title: "Progreso · Tiza" };

export default function StudentProgressPage({ params }: PageProps<"/profe/progreso/[studentId]">) {
  return (
    <section className="flex flex-col gap-6">
      <Link
        href="/profe/progreso"
        className="text-sm text-muted-foreground underline-offset-4 hover:underline"
      >
        ← Progreso
      </Link>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content params={params} />
      </Suspense>
    </section>
  );
}

async function Content({ params }: Pick<PageProps<"/profe/progreso/[studentId]">, "params">) {
  const { studentId } = await params;
  const { organization, actor } = await requireMember(["teacher"]);
  await connection();
  const report = await findProgress({ organizationId: organization.id, actor }, studentId);
  if (!report) return <p>No encontramos ese alumno.</p>;
  return (
    <>
      <h1 className="text-2xl font-semibold">Progreso de {report.student.name}</h1>
      <ProgressView report={report} showName={false} />
    </>
  );
}
