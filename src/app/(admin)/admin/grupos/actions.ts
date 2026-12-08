"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { SchedulingError } from "@/modules/scheduling/application/common";
import {
  createGroup,
  endEnrollment,
  enrollStudent,
  generateMonthLessons,
} from "@/modules/scheduling/application/groups";

export type GroupFormState =
  { status: "idle" } | { status: "ok"; message: string } | { status: "error"; message: string };

async function member() {
  const m = await requireMember(["owner", "admin"]);
  return { organizationId: m.organization.id, actor: m.actor };
}

const field = (formData: FormData, key: string) => {
  const v = formData.get(key);
  return typeof v === "string" && v !== "" ? v : undefined;
};

const firstIssue = (error: z.ZodError) => error.issues[0]?.message ?? "Revisa los datos.";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Hora inválida.");
const createSchema = z.object({
  name: z.string().trim().min(3, "El nombre es muy corto.").max(80),
  teacherId: z.uuid("Elige un profe."),
  subjectId: z.uuid("Elige una asignatura."),
  capacity: z.coerce.number().int().min(1, "El cupo mínimo es 1.").max(60),
  durationMinutes: z.coerce.number().int().min(30, "Mínimo 30 minutos.").max(240),
  modality: z.enum(["in_person", "online"]),
  weeklySlots: z
    .array(z.object({ weekday: z.int().min(0).max(6), startLocal: time }))
    .min(1, "Agrega al menos un día de clases.")
    .max(14),
  validFrom: z.iso.date("Indica desde cuándo."),
  validUntil: z.iso.date().nullable(),
});

export async function createGroupAction(
  _prev: GroupFormState,
  formData: FormData,
): Promise<GroupFormState> {
  const parsed = createSchema.safeParse({
    name: field(formData, "name"),
    teacherId: field(formData, "teacherId"),
    subjectId: field(formData, "subjectId"),
    capacity: field(formData, "capacity"),
    durationMinutes: field(formData, "durationMinutes"),
    modality: field(formData, "modality"),
    weeklySlots: JSON.parse(field(formData, "weeklySlots") ?? "[]"),
    validFrom: field(formData, "validFrom"),
    validUntil: field(formData, "validUntil") ?? null,
  });
  if (!parsed.success) return { status: "error", message: firstIssue(parsed.error) };

  let groupId: string;
  try {
    groupId = await createGroup(await member(), parsed.data);
  } catch (error) {
    if (error instanceof SchedulingError) return { status: "error", message: error.message };
    throw error;
  }
  redirect(`/admin/grupos/${groupId}`);
}

const enrollSchema = z.object({
  groupId: z.uuid(),
  studentId: z.uuid("Elige un alumno."),
  planId: z.uuid("Elige un plan."),
  startsOn: z.iso.date("Indica desde cuándo."),
});

export async function enrollAction(
  _prev: GroupFormState,
  formData: FormData,
): Promise<GroupFormState> {
  const parsed = enrollSchema.safeParse({
    groupId: field(formData, "groupId"),
    studentId: field(formData, "studentId"),
    planId: field(formData, "planId"),
    startsOn: field(formData, "startsOn"),
  });
  if (!parsed.success) return { status: "error", message: firstIssue(parsed.error) };
  try {
    await enrollStudent(await member(), parsed.data);
  } catch (error) {
    if (error instanceof SchedulingError) return { status: "error", message: error.message };
    throw error;
  }
  revalidatePath(`/admin/grupos/${parsed.data.groupId}`);
  return { status: "ok", message: "Alumno inscrito." };
}

export async function endEnrollmentAction(formData: FormData): Promise<void> {
  const { enrollmentId, groupId, endsOn } = z
    .object({ enrollmentId: z.uuid(), groupId: z.uuid(), endsOn: z.iso.date() })
    .parse({
      enrollmentId: field(formData, "enrollmentId"),
      groupId: field(formData, "groupId"),
      endsOn: field(formData, "endsOn"),
    });
  await endEnrollment(await member(), { enrollmentId, endsOn });
  revalidatePath(`/admin/grupos/${groupId}`);
}

export async function generateAction(
  _prev: GroupFormState,
  formData: FormData,
): Promise<GroupFormState> {
  const { groupId, month } = z
    .object({ groupId: z.uuid(), month: z.string().regex(/^\d{4}-\d{2}$/) })
    .parse({ groupId: field(formData, "groupId"), month: field(formData, "month") });
  const [year = 0, m = 1] = month.split("-").map(Number);
  try {
    const result = await generateMonthLessons(await member(), groupId, { year, month: m });
    revalidatePath(`/admin/grupos/${groupId}`);
    const parts = [`${result.created} clases creadas`];
    if (result.skippedExisting) parts.push(`${result.skippedExisting} ya existían`);
    if (result.conflicts.length)
      parts.push(`${result.conflicts.length} chocan con otra clase del profe`);
    return { status: "ok", message: `${parts.join(", ")}.` };
  } catch (error) {
    if (error instanceof SchedulingError) return { status: "error", message: error.message };
    throw error;
  }
}
