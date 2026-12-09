"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { BillingError } from "@/modules/billing/application/common";
import {
  saveBookingBlockSetting,
  saveMercadoPagoCredentials,
} from "@/modules/billing/application/payment-settings";

export type CredentialsFormState =
  { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

const schema = z.object({
  accessToken: z
    .string()
    .trim()
    .min(20, "Pega el Access Token completo.")
    .regex(/^(APP_USR|TEST)-/, "El Access Token empieza con APP_USR- o TEST-."),
  webhookSecret: z.string().trim().min(16, "Pega la clave secreta de Webhooks completa."),
  liveMode: z.boolean(),
});

export async function saveCredentialsAction(
  _prev: CredentialsFormState,
  formData: FormData,
): Promise<CredentialsFormState> {
  const parsed = schema.safeParse({
    accessToken: formData.get("accessToken") ?? "",
    webhookSecret: formData.get("webhookSecret") ?? "",
    liveMode: formData.get("liveMode") === "on",
  });
  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message ?? "Revisa los datos." };
  }
  const m = await requireMember(["owner"]);
  try {
    await saveMercadoPagoCredentials(
      { organizationId: m.organization.id, actor: m.actor },
      parsed.data,
    );
    revalidatePath("/dueno/pagos");
    return { status: "ok", message: "Credenciales guardadas (cifradas)." };
  } catch (error) {
    if (error instanceof BillingError) return { status: "error", message: error.message };
    throw error;
  }
}

/** Activa o desactiva el bloqueo de reservas por deuda vencida. */
export async function saveBookingBlockAction(
  _prev: CredentialsFormState,
  formData: FormData,
): Promise<CredentialsFormState> {
  const enabled = formData.get("enabled") === "on";
  const days = z.coerce.number().int().safeParse(formData.get("days"));
  if (enabled && !days.success) {
    return { status: "error", message: "Escribe un número de días entre 1 y 365." };
  }
  const m = await requireMember(["owner"]);
  try {
    await saveBookingBlockSetting(
      { organizationId: m.organization.id, actor: m.actor },
      enabled && days.success ? days.data : null,
    );
  } catch (error) {
    if (error instanceof BillingError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath("/dueno/pagos");
  return {
    status: "ok",
    message: enabled ? "Bloqueo de reservas guardado." : "Bloqueo de reservas desactivado.",
  };
}
