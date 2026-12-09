"use server";

import { revalidatePath } from "next/cache";

import { requireMember } from "@/lib/current-member";
import { TrackingError } from "@/modules/tracking/application/common";
import { deleteMaterial, publishMaterial } from "@/modules/tracking/application/materials";

export type MaterialFormState =
  | { status: "idle" }
  | { status: "ok"; message: string; at: number }
  | { status: "error"; message: string };

function revalidate() {
  revalidatePath("/profe/materiales");
  revalidatePath("/admin/grupos/[groupId]", "page");
  revalidatePath("/familia/materiales");
}

/** Publicar un material (archivo ya subido o enlace). Dueña o profe. */
export async function publishMaterialAction(
  _prev: MaterialFormState,
  formData: FormData,
): Promise<MaterialFormState> {
  const { organization, actor } = await requireMember(["owner", "teacher"]);
  const [target, targetId] = String(formData.get("target") ?? "").split(":");
  const base = {
    target: target === "student" ? ("student" as const) : ("group" as const),
    targetId: targetId ?? "",
    title: String(formData.get("title") ?? ""),
  };
  const input =
    formData.get("kind") === "link"
      ? { ...base, kind: "link" as const, url: String(formData.get("url") ?? "").trim() }
      : { ...base, kind: "file" as const, fileId: String(formData.get("fileId") ?? "") };
  try {
    await publishMaterial({ organizationId: organization.id, actor }, input);
  } catch (error) {
    if (error instanceof TrackingError) return { status: "error", message: error.message };
    throw error;
  }
  revalidate();
  return { status: "ok", message: "Material publicado.", at: Date.now() };
}

/** Borrar un material: quien lo publicó o la dueña. */
export async function deleteMaterialAction(formData: FormData): Promise<void> {
  const { organization, actor } = await requireMember(["owner", "teacher"]);
  try {
    await deleteMaterial(
      { organizationId: organization.id, actor },
      String(formData.get("materialId") ?? ""),
    );
  } catch (error) {
    if (!(error instanceof TrackingError)) throw error;
  }
  revalidate();
}
