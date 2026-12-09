const HOUR = 3_600_000;

/** A quién se avisa por una clase con asistencia sin marcar. */
export type UnmarkedAudience = "teacher" | "staff";

/** Horas después de terminada la clase: primero al profe, al día siguiente también a la academia. */
export const UNMARKED_TEACHER_AFTER_HOURS = 2;
export const UNMARKED_STAFF_AFTER_HOURS = 24;
/** Clases más antiguas que esto no generan avisos nuevos (evita una avalancha la primera vez). */
export const UNMARKED_LOOKBACK_DAYS = 7;

/**
 * Avisos que corresponden ahora por una clase que terminó en `endsAt` y aún
 * tiene alumnos sin marcar. Cada aviso se manda una sola vez (lo asegura la
 * clave de la notificación), así que basta con decir cuáles ya tocan.
 */
export function unmarkedAlertsDue(endsAt: Date, now: Date): UnmarkedAudience[] {
  const hours = (now.getTime() - endsAt.getTime()) / HOUR;
  if (hours < UNMARKED_TEACHER_AFTER_HOURS || hours > UNMARKED_LOOKBACK_DAYS * 24) return [];
  return hours >= UNMARKED_STAFF_AFTER_HOURS ? ["teacher", "staff"] : ["teacher"];
}
