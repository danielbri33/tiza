"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { parseCLPInput } from "@/lib/format";
import { addAdjustment, removeAdjustment } from "@/modules/payroll/application/adjustments";
import { answerObjection } from "@/modules/payroll/application/objections";
import { PayrollError } from "@/modules/payroll/application/common";
import { preparePayroll } from "@/modules/payroll/application/prepare";
import {
  approvePayroll,
  markPayrollPaid,
  returnToDraft,
  submitForReview,
} from "@/modules/payroll/application/workflow";

export type PayrollFormState =
  { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

/** Preparar o recalcular los borradores del mes. */
export async function preparePayrollAction(
  _prev: PayrollFormState,
  formData: FormData,
): Promise<PayrollFormState> {
  const period = periodSchema.safeParse(formData.get("period"));
  if (!period.success) return { status: "error", message: "Elige un mes válido." };
  const m = await requireMember(["owner", "admin"]);
  try {
    const result = await preparePayroll(
      { organizationId: m.organization.id, actor: m.actor },
      period.data,
    );
    revalidatePath("/admin/liquidaciones");
    const locked =
      result.locked > 0
        ? ` ${result.locked} ya estaban en revisión o aprobadas y no cambiaron.`
        : "";
    return {
      status: "ok",
      message:
        result.prepared === 0 && result.locked === 0
          ? "Ese mes no tiene clases para liquidar."
          : `${result.prepared} borradores listos.${locked}`,
    };
  } catch (error) {
    if (error instanceof PayrollError) return { status: "error", message: error.message };
    throw error;
  }
}

const runIdSchema = z.uuid();

async function runStep(
  fn: (m: Awaited<ReturnType<typeof payrollMember>>) => Promise<unknown>,
  ok: string,
): Promise<PayrollFormState> {
  const m = await payrollMember();
  try {
    await fn(m);
  } catch (error) {
    if (error instanceof PayrollError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath("/admin/liquidaciones", "layout");
  revalidatePath("/profe/liquidaciones", "layout");
  return { status: "ok", message: ok };
}

async function payrollMember() {
  const m = await requireMember(["owner", "admin"]);
  return { organizationId: m.organization.id, actor: m.actor };
}

export async function submitForReviewAction(
  _prev: PayrollFormState,
  formData: FormData,
): Promise<PayrollFormState> {
  const runId = runIdSchema.safeParse(formData.get("runId"));
  if (!runId.success) return { status: "error", message: "Liquidación inválida." };
  return runStep((m) => submitForReview(m, runId.data), "Enviada a revisión.");
}

export async function returnToDraftAction(
  _prev: PayrollFormState,
  formData: FormData,
): Promise<PayrollFormState> {
  const runId = runIdSchema.safeParse(formData.get("runId"));
  if (!runId.success) return { status: "error", message: "Liquidación inválida." };
  const reason = String(formData.get("reason") ?? "");
  return runStep((m) => returnToDraft(m, { runId: runId.data, reason }), "Devuelta a borrador.");
}

export async function approvePayrollAction(
  _prev: PayrollFormState,
  formData: FormData,
): Promise<PayrollFormState> {
  const runId = runIdSchema.safeParse(formData.get("runId"));
  if (!runId.success) return { status: "error", message: "Liquidación inválida." };
  return runStep((m) => approvePayroll(m, runId.data), "Aprobada.");
}

export async function markPaidAction(
  _prev: PayrollFormState,
  formData: FormData,
): Promise<PayrollFormState> {
  const runId = runIdSchema.safeParse(formData.get("runId"));
  if (!runId.success) return { status: "error", message: "Liquidación inválida." };
  return runStep((m) => markPayrollPaid(m, runId.data), "Marcada como pagada.");
}

/** Agregar un ajuste (suma o descuento) con motivo a la liquidación de un profe. */
export async function addAdjustmentAction(
  _prev: PayrollFormState,
  formData: FormData,
): Promise<PayrollFormState> {
  const teacherId = z.uuid().safeParse(formData.get("teacherId"));
  const period = periodSchema.safeParse(formData.get("period"));
  const sign = formData.get("sign") === "minus" ? -1 : 1;
  const amount = parseCLPInput(String(formData.get("amount") ?? ""));
  if (!teacherId.success) return { status: "error", message: "Elige un profe." };
  if (!period.success) return { status: "error", message: "Elige un mes válido." };
  if (amount === null) {
    return { status: "error", message: "Escribe el monto en pesos, sin decimales." };
  }
  const reason = String(formData.get("reason") ?? "");
  return runStep(
    (m) =>
      addAdjustment(m, {
        teacherId: teacherId.data,
        period: period.data,
        amount: sign * amount,
        reason,
      }),
    "Ajuste agregado y liquidación recalculada.",
  );
}

export async function removeAdjustmentAction(
  _prev: PayrollFormState,
  formData: FormData,
): Promise<PayrollFormState> {
  const adjustmentId = runIdSchema.safeParse(formData.get("adjustmentId"));
  if (!adjustmentId.success) return { status: "error", message: "Ajuste inválido." };
  return runStep((m) => removeAdjustment(m, adjustmentId.data), "Ajuste quitado.");
}

/** Responder una objeción del profe; con resolve=1 queda resuelta. */
export async function answerObjectionAction(
  _prev: PayrollFormState,
  formData: FormData,
): Promise<PayrollFormState> {
  const objectionId = runIdSchema.safeParse(formData.get("objectionId"));
  if (!objectionId.success) return { status: "error", message: "Objeción inválida." };
  const resolve = formData.get("resolve") === "1";
  const response = String(formData.get("response") ?? "");
  return runStep(
    (m) => answerObjection(m, { objectionId: objectionId.data, response, resolve }),
    resolve ? "Objeción resuelta." : "Respuesta enviada.",
  );
}
