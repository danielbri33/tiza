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
  // TODO(tú): implementar. Lo que debe hacer:
  //  1. Si cancela el profe: cancelled_by_teacher, sin cobro ni pago, con
  //     recuperación "teacher_cancelled" (aunque la clase ya haya empezado:
  //     el profe pudo no llegar).
  //  2. Si cancela el alumno y la clase ya empezó (now >= lessonStart):
  //     lanzar RangeError.
  //  3. Calcular la anticipación en horas: (lessonStart - now). Si es mayor
  //     o IGUAL a cancellationWindowHours → a tiempo; si no → tarde.
  //  4. A tiempo: sin cobro ni pago; recuperación "cancelled_in_time" solo
  //     si billing === "monthly".
  //  5. Tarde: se cobra, payTeacher = settings.payTeacherOnLateCancel, sin
  //     recuperación.
  //  6. expiresOn = fecha de la clase EN CHILE + makeupValidityDays.
  //     Ojo: una clase a las 23:30 del 31 de diciembre en Chile ya es 1 de
  //     enero en UTC. Pista: TZDate y addDays / format de date-fns.
  void lessonStart;
  void now;
  void settings;
  void cancelledBy;
  void billing;
  throw new Error("cancellationOutcome: pendiente de implementar");
}
