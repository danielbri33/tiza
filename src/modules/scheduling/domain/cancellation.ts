import { TZDate } from "@date-fns/tz";
import { addDays, format } from "date-fns";

import { SCHOOL_TIMEZONE } from "./generate-lessons";

/** Plazos configurables por espacio (org_settings). */
export type CancellationSettings = {
  /** Con esta anticipación o más, cancelar es gratis (por defecto 24). */
  cancellationWindowHours: number;
  /** Días que dura una recuperación (por defecto 30). */
  makeupValidityDays: number;
  /** ¿Se le paga al profe cuando el alumno cancela tarde? */
  payTeacherOnLateCancel: boolean;
};

/** Quién cancela: el alumno (o su apoderado o el admin por él) o el profe. */
export type CancelledBy = "student" | "teacher";

/** Cómo paga el alumno esta clase. Solo el plan mensual da recuperación. */
export type Billing = "monthly" | "package" | "single";

export type CancellationOutcome = {
  lessonStatus: "cancelled_in_time" | "cancelled_late" | "cancelled_by_teacher";
  chargeStudent: boolean;
  payTeacher: boolean;
  /** Recuperación para el alumno, o null si no corresponde. */
  makeup: null | {
    reason: "cancelled_in_time" | "teacher_cancelled";
    /** Último día para usarla, "YYYY-MM-DD" en hora de Chile. */
    expiresOn: string;
  };
};

/**
 * Qué pasa cuando se cancela una clase (sección 3 de la SPEC):
 * - Alumno con ≥ ventana de anticipación: gratis; en plan mensual, recuperación.
 * - Alumno con < ventana: cuenta como dictada (se cobra; al profe se le paga
 *   según payTeacherOnLateCancel). Sin recuperación.
 * - Profe: no se cobra, no se le paga y el alumno recibe recuperación
 *   (cualquiera sea su forma de pago).
 *
 * @throws RangeError si el alumno intenta cancelar una clase que ya empezó
 *   (eso es una inasistencia, no una cancelación).
 */
export function cancellationOutcome(
  lessonStart: Date,
  now: Date,
  settings: CancellationSettings,
  cancelledBy: CancelledBy,
  billing: Billing,
): CancellationOutcome {
  // 1. Si cancela el profe, el alumno no pierde nada (aunque la clase ya haya empezado).
  if (cancelledBy === "teacher") {
    return {
      lessonStatus: "cancelled_by_teacher",
      chargeStudent: false,
      payTeacher: false,
      makeup: { reason: "teacher_cancelled", expiresOn: makeupExpiresOn(lessonStart, settings) },
    };
  }

  // 2. Una clase que ya empezó no se cancela: es una inasistencia.
  const noticeMs = lessonStart.getTime() - now.getTime();
  if (noticeMs <= 0) {
    throw new RangeError("La clase ya empezó: no se puede cancelar.");
  }

  // 3. Justo en el límite todavía es a tiempo (>=).
  const inTime = noticeMs >= settings.cancellationWindowHours * HOUR_MS;
  if (inTime) {
    return {
      lessonStatus: "cancelled_in_time",
      chargeStudent: false,
      payTeacher: false,
      makeup:
        billing === "monthly"
          ? { reason: "cancelled_in_time", expiresOn: makeupExpiresOn(lessonStart, settings) }
          : null,
    };
  }

  // 4. Tarde: cuenta como dictada.
  return {
    lessonStatus: "cancelled_late",
    chargeStudent: true,
    payTeacher: settings.payTeacherOnLateCancel,
    makeup: null,
  };
}

const HOUR_MS = 60 * 60 * 1000;

/** Fecha de la clase en Chile + días de validez, como "YYYY-MM-DD". */
function makeupExpiresOn(lessonStart: Date, settings: CancellationSettings): string {
  const lessonDayInChile = new TZDate(lessonStart, SCHOOL_TIMEZONE);
  return format(addDays(lessonDayInChile, settings.makeupValidityDays), "yyyy-MM-dd");
}
