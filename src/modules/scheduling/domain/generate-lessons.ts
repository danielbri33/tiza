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
  // TODO(tú): implementar. Lo que debe hacer:
  //  1. Recorrer cada día del mes (en el calendario de Chile, no de UTC).
  //  2. Para cada día, ver qué weeklySlots caen en su día de la semana
  //     (ojo: aquí 0 = lunes, pero Date.getDay() usa 0 = domingo).
  //  3. Saltar los días fuera de [validFrom, validUntil] y los feriados.
  //  4. Convertir "fecha + startLocal" en hora de Chile a un instante UTC.
  //     Chile cambia de hora dos veces al año (UTC-3 en verano, UTC-4 en
  //     invierno): no sumes un offset fijo. Pista: `new TZDate(año, mes-1,
  //     día, hora, minuto, SCHOOL_TIMEZONE)` de "@date-fns/tz" hace la
  //     conversión por ti.
  //  5. endsAt = startsAt + durationMinutes.
  //  6. Devolver todo ordenado por startsAt.
  void group;
  void month;
  void holidays;
  throw new Error("generateLessons: pendiente de implementar");
}
