import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { z } from "zod";

import { PayrollDetailView } from "@/components/payroll/payroll-detail";
import { requireMember } from "@/lib/current-member";
import { findPayrollDetail } from "@/modules/payroll/application/queries";

import { ObjectionForm } from "./objection-form";

export const metadata: Metadata = { title: "Liquidación · Tiza" };

export default function TeacherPayrollPage({ params }: PageProps<"/profe/liquidaciones/[id]">) {
  return (
    <section className="flex flex-col gap-6">
      <Link href="/profe/liquidaciones" className="text-sm underline-offset-4 hover:underline">
        ← Mis liquidaciones
      </Link>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content params={params} />
      </Suspense>
    </section>
  );
}

async function Content({ params }: Pick<PageProps<"/profe/liquidaciones/[id]">, "params">) {
  const { organization, actor } = await requireMember(["teacher"]);
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  await connection();
  const detail = await findPayrollDetail({ organizationId: organization.id, actor }, id.data);
  if (!detail) notFound();
  return (
    <>
      <PayrollDetailView detail={detail} />
      {detail.canObject && <ObjectionForm runId={detail.id} />}
    </>
  );
}
