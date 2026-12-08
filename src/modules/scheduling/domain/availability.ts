import { TZDate } from "@date-fns/tz";
import { addDays, format } from "date-fns";

import { SCHOOL_TIMEZONE } from "./generate-lessons";
import { type Interval, mergeIntervals, subtractIntervals } from "./intervals";

/** Regla semanal de disponibilidad del profe, en hora de Chile. */
export type AvailabilityRuleInput = {
  /** 0 = lunes … 6 = domingo. */
  weekday: number;
  /** "HH:mm" */
  startLocal: string;
  /** "HH:mm", mayor que startLocal (no cruza la medianoche). */
  endLocal: string;
  /** "YYYY-MM-DD" o null. */
  validFrom: string | null;
  validUntil: string | null;
};

/** Excepción puntual: "unavailable" bloquea, "extra" agrega horas. */
export type AvailabilityExceptionInput = Interval & { kind: "unavailable" | "extra" };

export type FreeSlotsInput = {
  rules: readonly AvailabilityRuleInput[];
  exceptions: readonly AvailabilityExceptionInput[];
  /** Clases vigentes y horarios retenidos del profe. */
  busy: readonly Interval[];
  /** Feriados "YYYY-MM-DD": las reglas semanales no aplican (las horas extra sí). */
  holidays: readonly string[];
  /** Rango a buscar (UTC). */
  from: Date;
  to: Date;
  durationMinutes: number;
  /** Cada cuántos minutos puede empezar una clase dentro de una ventana. */
  stepMinutes: number;
  /** No se ofrecen horarios que ya empezaron. */
  now: Date;
};

const MINUTE = 60_000;

/** "HH:mm" → [hora, minuto]. */
function parseLocalTime(value: string): [number, number] {
  const [h = 0, m = 0] = value.split(":").map(Number);
  return [h, m];
}

/** Ventanas de las reglas semanales para cada día de Chile entre from y to. */
function ruleWindows(input: FreeSlotsInput): Interval[] {
  const windows: Interval[] = [];
  const first = new TZDate(input.from, SCHOOL_TIMEZONE);
  const last = format(new TZDate(input.to, SCHOOL_TIMEZONE), "yyyy-MM-dd");

  for (let day = first; format(day, "yyyy-MM-dd") <= last; day = addDays(day, 1)) {
    const iso = format(day, "yyyy-MM-dd");
    if (input.holidays.includes(iso)) continue;
    const weekday = (day.getDay() + 6) % 7; // getDay: 0 = domingo
    for (const rule of input.rules) {
      if (rule.weekday !== weekday) continue;
      if (rule.validFrom && iso < rule.validFrom) continue;
      if (rule.validUntil && iso > rule.validUntil) continue;
      const [sh, sm] = parseLocalTime(rule.startLocal);
      const [eh, em] = parseLocalTime(rule.endLocal);
      const y = day.getFullYear();
      const mo = day.getMonth();
      const d = day.getDate();
      windows.push({
        startsAt: new Date(new TZDate(y, mo, d, sh, sm, SCHOOL_TIMEZONE).getTime()),
        endsAt: new Date(new TZDate(y, mo, d, eh, em, SCHOOL_TIMEZONE).getTime()),
      });
    }
  }
  return windows;
}

/**
 * Horarios libres de un profe para una clase de `durationMinutes`:
 * (reglas semanales − feriados + horas extra) − bloqueos − ocupado,
 * partidos cada `stepMinutes` desde el inicio de cada ventana.
 */
export function freeSlots(input: FreeSlotsInput): Interval[] {
  const range: Interval = { startsAt: input.from, endsAt: input.to };
  const open = mergeIntervals([
    ...ruleWindows(input),
    ...input.exceptions.filter((e) => e.kind === "extra"),
  ]);
  const blocked = [...input.exceptions.filter((e) => e.kind === "unavailable"), ...input.busy];
  const windows = subtractIntervals(subtractIntervals(open, blocked), [
    { startsAt: new Date(0), endsAt: range.startsAt },
    { startsAt: range.endsAt, endsAt: new Date(8.64e15) },
  ]);

  const duration = input.durationMinutes * MINUTE;
  const step = input.stepMinutes * MINUTE;
  const slots: Interval[] = [];
  for (const window of windows) {
    for (
      let start = window.startsAt.getTime();
      start + duration <= window.endsAt.getTime();
      start += step
    ) {
      if (start < input.now.getTime()) continue;
      slots.push({ startsAt: new Date(start), endsAt: new Date(start + duration) });
    }
  }
  return slots;
}

/** Fecha y hora de Chile ("YYYY-MM-DD", "HH:mm") → instante UTC. */
export function localToUtc(date: string, time: string): Date {
  const [y = 0, mo = 1, d = 1] = date.split("-").map(Number);
  const [h, m] = parseLocalTime(time);
  return new Date(new TZDate(y, mo - 1, d, h, m, SCHOOL_TIMEZONE).getTime());
}

/** ¿Hay dos reglas del mismo día que se solapan? Devuelve el día (0–6) o null. */
export function findOverlappingRule(
  rules: readonly Pick<AvailabilityRuleInput, "weekday" | "startLocal" | "endLocal">[],
): number | null {
  for (let weekday = 0; weekday < 7; weekday++) {
    const sameDay = rules
      .filter((r) => r.weekday === weekday)
      .sort((a, b) => a.startLocal.localeCompare(b.startLocal));
    for (let i = 1; i < sameDay.length; i++) {
      const prev = sameDay[i - 1];
      const curr = sameDay[i];
      if (prev && curr && curr.startLocal < prev.endLocal) return weekday;
    }
  }
  return null;
}
