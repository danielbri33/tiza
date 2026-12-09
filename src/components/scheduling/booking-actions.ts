"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { BillingError } from "@/modules/billing/application/common";
import { createCheckout } from "@/modules/billing/application/payments";
import { formatDateCL, formatTimeCL, formatWeekdayCL, localDateKey } from "@/lib/format";
import { listFreeSlots } from "@/modules/scheduling/application/availability";
import {
  BOOKING_DURATIONS,
  confirmBooking,
  holdSlot,
  type PackageBalance,
  packageBalances,
  releaseHold,
} from "@/modules/scheduling/application/booking";
import { SchedulingError } from "@/modules/scheduling/application/common";
import { localToUtc } from "@/modules/scheduling/domain/availability";

/** Días que se muestran para elegir horario. */
const BOOKING_WINDOW_DAYS = 14;

async function member() {
  const m = await requireMember(["owner", "admin", "teacher", "guardian", "student"]);
  return { organizationId: m.organization.id, actor: m.actor };
}

type Result<T> = { ok: true; data: T } | { ok: false; message: string };

function fail(error: unknown): { ok: false; message: string } {
  if (error instanceof SchedulingError || error instanceof BillingError) {
    return { ok: false, message: error.message };
  }
  if (error instanceof z.ZodError) return { ok: false, message: "Revisa los datos." };
  throw error;
}

const duration = z.union(BOOKING_DURATIONS.map((d) => z.literal(d)));

export type SlotDay = { date: string; label: string; slots: { startsAt: string; label: string }[] };

/** Horarios libres del profe para los próximos 14 días, agrupados por día. */
export async function bookingSlotsAction(input: {
  teacherId: string;
  durationMinutes: number;
}): Promise<Result<SlotDay[]>> {
  try {
    const { teacherId, durationMinutes } = z
      .object({ teacherId: z.uuid(), durationMinutes: duration })
      .parse(input);
    const now = new Date();
    const today = localDateKey(now);
    const end = new Date(`${today}T12:00:00Z`);
    end.setUTCDate(end.getUTCDate() + BOOKING_WINDOW_DAYS);
    const slots = await listFreeSlots(await member(), {
      teacherId,
      from: localToUtc(today, "00:00"),
      to: localToUtc(localDateKey(end), "00:00"),
      durationMinutes,
    });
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

export type PackageOption = PackageBalance & { expiresLabel: string };

export async function packagesAction(studentId: string): Promise<Result<PackageOption[]>> {
  try {
    const id = z.uuid().parse(studentId);
    const list = await packageBalances(await member(), id);
    return {
      ok: true,
      data: list.map((p) => ({
        ...p,
        expiresLabel: formatDateCL(new Date(`${p.expiresOn}T12:00:00Z`)),
      })),
    };
  } catch (error) {
    return fail(error);
  }
}

export type HeldSlot = { id: string; expiresAt: string; label: string };

export async function holdAction(input: {
  teacherId: string;
  studentId: string;
  startsAt: string;
  durationMinutes: number;
}): Promise<Result<HeldSlot>> {
  try {
    const parsed = z
      .object({
        teacherId: z.uuid(),
        studentId: z.uuid(),
        startsAt: z.iso.datetime(),
        durationMinutes: duration,
      })
      .parse(input);
    const hold = await holdSlot(await member(), {
      ...parsed,
      startsAt: new Date(parsed.startsAt),
    });
    return {
      ok: true,
      data: {
        id: hold.id,
        expiresAt: hold.expiresAt.toISOString(),
        label: `${formatWeekdayCL(hold.startsAt)}, ${formatTimeCL(hold.startsAt)}–${formatTimeCL(hold.endsAt)}`,
      },
    };
  } catch (error) {
    return fail(error);
  }
}

export async function confirmAction(input: {
  holdId: string;
  subjectId: string;
  modality: string;
  payWith?: "package" | "single";
}): Promise<Result<{ lessonId: string }>> {
  try {
    const parsed = z
      .object({
        holdId: z.uuid(),
        subjectId: z.uuid("Elige una asignatura."),
        modality: z.enum(["in_person", "online"]),
        payWith: z.enum(["package", "single"]).default("package"),
      })
      .parse(input);
    const { lessonId } = await confirmBooking(await member(), parsed);
    revalidatePath("/admin/calendario");
    revalidatePath("/admin/cobros");
    revalidatePath("/profe/calendario");
    return { ok: true, data: { lessonId } };
  } catch (error) {
    return fail(error);
  }
}

/**
 * La familia paga en línea la clase suelta: guarda asignatura y modalidad en
 * la retención y devuelve el enlace de Mercado Pago. La clase se crea cuando
 * el pago se aprueba (webhook o página de retorno).
 */
export async function payOnlineAction(input: {
  holdId: string;
  subjectId: string;
  modality: string;
}): Promise<Result<{ checkoutUrl: string }>> {
  try {
    const parsed = z
      .object({
        holdId: z.uuid(),
        subjectId: z.uuid("Elige una asignatura."),
        modality: z.enum(["in_person", "online"]),
      })
      .parse(input);
    const { checkoutUrl } = await createCheckout(await member(), { kind: "hold", ...parsed });
    return { ok: true, data: { checkoutUrl } };
  } catch (error) {
    return fail(error);
  }
}

export async function releaseAction(holdId: string): Promise<Result<null>> {
  try {
    await releaseHold(await member(), z.uuid().parse(holdId));
    return { ok: true, data: null };
  } catch (error) {
    return fail(error);
  }
}
