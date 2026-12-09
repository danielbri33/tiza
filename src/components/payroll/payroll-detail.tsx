import { FileDown } from "lucide-react";

import { formatCLP, formatDateCL, formatDateTimeCL, formatTimeCL } from "@/lib/format";
import type { PayrollDetail } from "@/modules/payroll/application/queries";

import { monthLabel, percentFromBp, RULE_LABEL, RUN_STATUS_LABEL } from "./labels";

const OBJECTION_LABEL = { open: "Abierta", answered: "Respondida", resolved: "Resuelta" } as const;

/** Detalle de una liquidación: totales, clase por clase, ajustes y objeciones. */
export function PayrollDetailView({ detail }: { detail: PayrollDetail }) {
  const linesTotal = detail.lines.reduce((sum, l) => sum + l.amount, 0);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">
          Liquidación de <span className="capitalize">{monthLabel(detail.period)}</span>
        </h1>
        <p className="text-muted-foreground">
          {detail.teacherName} · {RUN_STATUS_LABEL[detail.status]}
          {detail.approvedAt && ` · aprobada el ${formatDateCL(detail.approvedAt)}`}
          {detail.paidAt && ` · pagada el ${formatDateCL(detail.paidAt)}`}
        </p>
        <a
          href={`/api/liquidaciones/${detail.id}/pdf`}
          download
          className="mt-2 inline-flex w-fit items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted"
        >
          <FileDown className="size-4" aria-hidden />
          Descargar PDF
        </a>
      </div>

      <dl className="grid gap-3 sm:grid-cols-3">
        <Stat label="Bruto" value={detail.gross} />
        <Stat
          label={`Retención (${percentFromBp(detail.withholdingRateBp)})`}
          value={detail.withholding}
        />
        <Stat label="Líquido" value={detail.net} strong />
      </dl>

      <section className="flex flex-col gap-3" aria-labelledby="lines-title">
        <h2 id="lines-title" className="font-medium">
          Clases ({detail.lines.length})
        </h2>
        {detail.lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay clases pagadas este mes.</p>
        ) : (
          <>
            {/* En el celular, una tarjeta por clase; en pantallas anchas, tabla. */}
            <ul className="flex flex-col divide-y rounded-lg border sm:hidden">
              {detail.lines.map((l) => (
                <li key={l.lessonId} className="flex justify-between gap-3 p-3 text-sm">
                  <div className="flex flex-col">
                    <span className="font-medium">
                      {formatDateCL(l.startsAt)} · {formatTimeCL(l.startsAt)}
                    </span>
                    <span className="text-muted-foreground">
                      {l.group ?? l.subject} · {l.minutes} min · {RULE_LABEL[l.rule]}
                    </span>
                  </div>
                  <span className="font-medium">{formatCLP(l.amount)}</span>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto rounded-lg border sm:block">
              <table className="w-full text-sm">
                <caption className="sr-only">Clases liquidadas</caption>
                <thead>
                  <tr className="border-b text-left">
                    <th scope="col" className="p-3 font-medium">
                      Fecha
                    </th>
                    <th scope="col" className="p-3 font-medium">
                      Clase
                    </th>
                    <th scope="col" className="p-3 font-medium">
                      Regla
                    </th>
                    <th scope="col" className="p-3 text-right font-medium">
                      Minutos
                    </th>
                    <th scope="col" className="p-3 text-right font-medium">
                      Tarifa/hora
                    </th>
                    <th scope="col" className="p-3 text-right font-medium">
                      Monto
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {detail.lines.map((l) => (
                    <tr key={l.lessonId} className="border-b last:border-0">
                      <td className="p-3">
                        {formatDateCL(l.startsAt)} · {formatTimeCL(l.startsAt)}
                      </td>
                      <td className="p-3">{l.group ?? l.subject}</td>
                      <td className="p-3">{RULE_LABEL[l.rule]}</td>
                      <td className="p-3 text-right">{l.minutes}</td>
                      <td className="p-3 text-right">{formatCLP(l.hourlyRate)}</td>
                      <td className="p-3 text-right">{formatCLP(l.amount)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t">
                    <th scope="row" colSpan={5} className="p-3 text-left font-medium">
                      Total clases
                    </th>
                    <td className="p-3 text-right font-medium">{formatCLP(linesTotal)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
      </section>

      {detail.adjustments.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="adj-title">
          <h2 id="adj-title" className="font-medium">
            Ajustes
          </h2>
          <ul className="flex flex-col divide-y rounded-lg border">
            {detail.adjustments.map((a) => (
              <li key={a.id} className="flex justify-between gap-3 p-3 text-sm">
                <span>{a.reason}</span>
                <span className="font-medium">
                  {a.amount > 0 ? "+" : "−"}
                  {formatCLP(Math.abs(a.amount))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {detail.objections.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="obj-title">
          <h2 id="obj-title" className="font-medium">
            Objeciones
          </h2>
          <ul className="flex flex-col divide-y rounded-lg border">
            {detail.objections.map((o) => (
              <li key={o.id} className="flex flex-col gap-1 p-3 text-sm">
                <span className="text-muted-foreground">
                  {OBJECTION_LABEL[o.status]} · {formatDateTimeCL(o.createdAt)}
                </span>
                <p>{o.message}</p>
                {o.response && (
                  <p className="border-l-2 pl-3 text-muted-foreground">Respuesta: {o.response}</p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Stat({ label, value, strong }: { label: string; value: number | null; strong?: boolean }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className={strong ? "text-2xl font-semibold" : "text-xl font-medium"}>
        {value === null ? "—" : formatCLP(value)}
      </dd>
    </div>
  );
}
