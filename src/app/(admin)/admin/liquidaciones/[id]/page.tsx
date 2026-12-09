import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { z } from "zod";

import { PayrollDetailView } from "@/components/payroll/payroll-detail";
import { requireMember } from "@/lib/current-member";
import { findPayrollDetail } from "@/modules/payroll/application/queries";

import { RunActions } from "../run-actions";

export const metadata: Metadata = { title: "Liquidación · Tiza" };

export default function AdminPayrollPage({ params }: PageProps<"/admin/liquidaciones/[id]">) {
  return (
    <section className="flex flex-col gap-6">
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content params={params} />
      </Suspense>
    </section>
  );
}

async function Content({ params }: Pick<PageProps<"/admin/liquidaciones/[id]">, "params">) {
  const { organization, actor } = await requireMember(["owner", "admin"]);
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  await connection();
  const detail = await findPayrollDetail({ organizationId: organization.id, actor }, id.data);
  if (!detail) notFound();
  return (
    <>
      <Link
        href={`/admin/liquidaciones?mes=${detail.period}`}
        className="text-sm underline-offset-4 hover:underline"
      >
        ← Liquidaciones del mes
      </Link>
      <PayrollDetailView detail={detail} />
      <div className="flex justify-start">
        <RunActions
          runId={detail.id}
          status={detail.status}
          teacherName={detail.teacherName}
          isOwner={actor.roles.includes("owner")}
        />
      </div>
    </>
  );
}
