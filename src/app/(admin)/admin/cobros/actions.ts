"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { BillingError } from "@/modules/billing/application/common";
import { generateMonthlyCharges } from "@/modules/billing/application/monthly-charges";
import { sellPackage } from "@/modules/billing/application/sales";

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
