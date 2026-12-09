import { FileDown } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { monthLabel } from "@/components/payroll/labels";
import { requireMember } from "@/lib/current-member";
import { formatDateCL } from "@/lib/format";
import { familyReports } from "@/modules/tracking/application/monthly-reports";

export const metadata: Metadata = { title: "Reportes · Tiza" };

export default function FamilyReportsPage() {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Reportes mensuales</h1>
        <p className="text-muted-foreground">
          Cada mes, el día 2, llega por correo el reporte del mes anterior: asistencia, temas,
          notas, comentarios de los profes y estado de pago.
        </p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { organization, actor } = await requireMember(["guardian"]);
  await connection();
  const reports = await familyReports({ organizationId: organization.id, actor });
  if (reports.length === 0) {
    return <p className="text-muted-foreground">Todavía no hay reportes.</p>;
  }
  const many = new Set(reports.map((r) => r.studentId)).size > 1;
  return (
    <ul className="flex flex-col divide-y rounded-lg border">
      {reports.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="flex flex-col">
            <span className="font-medium capitalize">{monthLabel(r.period)}</span>
            <span className="text-sm text-muted-foreground">
              {many ? `${r.studentName} · ` : ""}
              {r.sentAt
                ? `Enviado el ${formatDateCL(r.sentAt)}`
                : `Generado el ${formatDateCL(r.createdAt)}`}
            </span>
          </div>
          {r.hasPdf ? (
            <a
              href={`/api/reportes/${r.id}`}
              className="inline-flex min-h-10 items-center gap-2 rounded-md border px-3 text-sm font-medium hover:bg-muted"
            >
              <FileDown className="size-4" aria-hidden />
              Descargar PDF
              <span className="sr-only">
                {" "}
                de {monthLabel(r.period)}
                {many ? `, ${r.studentName}` : ""}
              </span>
            </a>
          ) : (
            <span className="text-sm text-muted-foreground">PDF en preparación</span>
          )}
        </li>
      ))}
    </ul>
  );
}
