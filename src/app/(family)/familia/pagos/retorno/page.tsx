import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { z } from "zod";

import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/lib/current-member";
import { formatCLP } from "@/lib/format";
import { BillingError } from "@/modules/billing/application/common";
import { confirmReturnedPayment, type ReturnStatus } from "@/modules/billing/application/payments";

export const metadata: Metadata = { title: "Resultado del pago · Tiza" };

/** Mercado Pago vuelve con ?payment_id=… (o collection_id) y otros datos que no usamos. */
const querySchema = z.object({
  payment_id: z
    .string()
    .regex(/^\d{1,30}$/)
    .optional(),
  collection_id: z
    .string()
    .regex(/^\d{1,30}$/)
    .optional(),
});

export default function PaymentReturnPage({ searchParams }: PageProps<"/familia/pagos/retorno">) {
  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Resultado del pago</h1>
      <Suspense fallback={<p className="text-muted-foreground">Revisando el pago…</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function Content({
  searchParams,
}: Pick<PageProps<"/familia/pagos/retorno">, "searchParams">) {
  const { organization, actor } = await requireMember(["guardian", "student"]);
  const query = querySchema.safeParse(await searchParams);
  const paymentId = query.success ? (query.data.payment_id ?? query.data.collection_id) : undefined;

  let status: ReturnStatus = { state: "unknown" };
  if (paymentId) {
    try {
      status = await confirmReturnedPayment({ organizationId: organization.id, actor }, paymentId);
    } catch (error) {
      if (!(error instanceof BillingError)) throw error;
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p role="status" className="text-lg">
        {message(status)}
      </p>
      <div>
        <Link href="/familia/pagos" className={buttonVariants()}>
          Volver a Pagos
        </Link>
      </div>
    </div>
  );
}

function message(status: ReturnStatus): string {
  switch (status.state) {
    case "approved":
      if (status.booking === "booked") {
        return `¡Listo! Recibimos tu pago de ${formatCLP(status.amount)} y la clase quedó reservada.`;
      }
      if (status.booking === "unapplied") {
        return `Recibimos tu pago de ${formatCLP(status.amount)}, pero el horario ya no estaba disponible. El monto quedó como saldo a favor y la academia te contactará.`;
      }
      return `¡Listo! Recibimos tu pago de ${formatCLP(status.amount)}.`;
    case "pending":
      return "Tu pago está en proceso. Lo verás reflejado apenas Mercado Pago lo confirme.";
    case "rejected":
      return "El pago no se completó. No se hizo ningún cobro; puedes intentarlo de nuevo.";
    case "unknown":
      return "No pudimos encontrar este pago. Si pagaste, se verá reflejado en unos minutos.";
  }
}
