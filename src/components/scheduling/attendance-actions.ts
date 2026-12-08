"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { markAttendance } from "@/modules/scheduling/application/attendance";
import { SchedulingError } from "@/modules/scheduling/application/common";

export type AttendanceState =
  { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

const schema = z.object({
  lessonId: z.uuid(),
  marks: z
    .array(
      z.object({
        studentId: z.uuid(),
        attendance: z.enum(["present", "absent_notice", "absent_no_notice"]),
      }),
    )
    .min(1, "Marca al menos a un alumno.")
    .max(60),
  reason: z.string().trim().max(300).optional(),
});

/** Lee "a:<studentId>" = estado de cada alumno marcado en el formulario. */
export async function markAttendanceAction(
  _prev: AttendanceState,
  formData: FormData,
): Promise<AttendanceState> {
  const marks = [...formData.entries()]
    .filter(([key, value]) => key.startsWith("a:") && typeof value === "string" && value !== "")
    .map(([key, value]) => ({ studentId: key.slice(2), attendance: value }));
  const parsed = schema.safeParse({
    lessonId: formData.get("lessonId"),
    marks,
    reason: (formData.get("reason") as string | null) || undefined,
  });
  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message ?? "Revisa los datos." };
  }
  try {
    const m = await requireMember(["owner", "admin", "teacher"]);
    const result = await markAttendance(
      { organizationId: m.organization.id, actor: m.actor },
      parsed.data,
    );
    revalidatePath("/profe");
    revalidatePath("/admin/asistencia");
    for (const area of ["admin", "profe", "familia"]) {
      revalidatePath(`/${area}/clases/${parsed.data.lessonId}`);
    }
    return {
      status: "ok",
      message:
        result.changed === 0
          ? "No había cambios."
          : result.mode === "correct"
            ? "Corrección guardada (queda en la auditoría)."
            : "Asistencia guardada.",
    };
  } catch (error) {
    if (error instanceof SchedulingError) return { status: "error", message: error.message };
    if (error instanceof Error && error.message.includes("pendiente de implementar")) {
      return { status: "error", message: "La regla de asistencia todavía no está implementada." };
    }
    throw error;
  }
}
