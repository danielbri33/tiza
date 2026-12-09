import { format } from "date-fns";
import { es } from "date-fns/locale";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { requireMember } from "@/lib/current-member";
import { formatCLP } from "@/lib/format";
import {
  amountOf,
  type DelinquencyRow,
  delinquencyPanel,
} from "@/modules/billing/application/delinquency";

export const metadata: Metadata = { title: "Morosidad · Tiza" };

const dueLabel = (iso: string) => format(new Date(`${iso}T12:00:00`), "d MMM", { locale: es });

export default function DelinquencyPage() {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Morosidad</h1>
        <p className="text-muted-foreground">
          Las familias reciben recordatorios 3 días antes del vencimiento, el mismo día y 7 días
          después.
        </p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { organization, actor } = await requireMember(["owner", "admin"]);
  await connection();
  const panel = await delinquencyPanel({ organizationId: organization.id, actor });

  return (
    <>
      <dl className="grid gap-3 sm:grid-cols-3">
        <Stat
          label="Vencido"
          value={formatCLP(panel.totals.overdue)}
          note={`${panel.overdue.length} alumnos`}
        />
        <Stat
          label="Por vencer"
          value={formatCLP(panel.totals.upcoming)}
          note={`${panel.upcoming.length} alumnos`}
        />
        <Stat label="Al día" value={String(panel.paidUpCount)} note="alumnos con cargos" />
      </dl>
      <Table
        title="Vencido"
        empty="Nadie tiene pagos vencidos."
        rows={panel.overdue}
        detail={(r) =>
          r.aging.status === "overdue" ? `${r.aging.daysOverdue} días de atraso` : ""
        }
      />
      <Table
        title="Por vencer"
        empty="No hay cargos por vencer."
        rows={panel.upcoming}
        detail={(r) =>
          r.aging.status === "upcoming" ? `vence el ${dueLabel(r.aging.nextDueOn)}` : ""
        }
      />
    </>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-2xl font-semibold">{value}</dd>
      <dd className="text-sm text-muted-foreground">{note}</dd>
    </div>
  );
}

function Table({
  title,
  empty,
  rows,
  detail,
}: {
  title: string;
  empty: string;
  rows: DelinquencyRow[];
  detail: (row: DelinquencyRow) => string;
}) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-medium">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <caption className="sr-only">{title}</caption>
            <thead>
              <tr className="border-b text-left">
                <th scope="col" className="p-3 font-medium">
                  Alumno/a
                </th>
                <th scope="col" className="p-3 font-medium">
                  Detalle
                </th>
                <th scope="col" className="p-3 text-right font-medium">
                  Monto
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.studentId} className="border-b last:border-0">
                  <td className="p-3">{r.name}</td>
                  <td className="p-3 text-muted-foreground">{detail(r)}</td>
                  <td className="p-3 text-right font-medium">{formatCLP(amountOf(r.aging))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
