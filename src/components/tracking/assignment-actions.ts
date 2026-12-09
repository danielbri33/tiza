"use server";

import { revalidatePath } from "next/cache";

import { requireMember } from "@/lib/current-member";
import {
  createAssignment,
  gradeSubmission,
  submitAssignment,
} from "@/modules/tracking/application/assignments";
import { TrackingError } from "@/modules/tracking/application/common";

export type AssignmentFormState =
  | { status: "idle" }
  | { status: "ok"; message: string; at: number }
  | { status: "error"; message: string };

function revalidate() {
  revalidatePath("/profe/tareas", "layout");
  revalidatePath("/admin/tareas/[id]", "page");
  revalidatePath("/admin/grupos/[groupId]", "page");
  revalidatePath("/familia/tareas");
}

async function attempt(fn: () => Promise<unknown>, message: string): Promise<AssignmentFormState> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof TrackingError) return { status: "error", message: error.message };
    throw error;
  }
  revalidate();
  return { status: "ok", message, at: Date.now() };
}

/** Crear una tarea (dueña o profe). */
export async function createAssignmentAction(
  _prev: AssignmentFormState,
  formData: FormData,
): Promise<AssignmentFormState> {
  const { organization, actor } = await requireMember(["owner", "teacher"]);
  const [target, targetId] = String(formData.get("target") ?? "").split(":");
  return attempt(
    () =>
      createAssignment(
        { organizationId: organization.id, actor },
        {
          target: target === "student" ? "student" : "group",
          targetId: targetId ?? "",
          title: String(formData.get("title") ?? ""),
          instructions: String(formData.get("instructions") ?? ""),
          dueOn: String(formData.get("dueOn") ?? ""),
          attachmentFileId: String(formData.get("attachmentFileId") ?? ""),
        },
      ),
    "Tarea creada.",
  );
}

/** Entregar una tarea (el propio alumno). */
export async function submitAssignmentAction(
  _prev: AssignmentFormState,
  formData: FormData,
): Promise<AssignmentFormState> {
  const { organization, actor } = await requireMember(["student"]);
  return attempt(
    () =>
      submitAssignment(
        { organizationId: organization.id, actor },
        {
          assignmentId: String(formData.get("assignmentId") ?? ""),
          fileId: String(formData.get("fileId") ?? ""),
        },
      ),
    "Entrega enviada.",
  );
}

/** Calificar una entrega (dueña o profe de la tarea). */
export async function gradeSubmissionAction(
  _prev: AssignmentFormState,
  formData: FormData,
): Promise<AssignmentFormState> {
  const { organization, actor } = await requireMember(["owner", "teacher"]);
  return attempt(
    () =>
      gradeSubmission(
        { organizationId: organization.id, actor },
        {
          assignmentId: String(formData.get("assignmentId") ?? ""),
          studentId: String(formData.get("studentId") ?? ""),
          grade: String(formData.get("grade") ?? ""),
          feedback: String(formData.get("feedback") ?? ""),
        },
      ),
    "Nota guardada.",
  );
}
