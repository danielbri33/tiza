import { format } from "date-fns";
import { es } from "date-fns/locale";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { requireMember } from "@/lib/current-member";
import { formatCLP, formatDateCL, localDateKey } from "@/lib/format";
import { type FamilyAccount, familyBilling } from "@/modules/billing/application/statement";
import { transferInstructions } from "@/modules/billing/application/transfers";

import { PayBalanceForm } from "./pay-balance-form";
import { ReportTransferForm } from "./report-transfer-form";

export const metadata: Metadata = { title: "Pagos · Tiza" };

/** Fecha de calendario "YYYY-MM-DD" (sin hora): se lee al mediodía para no cambiar de día. */
const dueLabel = (iso: string) => format(new Date(`${iso}T12:00:00`), "d MMM yyyy", { locale: es });

const STATUS_LABEL: Record<string, string> = {
  approved: "Aprobado",
  pending: "Pendiente",
  pending_reconciliation: "Por conciliar",
  rejected: "Rechazado",
  refunded: "Devuelto",
  cancelled: "Anulado",
};

const METHOD_LABEL: Record<string, string> = {
  mercadopago: "Mercado Pago",
  transfer: "Transferencia",
};

export default function FamilyPaymentsPage() {
  return (
    <section className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Pagos</h1>
        <p className="text-muted-foreground">Saldo, cargos y pagos de cada pupilo.</p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { organization, actor } = await requireMember(["guardian", "student"]);
  await connection();
  const member = { organizationId: organization.id, actor };
  const { onlinePayments, accounts } = await familyBilling(member);
  const instructions = await transferInstructions(member);
  const today = localDateKey(new Date());

  if (accounts.length === 0) {
    return <p className="text-muted-foreground">No hay cuentas para mostrar.</p>;
  }
  return (
    <>
      {accounts.map((account) => (
        <Account
          key={account.studentId}
          account={account}
          onlinePayments={onlinePayments}
          instructions={instructions}
          today={today}
        />
      ))}
    </>
  );
}

function Account({
  account,
  onlinePayments,
  instructions,
  today,
}: {
  account: FamilyAccount;
  onlinePayments: boolean;
  instructions: string | null;
  today: string;
}) {
  const titleId = `account-${account.studentId}`;
  const { balance } = account;
  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4 rounded-lg border p-4">
      <div className="flex flex-col gap-1">
        <h2 id={titleId} className="text-lg font-semibold">
          {account.name}
        </h2>
        <p className="text-2xl font-semibold">
          {balance > 0 ? formatCLP(balance) : balance < 0 ? formatCLP(-balance) : formatCLP(0)}
        </p>
        <p className="text-sm text-muted-foreground">
          {balance > 0 ? "Saldo pendiente" : balance < 0 ? "Saldo a favor" : "Estás al día"}
        </p>
        <AgingLine account={account} />
      </div>
      {account.bookingBlocked && (
        <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm">
          Hay pagos vencidos: mientras no se paguen, no se pueden reservar clases nuevas.
        </p>
      )}

      {balance > 0 &&
        account.canPay &&
        (onlinePayments ? (
          <PayBalanceForm
            studentId={account.studentId}
            label={`Pagar ${formatCLP(balance)} con Mercado Pago`}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            La academia todavía no activa los pagos en línea.
          </p>
        ))}

      {account.canPay && (
        <ReportTransferForm
          studentId={account.studentId}
          today={today}
          instructions={instructions}
        />
      )}

      <div className="flex flex-col gap-2">
        <h3 className="font-medium">Últimos cargos</h3>
        {account.charges.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin cargos.</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-md border text-sm">
            {account.charges.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <span>
                  <span className="block">{c.description}</span>
                  <span className="text-muted-foreground">Vence el {dueLabel(c.dueOn)}</span>
                </span>
                <span className="font-medium">{formatCLP(c.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="font-medium">Últimos pagos</h3>
        {account.payments.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin pagos.</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-md border text-sm">
            {account.payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <span>
                  <span className="block">
                    {METHOD_LABEL[p.method] ?? p.method} ·{" "}
                    {p.transferredOn ? dueLabel(p.transferredOn) : formatDateCL(p.createdAt)}
                  </span>
                  <span className="text-muted-foreground">
                    {STATUS_LABEL[p.status] ?? p.status}
                    {p.reviewNote && `: ${p.reviewNote}`}
                  </span>
                </span>
                <span className="font-medium">{formatCLP(p.amount)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** Morosidad (SPEC): al día, por vencer o vencido con los días de atraso. */
function AgingLine({ account }: { account: FamilyAccount }) {
  const { aging } = account;
  if (aging.status === "paid_up") return null;
  if (aging.status === "upcoming") {
    return (
      <p className="text-sm">
        Por vencer: {formatCLP(aging.pendingAmount)} el {dueLabel(aging.nextDueOn)}.
      </p>
    );
  }
  return (
    <p className="text-sm font-medium text-destructive">
      Vencido: {formatCLP(aging.overdueAmount)}, con {aging.daysOverdue}{" "}
      {aging.daysOverdue === 1 ? "día" : "días"} de atraso.
    </p>
  );
}
