"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { parseCLPInput } from "@/lib/format";
import { BillingError } from "@/modules/billing/application/common";
import {
  approveRefund,
  refundNow,
  rejectRefund,
  requestRefund,
} from "@/modules/billing/application/refunds";

export type RefundFormState =
  { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

async function member() {
  const m = await requireMember(["owner", "admin"]);
  return { organizationId: m.organization.id, actor: m.actor };
}

async function run(fn: () => Promise<unknown>, ok: string): Promise<RefundFormState> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof BillingError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath("/admin/devoluciones");
  revalidatePath("/familia/pagos");
  return { status: "ok", message: ok };
}

/** Pedir la devolución (admin) o devolver directamente (dueña). */
export async function requestRefundAction(
  _prev: RefundFormState,
  formData: FormData,
): Promise<RefundFormState> {
  const paymentId = z.uuid().safeParse(formData.get("paymentId"));
  const amount = parseCLPInput(String(formData.get("amount") ?? ""));
  const reason = String(formData.get("reason") ?? "");
  if (!paymentId.success || amount === null) {
    return { status: "error", message: "Escribe el monto en pesos, sin decimales." };
  }
  const m = await member();
  const isOwner = m.actor.roles.includes("owner");
  const input = { paymentId: paymentId.data, amount, reason };
  return isOwner
    ? run(() => refundNow(m, input), "Devolución hecha.")
    : run(() => requestRefund(m, input), "Devolución pedida. La dueña debe aprobarla.");
}

export async function approveRefundAction(
  _prev: RefundFormState,
  formData: FormData,
): Promise<RefundFormState> {
  const refundId = z.uuid().safeParse(formData.get("refundId"));
  if (!refundId.success) return { status: "error", message: "Devolución inválida." };
  const m = await member();
  return run(() => approveRefund(m, refundId.data), "Devolución aprobada y registrada.");
}

export async function rejectRefundAction(
  _prev: RefundFormState,
  formData: FormData,
): Promise<RefundFormState> {
  const refundId = z.uuid().safeParse(formData.get("refundId"));
  if (!refundId.success) return { status: "error", message: "Devolución inválida." };
  const m = await member();
  return run(
    () =>
      rejectRefund(m, { refundId: refundId.data, reason: String(formData.get("reason") ?? "") }),
    "Devolución rechazada.",
  );
}
