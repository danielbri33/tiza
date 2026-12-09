/** Recordatorios de clase (SPEC §6): 24 h y 1 h antes. Funciones puras. */

export type ReminderKind = "24h" | "1h";

const HOUR = 3_600_000;

/**
 * Qué recordatorio toca ahora para una clase agendada:
 * - `1h`: falta 1 h o menos (y no empezó).
 * - `24h`: falta más de 1 h y hasta 24 h.
 * - null: falta más de 24 h, o ya empezó.
 *
 * La tarea corre cada 15 min y cada envío tiene clave única, así que una
 * pasada atrasada igual manda el que corresponde, y nunca dos veces. Una
 * clase reservada con poca anticipación recibe solo el que le toca.
 */
export function reminderDue(startsAt: Date, now: Date): ReminderKind | null {
  const left = startsAt.getTime() - now.getTime();
  if (left <= 0) return null;
  if (left <= HOUR) return "1h";
  if (left <= 24 * HOUR) return "24h";
  return null;
}

/**
 * ¿Hay que alertar que la clase online no tiene enlace? Desde 24 h antes
 * hasta que empieza (al profe y a la academia, una sola vez).
 */
export function missingLinkAlertDue(
  lesson: {
    modality: "in_person" | "online";
    status: string;
    meetingUrl: string | null;
    startsAt: Date;
  },
  now: Date,
): boolean {
  if (lesson.modality !== "online" || lesson.status !== "scheduled" || lesson.meetingUrl) {
    return false;
  }
  const left = lesson.startsAt.getTime() - now.getTime();
  return left > 0 && left <= 24 * HOUR;
}

/** Clave para no repetir un recordatorio: cambia si la clase se reagenda. */
export const reminderKey = (kind: ReminderKind, lessonId: string, startsAt: Date, userId: string) =>
  `lesson-reminder:${kind}:${lessonId}:${startsAt.toISOString()}:${userId}`;
