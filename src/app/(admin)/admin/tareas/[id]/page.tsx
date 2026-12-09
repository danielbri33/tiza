import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { AssignmentDetailView } from "@/components/tracking/assignment-detail";
import { findAssignmentDetail } from "@/components/tracking/find-assignment";
import { requireMember } from "@/lib/current-member";

export const metadata: Metadata = { title: "Tarea · Tiza" };

export default function AssignmentPage({ params }: PageProps<"/admin/tareas/[id]">) {
  return (
    <section className="flex flex-col gap-6">
      <Link
        href="/admin/grupos"
        className="text-sm text-muted-foreground underline-offset-4 hover:underline"
      >
        ← Grupos
      </Link>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content params={params} />
      </Suspense>
    </section>
  );
}

async function Content({ params }: Pick<PageProps<"/admin/tareas/[id]">, "params">) {
  const { id } = await params;
  const { organization, actor } = await requireMember(["owner", "admin"]);
  await connection();
  const detail = await findAssignmentDetail({ organizationId: organization.id, actor }, id);
  if (!detail) return <p>No encontramos esa tarea.</p>;
  return <AssignmentDetailView detail={detail} />;
}
