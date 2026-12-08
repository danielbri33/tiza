"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import {
  addException,
  removeException,
  saveWeeklyRules,
  SchedulingError,
} from "@/modules/scheduling/application/availability";
import { localToUtc } from "@/modules/scheduling/domain/availability";

export type FormState = { status: "idle" | "saved" } | { status: "error"; message: string };

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Hora inválida.");
const rulesSchema = z.object({
  teacherId: z.uuid(),
  rules: z
    .array(z.object({ weekday: z.int().min(0).max(6), startLocal: time, endLocal: time }))
    .max(50),
});

async function schedulingMember() {
  const member = await requireMember(["owner", "admin", "teacher"]);
  return { organizationId: member.organization.id, actor: member.actor };
}

function done(): FormState {
  revalidatePath("/profe/disponibilidad");
  return { status: "saved" };
}

function fail(error: unknown): FormState {
  if (error instanceof SchedulingError) return { status: "error", message: error.message };
  throw error;
}

/** Guarda el horario semanal completo (llega como JSON desde el editor). */
export async function saveRulesAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = rulesSchema.safeParse({
    teacherId: formData.get("teacherId"),
    rules: JSON.parse(String(formData.get("rules") ?? "[]")),
  });
  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message ?? "Revisa el horario." };
  }
  try {
    await saveWeeklyRules(await schedulingMember(), parsed.data.teacherId, parsed.data.rules);
    return done();
  } catch (error) {
    return fail(error);
  }
}

const exceptionSchema = z.object({
  teacherId: z.uuid(),
  kind: z.enum(["unavailable", "extra"]),
  date: z.iso.date("Elige una fecha."),
  allDay: z.literal("on").optional(),
  startLocal: time.optional(),
  endLocal: time.optional(),
  reason: z.string().max(200).optional(),
});

/** Bloqueo o horas extra en una fecha (todo el día o un tramo). */
export async function addExceptionAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const value = (key: string) => {
    const v = formData.get(key);
    return typeof v === "string" && v !== "" ? v : undefined;
  };
  const parsed = exceptionSchema.safeParse({
    teacherId: value("teacherId"),
    kind: value("kind"),
    date: value("date"),
    allDay: value("allDay"),
    startLocal: value("startLocal"),
    endLocal: value("endLocal"),
    reason: value("reason"),
  });
  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message ?? "Revisa los datos." };
  }
  const { teacherId, kind, date, allDay, startLocal, endLocal, reason } = parsed.data;
  const whole = allDay === "on";
  if (!whole && (!startLocal || !endLocal)) {
    return { status: "error", message: "Indica desde y hasta qué hora, o marca «todo el día»." };
  }
  const startsAt = localToUtc(date, whole ? "00:00" : (startLocal ?? "00:00"));
  const endsAt = whole
    ? new Date(localToUtc(date, "00:00").getTime() + 24 * 3_600_000)
    : localToUtc(date, endLocal ?? "00:00");

  try {
    await addException(await schedulingMember(), teacherId, { kind, startsAt, endsAt, reason });
    return done();
  } catch (error) {
    return fail(error);
  }
}

export async function removeExceptionAction(formData: FormData): Promise<void> {
  const { id } = z.object({ id: z.uuid() }).parse({ id: formData.get("id") });
  await removeException(await schedulingMember(), id);
  revalidatePath("/profe/disponibilidad");
}
