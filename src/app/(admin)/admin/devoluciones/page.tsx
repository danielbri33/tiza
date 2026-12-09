import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { requireMember } from "@/lib/current-member";
import { formatCLP, formatDateCL } from "@/lib/format";
import { listRefunds, refundablePayments } from "@/modules/billing/application/refunds";

import { RequestRefundForm, ReviewRefund } from "./refund-forms";

export const metadata: Metadata = { title: "Devoluciones · Tiza" };

const METHOD = { mercadopago: "Mercado Pago", transfer: "Transferencia" } as const;
const STATUS = {
  requested: "Pedida",
  approved: "Aprobada, falta registrar",
  completed: "Devuelta",
  rejected: "Rechazada",
} as const;
const plain = (amount: number) => formatCLP(amount).replace("$", "");

export default function RefundsPage() {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Devoluciones</h1>
        <p className="text-muted-foreground">
          Solo la dueña aprueba devoluciones. Si el pago fue por Mercado Pago, la plata vuelve por
          ahí; si fue por transferencia, hay que transferirla de vuelta.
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
  const member = { organizationId: organization.id, actor };
  const isOwner = actor.roles.includes("owner");
  const { pending, recent } = await listRefunds(member);
  const payments = (await refundablePayments(member)).filter((p) => p.remaining > 0);

  return (
    <>
      <section
        aria-labelledby="pending-title"
        className="flex flex-col gap-3 rounded-lg border p-4"
      >
        <h2 id="pending-title" className="font-medium">
          {isOwner ? "Por aprobar" : "Pedidas a la dueña"}
        </h2>
        {pending.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay devoluciones pendientes.</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-md border">
            {pending.map((r) => (
              <li key={r.id} className="flex flex-col gap-3 p-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span>
                    <span className="block font-medium">{r.studentName}</span>
                    <span className="text-muted-foreground">
                      {METHOD[r.method]} de {formatCLP(r.paymentAmount)} · pidió {r.requestedBy} ·{" "}
                      {STATUS[r.status]}
                    </span>
                    <span className="block">Motivo: {r.reason}</span>
                  </span>
                  <span className="font-medium">{formatCLP(r.amount)}</span>
                </div>
                {isOwner && <ReviewRefund refundId={r.id} retry={r.status === "approved"} />}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        aria-labelledby="payments-title"
        className="flex flex-col gap-3 rounded-lg border p-4"
      >
        <div>
          <h2 id="payments-title" className="font-medium">
            Pagos recientes
          </h2>
          <p className="text-sm text-muted-foreground">
            Se puede devolver el total o una parte de cada pago.
          </p>
        </div>
        {payments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay pagos para devolver.</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-md border">
            {payments.map((p) => (
              <li key={p.id} className="flex flex-col gap-2 p-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span>
                    <span className="block font-medium">{p.studentName}</span>
                    <span className="text-muted-foreground">
                      {METHOD[p.method]} · {formatDateCL(p.date)}
                      {p.remaining < p.amount && ` · quedan ${formatCLP(p.remaining)}`}
                    </span>
                  </span>
                  <span className="font-medium">{formatCLP(p.amount)}</span>
                </div>
                <RequestRefundForm
                  paymentId={p.id}
                  remaining={plain(p.remaining)}
                  isOwner={isOwner}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      {recent.length > 0 && (
        <section aria-labelledby="recent-title" className="flex flex-col gap-3">
          <h2 id="recent-title" className="font-medium">
            Últimas resueltas
          </h2>
          <ul className="flex flex-col divide-y rounded-md border text-sm">
            {recent.map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-2 p-3">
                <span>
                  <span className="block">
                    {r.studentName} · {STATUS[r.status]}
                  </span>
                  <span className="text-muted-foreground">{r.reason}</span>
                </span>
                <span className="font-medium">{formatCLP(r.amount)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
