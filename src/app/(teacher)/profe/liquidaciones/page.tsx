import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { monthLabel, RUN_STATUS_LABEL } from "@/components/payroll/labels";
import { requireMember } from "@/lib/current-member";
import { formatCLP } from "@/lib/format";
import { teacherPayrolls } from "@/modules/payroll/application/queries";

export const metadata: Metadata = { title: "Mis liquidaciones · Tiza" };

export default function TeacherPayrollsPage() {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Mis liquidaciones</h1>
        <p className="text-muted-foreground">
          Las ves desde que la academia las envía a revisión. Entra a cada una para ver el detalle
          clase por clase.
        </p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { organization, actor } = await requireMember(["teacher"]);
  if (!actor.teacherId) {
    return <p>Tu cuenta de profe aún no tiene ficha en este espacio.</p>;
  }
  await connection();
  const rows = await teacherPayrolls({ organizationId: organization.id, actor });
  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">Todavía no tienes liquidaciones.</p>;
  }
  return (
    <ul className="flex flex-col divide-y rounded-lg border">
      {rows.map((r) => (
        <li key={r.id}>
          <Link
            href={`/profe/liquidaciones/${r.id}`}
            className="flex items-center justify-between gap-3 p-4 hover:bg-muted"
          >
            <span className="flex flex-col">
              <span className="font-medium capitalize">{monthLabel(r.period)}</span>
              <span className="text-sm text-muted-foreground">
                {RUN_STATUS_LABEL[r.status]}
                {r.openObjections > 0 && ` · ${r.openObjections} objeción abierta`}
              </span>
            </span>
            <span className="text-right">
              <span className="block font-semibold">{formatCLP(r.net)}</span>
              <span className="block text-sm text-muted-foreground">líquido</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
