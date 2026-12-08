"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { BillingError } from "@/modules/billing/application/common";
import { createCheckout } from "@/modules/billing/application/payments";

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
