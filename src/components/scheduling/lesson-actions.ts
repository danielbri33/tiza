"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { formatTimeCL, formatWeekdayCL, localDateKey } from "@/lib/format";
import { SchedulingError } from "@/modules/scheduling/application/common";
import {
  cancelLesson,
  makeupSeats,
  previewCancellation,
  rescheduleLesson,
  rescheduleOptions,
  useMakeup as joinWithMakeup,
} from "@/modules/scheduling/application/lessons";
import type { CancellationOutcome } from "@/modules/scheduling/domain/cancellation";

import type { SlotDay } from "./booking-actions";

type Result<T> = { ok: true; data: T } | { ok: false; message: string };

async function member() {
  const m = await requireMember(["owner", "admin", "teacher", "guardian", "student"]);
  return { organizationId: m.organization.id, actor: m.actor };
}

function fail(error: unknown): { ok: false; message: string } {
  if (error instanceof SchedulingError) return { ok: false, message: error.message };
  if (error instanceof z.ZodError) return { ok: false, message: "Revisa los datos." };
  // Mientras cancellationOutcome [TÚ] no esté implementada.
  if (error instanceof Error && error.message.includes("pendiente de implementar")) {
    return { ok: false, message: "La regla de cancelación todavía no está implementada." };
  }
  throw error;
}

function refresh(lessonId?: string) {
  for (const area of ["admin", "profe", "familia"]) {
    if (lessonId) revalidatePath(`/${area}/clases/${lessonId}`);
  }
  revalidatePath("/familia/clases");
  revalidatePath("/admin/calendario");
  revalidatePath("/profe/calendario");
}

const cancelSchema = z.discriminatedUnion("by", [
  z.object({
    lessonId: z.uuid(),
    by: z.literal("teacher"),
    reason: z.string().max(300).optional(),
  }),
  z.object({
    lessonId: z.uuid(),
    by: z.literal("student"),
    studentId: z.uuid(),
    reason: z.string().max(300).optional(),
  }),
]);

export type CancelRequest = z.input<typeof cancelSchema>;

export async function previewCancelAction(
  input: CancelRequest,
): Promise<Result<CancellationOutcome>> {
  try {
    return { ok: true, data: await previewCancellation(await member(), cancelSchema.parse(input)) };
  } catch (error) {
    return fail(error);
  }
}

export async function cancelAction(input: CancelRequest): Promise<Result<CancellationOutcome>> {
  try {
    const parsed = cancelSchema.parse(input);
    const outcome = await cancelLesson(await member(), parsed);
    refresh(parsed.lessonId);
    return { ok: true, data: outcome };
  } catch (error) {
    return fail(error);
  }
}

export async function rescheduleSlotsAction(lessonId: string): Promise<Result<SlotDay[]>> {
  try {
    const slots = await rescheduleOptions(await member(), z.uuid().parse(lessonId));
    const days = new Map<string, SlotDay>();
    for (const slot of slots) {
      const key = localDateKey(slot.startsAt);
      const day = days.get(key) ?? { date: key, label: formatWeekdayCL(slot.startsAt), slots: [] };
      day.slots.push({ startsAt: slot.startsAt.toISOString(), label: formatTimeCL(slot.startsAt) });
      days.set(key, day);
    }
    return { ok: true, data: [...days.values()] };
  } catch (error) {
    return fail(error);
  }
}

export async function rescheduleAction(input: {
  lessonId: string;
  startsAt: string;
}): Promise<Result<null>> {
  try {
    const parsed = z.object({ lessonId: z.uuid(), startsAt: z.iso.datetime() }).parse(input);
    await rescheduleLesson(await member(), {
      lessonId: parsed.lessonId,
      startsAt: new Date(parsed.startsAt),
    });
    refresh(parsed.lessonId);
    return { ok: true, data: null };
  } catch (error) {
    return fail(error);
  }
}

export type SeatOption = { lessonId: string; label: string; detail: string };

export async function makeupSeatsAction(makeupId: string): Promise<Result<SeatOption[]>> {
  try {
    const seats = await makeupSeats(await member(), z.uuid().parse(makeupId));
    return {
      ok: true,
      data: seats.map((s) => ({
        lessonId: s.lessonId,
        label: `${formatWeekdayCL(s.startsAt)}, ${formatTimeCL(s.startsAt)}–${formatTimeCL(s.endsAt)}`,
        detail: `${s.groupName} · ${s.teacherName} · ${s.freeSeats} ${s.freeSeats === 1 ? "cupo" : "cupos"}`,
      })),
    };
  } catch (error) {
    return fail(error);
  }
}

export async function joinMakeupAction(input: {
  makeupId: string;
  lessonId: string;
}): Promise<Result<null>> {
  try {
    const parsed = z.object({ makeupId: z.uuid(), lessonId: z.uuid() }).parse(input);
    await joinWithMakeup(await member(), parsed);
    refresh(parsed.lessonId);
    return { ok: true, data: null };
  } catch (error) {
    return fail(error);
  }
}
