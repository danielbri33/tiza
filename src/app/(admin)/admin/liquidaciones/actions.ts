"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { PayrollError } from "@/modules/payroll/application/common";
import { preparePayroll } from "@/modules/payroll/application/prepare";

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
