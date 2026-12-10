"use server";

import { revalidatePath } from "next/cache";

import { requireMember } from "@/lib/current-member";
import {
  connectSheet,
  createScriptKey,
  disconnectSheet,
  IntegrationError,
} from "@/modules/integrations/application/sheets";

export type SheetFormState =
  { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

const MESSAGES: Record<IntegrationError["code"], string> = {
  forbidden: "Solo la dueña o el dueño puede conectar la planilla.",
  invalid_url: "Pega el enlace de una planilla de Google Sheets (docs.google.com/spreadsheets/…).",
  not_configured: "Falta configurar la cuenta de servicio de Google en el servidor.",
  not_connected: "No hay una planilla conectada.",
};

export type ScriptKeyState =
  | { status: "idle" }
  | { status: "ok"; scriptKey: string; webhookUrl: string }
  | { status: "error"; message: string };

/** Crear la clave del Apps Script. Se muestra solo en esta respuesta. */
export async function scriptKeyAction(): Promise<ScriptKeyState> {
  const m = await requireMember(["owner", "admin"]);
  try {
    const created = await createScriptKey({ organizationId: m.organization.id, actor: m.actor });
    return { status: "ok", ...created };
  } catch (error) {
    if (error instanceof IntegrationError) {
      return { status: "error", message: MESSAGES[error.code] };
    }
    throw error;
  }
}

/** Conectar o desconectar la planilla de Google Sheets. */
export async function sheetAction(
  _prev: SheetFormState,
  formData: FormData,
): Promise<SheetFormState> {
  const m = await requireMember(["owner", "admin"]);
  const member = { organizationId: m.organization.id, actor: m.actor };
  try {
    if (formData.get("intent") === "disconnect") {
      await disconnectSheet(member);
      revalidatePath("/admin/integraciones");
      return { status: "ok", message: "Planilla desconectada. Tiza dejó de escribir en ella." };
    }
    const url = formData.get("url");
    await connectSheet(member, typeof url === "string" ? url : "");
    revalidatePath("/admin/integraciones");
    return {
      status: "ok",
      message: "Planilla conectada. En un par de minutos aparecen las pestañas con los datos.",
    };
  } catch (error) {
    if (error instanceof IntegrationError) {
      return { status: "error", message: MESSAGES[error.code] };
    }
    throw error;
  }
}
