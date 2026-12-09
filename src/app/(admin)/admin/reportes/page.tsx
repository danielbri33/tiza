import { ChevronLeft, ChevronRight, FileDown } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { z } from "zod";

import { monthLabel } from "@/components/payroll/labels";
import { REPORT_STATUS_LABEL } from "@/components/tracking/report-labels";
import { requireMember } from "@/lib/current-member";
import { formatDateCL } from "@/lib/format";
import { nextPeriod } from "@/modules/billing/domain/monthly-charge";
import { previousPeriod, reportsForPeriod } from "@/modules/tracking/application/monthly-reports";

import { GenerateForm } from "./generate-form";

export const metadata: Metadata = { title: "Reportes mensuales · Tiza" };

const querySchema = z.object({
  mes: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
});

const before = (period: string) => previousPeriod(new Date(`${period}-15T12:00:00Z`));

export default function AdminReportsPage({ searchParams }: PageProps<"/admin/reportes">) {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Reportes mensuales</h1>
        <p className="text-muted-foreground">
          El día 2 de cada mes se genera solo el reporte del mes anterior para cada alumno con
          clases o tareas, y se envía a sus apoderados. Los reportes no se modifican.
        </p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/admin/reportes">, "searchParams">) {
  const { organization, actor } = await requireMember(["owner", "admin"]);
  await connection();
  const last = previousPeriod(new Date());
  const query = querySchema.safeParse(await searchParams);
  const requested = query.success ? query.data.mes : undefined;
  const period = requested && requested <= last ? requested : last;
  const reports = await reportsForPeriod({ organizationId: organization.id, actor }, period);
  const canGoNext = nextPeriod(period) <= last;
  const linkClass =
    "inline-flex size-10 items-center justify-center rounded-md border hover:bg-muted";

  return (
    <>
      <nav aria-label="Elegir mes" className="flex items-center gap-2">
        <Link
          href={`/admin/reportes?mes=${before(period)}`}
          className={linkClass}
          aria-label={`Mes anterior: ${monthLabel(before(period))}`}
        >
          <ChevronLeft className="size-4" aria-hidden />
        </Link>
        <p className="min-w-40 text-center font-medium capitalize" aria-live="polite">
          {monthLabel(period)}
        </p>
        {canGoNext ? (
          <Link
            href={`/admin/reportes?mes=${nextPeriod(period)}`}
            className={linkClass}
            aria-label={`Mes siguiente: ${monthLabel(nextPeriod(period))}`}
          >
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        ) : (
          <span className="size-10" aria-hidden />
        )}
      </nav>

      <GenerateForm period={period} />

      {reports.length === 0 ? (
        <p className="text-sm text-muted-foreground">Todavía no hay reportes de este mes.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <caption className="sr-only">Reportes de {monthLabel(period)}</caption>
            <thead>
              <tr className="border-b text-left">
                <th scope="col" className="p-3 font-medium">
                  Alumno
                </th>
                <th scope="col" className="p-3 font-medium">
                  Estado
                </th>
                <th scope="col" className="p-3 font-medium">
                  Fecha
                </th>
                <th scope="col" className="p-3 text-right font-medium">
                  <span className="sr-only">PDF</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {reports.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="p-3 font-medium">{r.studentName}</td>
                  <td className="p-3">{REPORT_STATUS_LABEL[r.status]}</td>
                  <td className="p-3">{formatDateCL(r.sentAt ?? r.createdAt)}</td>
                  <td className="p-3 text-right">
                    {r.hasPdf && (
                      <a
                        href={`/api/reportes/${r.id}`}
                        className="inline-flex min-h-10 items-center gap-2 rounded-md px-2 font-medium underline-offset-4 hover:underline"
                      >
                        <FileDown className="size-4" aria-hidden />
                        PDF<span className="sr-only"> de {r.studentName}</span>
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
