import type { Role } from "@/modules/identity/domain/permissions";

export type AttendanceSettings = {
  /** Horas después del término en que el profe todavía puede marcar (por defecto 48). */
  attendanceEditWindowHours: number;
};

export type AttendanceDecision =
  /** "mark": marcar normal. "correct": corrección del admin, exige motivo y se audita. */
  | { allowed: true; mode: "mark" | "correct" }
  | { allowed: false; reason: "not_started" | "locked" | "role" };

/**
 * ¿Puede esta persona marcar la asistencia de la clase ahora? (sección 3 de la SPEC)
 * - Nadie marca antes de que la clase empiece.
 * - El profe marca desde el inicio hasta `attendanceEditWindowHours` después
 *   del término. Después se bloquea para él.
 * - Dueño y admin marcan en esa misma ventana; pasado el plazo pueden
 *   corregir (mode "correct": con motivo y auditado).
 * - Apoderados y alumnos nunca marcan.
 *
 * @param lesson inicio y término de la clase (UTC)
 * @param role   el rol con que actúa la persona (si tiene varios, el caso de
 *               uso pasa el de mayor permiso)
 */
export function canMarkAttendance(
  lesson: { startsAt: Date; endsAt: Date },
  now: Date,
  role: Role,
  settings: AttendanceSettings,
): AttendanceDecision {
  // 1. Las familias nunca marcan, sea la hora que sea.
  if (role === "guardian" || role === "student") {
    return { allowed: false, reason: "role" };
  }

  // 2. Nadie marca antes de que la clase empiece.
  if (now.getTime() < lesson.startsAt.getTime()) {
    return { allowed: false, reason: "not_started" };
  }

  // 3. Dentro del plazo todos marcan normal. Justo en el límite ya se cerró (<, no <=).
  const HOUR_MS = 60 * 60 * 1000;
  const deadline = lesson.endsAt.getTime() + settings.attendanceEditWindowHours * HOUR_MS;
  if (now.getTime() < deadline) {
    return { allowed: true, mode: "mark" };
  }

  // 4. Pasado el plazo, el profe queda bloqueado; dueño y admin pueden corregir.
  if (role === "teacher") {
    return { allowed: false, reason: "locked" };
  }
  return { allowed: true, mode: "correct" };
}
