import { format } from "date-fns";
import { es } from "date-fns/locale";
import { ChevronLeft, ChevronRight, FileDown } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { formatCLP } from "@/lib/format";
import { nextPeriod, parsePeriod } from "@/modules/billing/domain/monthly-charge";
import { currentPayrollPeriod, previousPeriod } from "@/modules/payroll/application/prepare";
import { payrollPeriodOverview, type RunStatus } from "@/modules/payroll/application/queries";

import { Adjustments } from "./adjustments";
import { Objections } from "./objections";
import { PrepareForm } from "./prepare-form";
import { RunActions } from "./run-actions";

export const metadata: Metadata = { title: "Liquidaciones · Tiza" };

const querySchema = z.object({
  mes: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
});

const STATUS_LABEL: Record<RunStatus, string> = {
  draft: "Borrador",
  in_review: "En revisión",
  approved: "Aprobada",
  paid: "Pagada",
};

function monthLabel(period: string): string {
  const { year, month } = parsePeriod(period);
  return format(new Date(year, month - 1, 1), "MMMM yyyy", { locale: es });
}

export default function PayrollPage({ searchParams }: PageProps<"/admin/liquidaciones">) {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Liquidaciones</h1>
        <p className="text-muted-foreground">
          El día 1 de cada mes se preparan solas las del mes anterior. Mientras estén en borrador
          puedes recalcularlas cuando cambie la asistencia.
        </p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/admin/liquidaciones">, "searchParams">) {
  const { organization, actor } = await requireMember(["owner", "admin"]);
  await connection();
  const current = currentPayrollPeriod(new Date());
  const query = querySchema.safeParse(await searchParams);
  const requested = query.success ? query.data.mes : undefined;
  const period = requested && requested <= current ? requested : previousPeriod(current);
  const overview = await payrollPeriodOverview({ organizationId: organization.id, actor }, period);
  const canGoNext = nextPeriod(period) <= current;
  const totals = overview.runs.reduce(
    (acc, r) => ({ gross: acc.gross + (r.gross ?? 0), net: acc.net + (r.net ?? 0) }),
    { gross: 0, net: 0 },
  );

  return (
    <>
      <nav aria-label="Elegir mes" className="flex items-center gap-2">
        <Link
          href={`/admin/liquidaciones?mes=${previousPeriod(period)}`}
          className="inline-flex size-10 items-center justify-center rounded-md border hover:bg-muted"
          aria-label={`Mes anterior: ${monthLabel(previousPeriod(period))}`}
        >
          <ChevronLeft className="size-4" aria-hidden />
        </Link>
        <p className="min-w-40 text-center font-medium capitalize" aria-live="polite">
          {monthLabel(period)}
        </p>
        {canGoNext ? (
          <Link
            href={`/admin/liquidaciones?mes=${nextPeriod(period)}`}
            className="inline-flex size-10 items-center justify-center rounded-md border hover:bg-muted"
            aria-label={`Mes siguiente: ${monthLabel(nextPeriod(period))}`}
          >
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        ) : (
          <span className="size-10" aria-hidden />
        )}
        {overview.status === "closed" && (
          <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
            Mes cerrado
          </span>
        )}
      </nav>

      {overview.runs.length > 0 && overview.runs.every((r) => r.status !== "draft") ? (
        <p className="text-sm text-muted-foreground">
          Todas las liquidaciones del mes ya salieron de borrador: ya no se recalculan.
        </p>
      ) : (
        <PrepareForm period={period} hasRuns={overview.runs.length > 0} />
      )}

      {overview.runs.length === 0 ? (
        <p className="text-sm text-muted-foreground">Todavía no hay liquidaciones de este mes.</p>
      ) : (
        <div className="flex flex-col gap-3">
          <a
            href={`/api/liquidaciones/csv?mes=${period}`}
            download
            className="inline-flex w-fit items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted"
          >
            <FileDown className="size-4" aria-hidden />
            Descargar CSV del mes
          </a>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <caption className="sr-only">Liquidaciones de {monthLabel(period)}</caption>
              <thead>
                <tr className="border-b text-left">
                  <th scope="col" className="p-3 font-medium">
                    Profe
                  </th>
                  <th scope="col" className="p-3 font-medium">
                    Estado
                  </th>
                  <th scope="col" className="p-3 text-right font-medium">
                    Clases
                  </th>
                  <th scope="col" className="p-3 text-right font-medium">
                    Bruto
                  </th>
                  <th scope="col" className="p-3 text-right font-medium">
                    Retención
                  </th>
                  <th scope="col" className="p-3 text-right font-medium">
                    Líquido
                  </th>
                  <th scope="col" className="p-3 text-right font-medium">
                    <span className="sr-only">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {overview.runs.map((r) => (
                  <tr key={r.id} className="border-b last:border-0">
                    <td className="p-3">
                      <Link
                        href={`/admin/liquidaciones/${r.id}`}
                        className="font-medium underline-offset-4 hover:underline"
                      >
                        {r.teacherName}
                      </Link>
                    </td>
                    <td className="p-3">{STATUS_LABEL[r.status]}</td>
                    <td className="p-3 text-right">{r.lines}</td>
                    <td className="p-3 text-right">
                      {r.gross === null ? "—" : formatCLP(r.gross)}
                    </td>
                    <td className="p-3 text-right">
                      {r.withholding === null ? "—" : formatCLP(r.withholding)}
                    </td>
                    <td className="p-3 text-right font-medium">
                      {r.net === null ? "—" : formatCLP(r.net)}
                    </td>
                    <td className="p-3 text-right">
                      <RunActions
                        runId={r.id}
                        status={r.status}
                        teacherName={r.teacherName}
                        isOwner={actor.roles.includes("owner")}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t">
                  <th scope="row" colSpan={3} className="p-3 text-left font-medium">
                    Total
                  </th>
                  <td className="p-3 text-right font-medium">{formatCLP(totals.gross)}</td>
                  <td className="p-3" />
                  <td className="p-3 text-right font-medium">{formatCLP(totals.net)}</td>
                  <td className="p-3" />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
      <Objections objections={overview.objections} />
      <Adjustments
        period={period}
        teachers={overview.teachers}
        adjustments={overview.adjustments}
      />
    </>
  );
}
