"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { parseCLPInput } from "@/lib/format";
import { BillingError } from "@/modules/billing/application/common";
import { generateMonthlyCharges } from "@/modules/billing/application/monthly-charges";
import { sellPackage } from "@/modules/billing/application/sales";
import { reconcileTransfer, rejectTransfer } from "@/modules/billing/application/transfers";

export type ChargeFormState =
  { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export async function generateChargesAction(
  _prev: ChargeFormState,
  formData: FormData,
): Promise<ChargeFormState> {
  const parsed = z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .safeParse(formData.get("period"));
  if (!parsed.success) return { status: "error", message: "Período inválido." };

  const m = await requireMember(["owner", "admin"]);
  try {
    const result = await generateMonthlyCharges(
      { organizationId: m.organization.id, actor: m.actor },
      parsed.data,
    );
    revalidatePath("/admin/cobros");
    const parts = [plural(result.created, "cargo creado", "cargos creados")];
    if (result.alreadyCharged) {
      parts.push(plural(result.alreadyCharged, "ya estaba cobrado", "ya estaban cobrados"));
    }
    if (result.noLessons) {
      parts.push(plural(result.noLessons, "sin clases en el mes", "sin clases en el mes"));
    }
    return { status: "ok", message: `${parts.join(", ")}.` };
  } catch (error) {
    if (error instanceof BillingError) return { status: "error", message: error.message };
    throw error;
  }
}

export async function sellPackageAction(
  _prev: ChargeFormState,
  formData: FormData,
): Promise<ChargeFormState> {
  const parsed = z
    .object({ studentId: z.uuid("Elige al alumno/a."), planId: z.uuid("Elige un paquete.") })
    .safeParse({ studentId: formData.get("studentId"), planId: formData.get("planId") });
  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message ?? "Revisa los datos." };
  }
  const m = await requireMember(["owner", "admin"]);
  try {
    await sellPackage({ organizationId: m.organization.id, actor: m.actor }, parsed.data);
    revalidatePath("/admin/cobros");
    return { status: "ok", message: "Paquete cargado. Ya se puede usar para reservar." };
  } catch (error) {
    if (error instanceof BillingError) return { status: "error", message: error.message };
    throw error;
  }
}

function afterTransferReview() {
  revalidatePath("/admin/cobros");
  revalidatePath("/familia/pagos");
}

/** La academia encontró la transferencia en el banco: registra el monto que llegó. */
export async function reconcileTransferAction(
  _prev: ChargeFormState,
  formData: FormData,
): Promise<ChargeFormState> {
  const paymentId = z.uuid().safeParse(formData.get("paymentId"));
  const amount = parseCLPInput(String(formData.get("receivedAmount") ?? ""));
  if (!paymentId.success || amount === null) {
    return { status: "error", message: "Escribe el monto recibido en pesos, sin decimales." };
  }
  const m = await requireMember(["owner", "admin"]);
  try {
    await reconcileTransfer(
      { organizationId: m.organization.id, actor: m.actor },
      { paymentId: paymentId.data, receivedAmount: amount },
    );
  } catch (error) {
    if (error instanceof BillingError) return { status: "error", message: error.message };
    throw error;
  }
  afterTransferReview();
  return { status: "ok", message: "Transferencia conciliada." };
}

/** No apareció en el banco: se rechaza con un motivo que ve la familia. */
export async function rejectTransferAction(
  _prev: ChargeFormState,
  formData: FormData,
): Promise<ChargeFormState> {
  const paymentId = z.uuid().safeParse(formData.get("paymentId"));
  if (!paymentId.success) return { status: "error", message: "Transferencia inválida." };
  const m = await requireMember(["owner", "admin"]);
  try {
    await rejectTransfer(
      { organizationId: m.organization.id, actor: m.actor },
      { paymentId: paymentId.data, reason: String(formData.get("reason") ?? "") },
    );
  } catch (error) {
    if (error instanceof BillingError) return { status: "error", message: error.message };
    throw error;
  }
  afterTransferReview();
  return { status: "ok", message: "Transferencia rechazada." };
}
