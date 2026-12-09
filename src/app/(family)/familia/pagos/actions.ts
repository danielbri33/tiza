"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { parseCLPInput } from "@/lib/format";
import { BillingError } from "@/modules/billing/application/common";
import { createCheckout } from "@/modules/billing/application/payments";
import { reportTransfer } from "@/modules/billing/application/transfers";

export type PayFormState = { status: "idle" } | { status: "error"; message: string };

const paySchema = z.object({ studentId: z.uuid() });

/** Crea el enlace de Mercado Pago por el saldo del alumno y lleva a la familia a pagar. */
export async function payBalanceAction(
  _prev: PayFormState,
  formData: FormData,
): Promise<PayFormState> {
  const parsed = paySchema.safeParse({ studentId: formData.get("studentId") });
  if (!parsed.success) return { status: "error", message: "No encontramos al alumno." };

  const m = await requireMember(["guardian", "student"]);
  let checkoutUrl: string;
  try {
    ({ checkoutUrl } = await createCheckout(
      { organizationId: m.organization.id, actor: m.actor },
      { kind: "balance", studentId: parsed.data.studentId },
    ));
  } catch (error) {
    if (error instanceof BillingError) return { status: "error", message: error.message };
    throw error;
  }
  // Fuera del try: redirect() lanza una señal que Next.js debe recibir.
  redirect(checkoutUrl);
}

export type TransferFormState =
  { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

const transferSchema = z.object({
  studentId: z.uuid(),
  amount: z.string().transform((text, ctx) => {
    const amount = parseCLPInput(text);
    if (amount === null) {
      ctx.addIssue({ code: "custom", message: "Escribe el monto en pesos, sin decimales." });
      return z.NEVER;
    }
    return amount;
  }),
  transferredOn: z.iso.date("Elige la fecha de la transferencia."),
  reference: z.string().max(120, "Máximo 120 caracteres.").optional(),
});

/** La familia informa una transferencia; queda por conciliar. */
export async function reportTransferAction(
  _prev: TransferFormState,
  formData: FormData,
): Promise<TransferFormState> {
  const parsed = transferSchema.safeParse({
    studentId: formData.get("studentId"),
    amount: formData.get("amount") ?? "",
    transferredOn: formData.get("transferredOn"),
    reference: formData.get("reference") || undefined,
  });
  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message ?? "Revisa los datos." };
  }
  const m = await requireMember(["guardian", "student"]);
  try {
    await reportTransfer({ organizationId: m.organization.id, actor: m.actor }, parsed.data);
  } catch (error) {
    if (error instanceof BillingError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath("/familia/pagos");
  revalidatePath("/admin/cobros");
  return {
    status: "ok",
    message: "Listo. La academia revisará la transferencia y la verás reflejada al conciliarla.",
  };
}
