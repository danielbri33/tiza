import { TZDate } from "@date-fns/tz";

/** Un bloque del horario semanal de un grupo, en hora de Chile. */
export type WeeklySlot = {
  /** 0 = lunes … 6 = domingo (igual que availability_rules). */
  weekday: number;
  /** Hora local de inicio, "HH:mm" (ej. "17:00"). */
  startLocal: string;
};

/** Lo que importa de un grupo para generar sus clases. */
export type GroupSchedule = {
  weeklySlots: readonly WeeklySlot[];
  durationMinutes: number;
  /** Primer día con clases, "YYYY-MM-DD" (incluido). */
  validFrom: string;
  /** Último día con clases, "YYYY-MM-DD" (incluido), o null si no termina. */
  validUntil: string | null;
};

/** Mes a generar. `month` va de 1 (enero) a 12 (diciembre). */
export type YearMonth = { year: number; month: number };

/** Una clase generada: instantes en UTC, listos para guardar en timestamptz. */
export type GeneratedLesson = { startsAt: Date; endsAt: Date };

export const SCHOOL_TIMEZONE = "America/Santiago";

/**
 * Genera las clases de un grupo para un mes.
 *
 * @param group     horario semanal, duración y vigencia del grupo
 * @param month     año y mes a generar (en hora de Chile)
 * @param holidays  feriados como "YYYY-MM-DD" (fechas de Chile)
 * @returns las clases del mes ordenadas por inicio
 */
export function generateLessons(
  group: GroupSchedule,
  month: YearMonth,
  holidays: readonly string[],
): GeneratedLesson[] {
  const holidaySet = new Set(holidays);
  const daysInMonth = new Date(Date.UTC(month.year, month.month, 0)).getUTCDate();
  const lessons: GeneratedLesson[] = [];

  // 1. Recorremos el calendario de Chile como fechas "de pared" (sin hora ni zona).
  for (let day = 1; day <= daysInMonth; day++) {
    const date = `${month.year}-${pad(month.month)}-${pad(day)}`;

    // 3. Fuera de vigencia o feriado: no hay clase. Las fechas "YYYY-MM-DD" se
    //    pueden comparar como texto porque el orden alfabético coincide con el del calendario.
    if (date < group.validFrom) continue;
    if (group.validUntil !== null && date > group.validUntil) continue;
    if (holidaySet.has(date)) continue;

    // 2. getUTCDay() usa 0 = domingo; lo pasamos a 0 = lunes.
    const weekday = (new Date(Date.UTC(month.year, month.month - 1, day)).getUTCDay() + 6) % 7;

    for (const slot of group.weeklySlots) {
      if (slot.weekday !== weekday) continue;
      const [hour = 0, minute = 0] = slot.startLocal.split(":").map(Number);
      // 4. TZDate sabe qué offset tiene Chile ese día (UTC-3 o UTC-4).
      const local = new TZDate(month.year, month.month - 1, day, hour, minute, SCHOOL_TIMEZONE);
      const startsAt = new Date(local.getTime());
      // 5. La duración se suma en minutos reales.
      const endsAt = new Date(startsAt.getTime() + group.durationMinutes * 60_000);
      lessons.push({ startsAt, endsAt });
    }
  }

  // 6. Dos bloques el mismo día pueden venir desordenados en weeklySlots.
  return lessons.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}
