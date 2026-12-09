"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireMember } from "@/lib/current-member";
import { safeRedirect } from "@/lib/safe-redirect";
import {
  markAllRead,
  markNotificationRead,
} from "@/modules/notifications/application/notifications";

const ROLES = ["owner", "admin", "teacher", "guardian", "student"] as const;

/** Abrir un aviso: lo marca como leído y lleva a su enlace (si tiene). */
export async function openNotificationAction(formData: FormData): Promise<void> {
  const { organization, actor } = await requireMember(ROLES);
  const result = await markNotificationRead(
    { organizationId: organization.id, actor },
    formData.get("id"),
  );
  revalidatePath("/", "layout");
  if (result?.link && formData.get("intent") === "open") {
    redirect(safeRedirect(result.link, "/notificaciones"));
  }
}

/** Marcar todas como leídas. */
export async function markAllReadAction(): Promise<void> {
  const { organization, actor } = await requireMember(ROLES);
  await markAllRead({ organizationId: organization.id, actor });
  revalidatePath("/", "layout");
}
