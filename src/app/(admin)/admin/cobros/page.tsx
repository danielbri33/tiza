import { format } from "date-fns";
import { es } from "date-fns/locale";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { requireMember } from "@/lib/current-member";
import { formatCLP } from "@/lib/format";
import { currentPeriod, listPeriodCharges } from "@/modules/billing/application/monthly-charges";
import { billingStudents, sellableProducts } from "@/modules/billing/application/sales";
import { pendingTransfers } from "@/modules/billing/application/transfers";
import { parsePeriod } from "@/modules/billing/domain/monthly-charge";

import { ChargeMonthForm } from "./charge-month-form";
import { SellPackageForm } from "./sell-package-form";
import { TransferReview } from "./transfer-review";

export const metadata: Metadata = { title: "Cobros · Tiza" };

const periodLabel = (period: string) => {
  const { year, month } = parsePeriod(period);
  return format(new Date(year, month - 1, 1), "MMMM yyyy", { locale: es });
};

const dueLabel = (iso: string) => format(new Date(`${iso}T12:00:00`), "d MMM", { locale: es });

export default function BillingAdminPage() {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Cobros</h1>
        <p className="text-muted-foreground">
          Los cargos del plan mensual se generan solos cada día de cobro. Si necesitas, puedes
          generarlos a mano: nunca se duplican.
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
  const period = currentPeriod(new Date());
  const label = periodLabel(period);
  const member = { organizationId: organization.id, actor };
  const charges = await listPeriodCharges(member, period);
  const students = await billingStudents(member);
  const { packages } = await sellableProducts(member, []);
  const total = charges.reduce((sum, c) => sum + c.amount, 0);
  const transfers = await pendingTransfers(member);

  return (
    <>
      <section
        aria-labelledby="transfers-title"
        className="flex flex-col gap-4 rounded-lg border p-4"
      >
        <div>
          <h2 id="transfers-title" className="font-medium">
            Transferencias por conciliar
          </h2>
          <p className="text-sm text-muted-foreground">
            {transfers.length === 0
              ? "No hay transferencias pendientes."
              : "Búscalas en la cartola del banco. Al conciliar se registra el pago."}
          </p>
        </div>
        {transfers.length > 0 && (
          <ul className="flex flex-col divide-y rounded-md border">
            {transfers.map((t) => (
              <li key={t.id} className="flex flex-col gap-3 p-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span>
                    <span className="block font-medium">{t.studentName}</span>
                    <span className="text-muted-foreground">
                      {t.payerName ? `Informó ${t.payerName} · ` : ""}
                      Transferida el {dueLabel(t.transferredOn)}
                      {t.reference && ` · ${t.reference}`}
                    </span>
                  </span>
                  <span className="font-medium">{formatCLP(t.amount)}</span>
                </div>
                <TransferReview
                  paymentId={t.id}
                  reportedAmount={formatCLP(t.amount).replace("$", "")}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex flex-col gap-4 rounded-lg border p-4">
        <div>
          <h2 className="font-medium first-letter:uppercase">Plan mensual · {label}</h2>
          <p className="text-sm text-muted-foreground">
            {charges.length === 0
              ? "Todavía no hay cargos de este mes."
              : `${charges.length} cargos por ${formatCLP(total)}.`}
          </p>
        </div>
        <ChargeMonthForm period={period} label={label.split(" ")[0] ?? label} />
      </div>

      <div className="flex flex-col gap-4 rounded-lg border p-4">
        <div>
          <h2 className="font-medium">Cargar un paquete</h2>
          <p className="text-sm text-muted-foreground">
            Queda el cargo por pagar y los minutos disponibles para reservar desde hoy.
          </p>
        </div>
        <SellPackageForm students={students} packages={packages} />
      </div>

      {charges.length > 0 && (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <caption className="sr-only">Cargos del plan mensual de {label}</caption>
            <thead className="bg-muted/50 text-left">
              <tr>
                <th scope="col" className="p-3 font-medium">
                  Alumno
                </th>
                <th scope="col" className="hidden p-3 font-medium sm:table-cell">
                  Detalle
                </th>
                <th scope="col" className="p-3 text-right font-medium">
                  Monto
                </th>
                <th scope="col" className="p-3 text-right font-medium">
                  Vence
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {charges.map((c) => (
                <tr key={c.id}>
                  <td className="p-3">{c.studentName}</td>
                  <td className="hidden p-3 text-muted-foreground sm:table-cell">
                    {c.description}
                  </td>
                  <td className="p-3 text-right tabular-nums">{formatCLP(c.amount)}</td>
                  <td className="p-3 text-right">{dueLabel(c.dueOn)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
