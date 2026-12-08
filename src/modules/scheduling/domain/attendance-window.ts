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
  // TODO(tú): implementar. Lo que debe hacer:
  //  1. guardian o student → { allowed: false, reason: "role" }.
  //  2. Antes del inicio (now < startsAt) → "not_started" (para todos).
  //  3. Límite = endsAt + attendanceEditWindowHours. Mientras now < límite
  //     → { allowed: true, mode: "mark" }. Justo en el límite ya se cerró.
  //  4. Pasado el límite: teacher → "locked"; owner/admin → mode "correct".
  void lesson;
  void now;
  void role;
  void settings;
  throw new Error("canMarkAttendance: pendiente de implementar");
}
