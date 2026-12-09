"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { PayrollError } from "@/modules/payroll/application/common";
import { createObjection } from "@/modules/payroll/application/objections";

export type ObjectionFormState =
  { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

/** El profe objeta su liquidación. */
export async function createObjectionAction(
  _prev: ObjectionFormState,
  formData: FormData,
): Promise<ObjectionFormState> {
  const runId = z.uuid().safeParse(formData.get("runId"));
  if (!runId.success) return { status: "error", message: "Liquidación inválida." };
  const message = String(formData.get("message") ?? "");
  const m = await requireMember(["teacher"]);
  try {
    await createObjection(
      { organizationId: m.organization.id, actor: m.actor },
      { runId: runId.data, message },
    );
  } catch (error) {
    if (error instanceof PayrollError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath(`/profe/liquidaciones/${runId.data}`);
  revalidatePath("/admin/liquidaciones");
  return { status: "ok", message: "Objeción enviada. La academia te responderá aquí." };
}
