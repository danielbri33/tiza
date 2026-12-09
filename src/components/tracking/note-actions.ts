"use server";

import { revalidatePath } from "next/cache";

import { requireMember } from "@/lib/current-member";
import { TrackingError } from "@/modules/tracking/application/common";
import { saveLessonNote } from "@/modules/tracking/application/notes";

export type NoteFormState =
  { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

/** Guardar la nota de una clase (profe de la clase o dueña). */
export async function saveLessonNoteAction(
  _prev: NoteFormState,
  formData: FormData,
): Promise<NoteFormState> {
  const m = await requireMember(["owner", "teacher"]);
  const lessonId = String(formData.get("lessonId") ?? "");
  try {
    await saveLessonNote(
      { organizationId: m.organization.id, actor: m.actor },
      {
        lessonId,
        topic: String(formData.get("topic") ?? ""),
        summary: String(formData.get("summary") ?? ""),
        publicNotes: String(formData.get("publicNotes") ?? ""),
        privateNotes: String(formData.get("privateNotes") ?? ""),
        visibleToFamily: formData.get("visibleToFamily") === "on",
      },
    );
  } catch (error) {
    if (error instanceof TrackingError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath("/profe/clases/[lessonId]", "page");
  revalidatePath("/familia/clases", "layout");
  return { status: "ok", message: "Nota guardada." };
}
