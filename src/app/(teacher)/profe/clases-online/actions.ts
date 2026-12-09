"use server";

import { revalidatePath } from "next/cache";

import { requireMember } from "@/lib/current-member";
import { SchedulingError } from "@/modules/scheduling/application/common";
import {
  type LinksResult,
  saveFixedMeetingUrl,
  setGoogleMeet,
} from "@/modules/scheduling/application/meeting-links";

export type MeetingFormState =
  { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

const linked = (r: LinksResult) => {
  const n = r.google + r.fixed;
  return n === 0 ? "" : ` ${n} ${n === 1 ? "clase recibió" : "clases recibieron"} su enlace.`;
};

async function attempt(
  fn: (member: {
    organizationId: string;
    actor: Awaited<ReturnType<typeof requireMember>>["actor"];
  }) => Promise<LinksResult>,
  ok: string,
): Promise<MeetingFormState> {
  const m = await requireMember(["teacher"]);
  try {
    const result = await fn({ organizationId: m.organization.id, actor: m.actor });
    revalidatePath("/profe/clases-online");
    return { status: "ok", message: `${ok}${linked(result)}` };
  } catch (error) {
    if (error instanceof SchedulingError) return { status: "error", message: error.message };
    throw error;
  }
}

/** Guardar o quitar el enlace fijo del profe. */
export async function saveFixedLinkAction(
  _prev: MeetingFormState,
  formData: FormData,
): Promise<MeetingFormState> {
  const value = formData.get("intent") === "remove" ? "" : formData.get("url");
  return attempt(
    (member) => saveFixedMeetingUrl(member, typeof value === "string" ? value : null),
    value ? "Enlace guardado." : "Enlace quitado.",
  );
}

/** Activar o desactivar Google Meet. */
export async function setGoogleMeetAction(
  _prev: MeetingFormState,
  formData: FormData,
): Promise<MeetingFormState> {
  const enabled = formData.get("enabled") === "true";
  return attempt(
    (member) => setGoogleMeet(member, enabled),
    enabled ? "Google Meet activado." : "Google Meet desactivado.",
  );
}
