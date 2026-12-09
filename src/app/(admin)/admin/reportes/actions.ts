"use server";

import { revalidatePath } from "next/cache";

import { requireMember } from "@/lib/current-member";
import { TrackingError } from "@/modules/tracking/application/common";
import { generateReportsNow } from "@/modules/tracking/application/monthly-reports";

export type ReportsFormState =
  { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Generar y enviar a mano los reportes de un mes terminado. */
export async function generateReportsAction(
  _prev: ReportsFormState,
  formData: FormData,
): Promise<ReportsFormState> {
  const m = await requireMember(["owner", "admin"]);
  try {
    const run = await generateReportsNow(
      { organizationId: m.organization.id, actor: m.actor },
      formData.get("period"),
    );
    revalidatePath("/admin/reportes");
    if (run.generated === 0 && run.sent === 0 && run.failed === 0) {
      return { status: "ok", message: "No había reportes nuevos ni envíos pendientes." };
    }
    const failed =
      run.failed > 0 ? ` ${plural(run.failed, "envío falló", "envíos fallaron")}.` : "";
    return {
      status: "ok",
      message: `${plural(run.generated, "reporte nuevo", "reportes nuevos")}, ${plural(run.sent, "enviado", "enviados")}.${failed}`,
    };
  } catch (error) {
    if (error instanceof TrackingError) return { status: "error", message: error.message };
    throw error;
  }
}
