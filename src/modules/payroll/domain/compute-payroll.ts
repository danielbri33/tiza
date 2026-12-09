export type LessonKind = "group" | "individual";

export type LessonStatus =
  "scheduled" | "completed" | "cancelled_in_time" | "cancelled_late" | "cancelled_by_teacher";

export type AttendanceStatus = "pending" | "present" | "absent_notice" | "absent_no_notice";

/** Una clase del profe en el período. `minutes` = duración agendada. */
export type PayrollLesson = { id: string; kind: LessonKind; status: LessonStatus; minutes: number };

/** La asistencia de un alumno a una clase. */
export type PayrollAttendance = { lessonId: string; attendance: AttendanceStatus };

/** Tarifa por hora del profe y sus excepciones por tipo de clase (CLP enteros). */
export type PayrollRates = {
  defaultHourlyRate: number;
  byKind: Partial<Record<LessonKind, number>>;
};

/** Reglas de la academia (`organizations.settings`). */
export type PayrollSettings = { payTeacherOnNoShow: boolean; payTeacherOnLateCancel: boolean };

/** Ajuste con motivo; positivo suma, negativo descuenta. */
export type PayrollAdjustmentInput = { amount: number };

export type PayrollRule = "lesson_completed" | "student_no_show" | "late_cancellation";

export type PayrollLineResult = {
  lessonId: string;
  minutes: number;
  hourlyRate: number;
  amount: number;
  rule: PayrollRule;
};

export type PayrollResult = {
  lines: PayrollLineResult[];
  /** Suma de las líneas. */
  linesTotal: number;
  /** Suma de los ajustes (puede ser negativa). */
  adjustmentsTotal: number;
  /** linesTotal + adjustmentsTotal. */
  gross: number;
  withholding: number;
  /** gross − withholding. */
  net: number;
};

/**
 * Liquidación de un profe en un período (sección 4 de la SPEC).
 *
 * Qué clases se pagan (una línea por clase pagada, en el orden recibido):
 * - `completed` grupal → se paga siempre (`lesson_completed`), aunque no llegue nadie.
 * - `completed` individual:
 *   - alumno presente, o sin registros de asistencia → `lesson_completed`;
 *   - ausente sin aviso → `student_no_show`, solo si `payTeacherOnNoShow`;
 *   - ausente con aviso → no se paga.
 * - `cancelled_late` → `late_cancellation`, solo si `payTeacherOnLateCancel`.
 * - `cancelled_by_teacher`, `cancelled_in_time` y `scheduled` → no se pagan.
 *
 * Montos:
 * - Tarifa: la excepción de `rates.byKind` para el tipo de clase (aunque sea 0);
 *   si no hay, `rates.defaultHourlyRate`.
 * - Cada línea: minutes × hourlyRate ÷ 60, redondeado hacia abajo.
 * - gross = suma de líneas + suma de ajustes.
 * - withholding = gross × withholdingBp ÷ 10000, redondeado hacia abajo.
 * - net = gross − withholding.
 *
 * - No modifica los arreglos recibidos.
 * - @throws RangeError si minutos, tarifas o ajustes no son enteros (minutos y
 *   tarifas además ≥ 0), si withholdingBp no es un entero entre 0 y 10000, o si
 *   el bruto queda negativo.
 */
export function computePayroll(
  lessons: readonly PayrollLesson[],
  attendance: readonly PayrollAttendance[],
  rates: PayrollRates,
  settings: PayrollSettings,
  adjustments: readonly PayrollAdjustmentInput[],
  withholdingBp: number,
): PayrollResult {
  // TODO(tú):
  // 1. Valida withholdingBp y los ajustes.
  // 2. Agrupa la asistencia por lessonId (un Map sirve).
  // 3. Para cada clase decide la regla (o que no se paga) con las reglas de arriba.
  //    Tip: una función chica `ruleFor(lesson, marks, settings): PayrollRule | null`.
  // 4. Si se paga: tarifa (ojo con `??` vs `||` para la excepción de 0), valida
  //    minutos y tarifa, y calcula el monto redondeado hacia abajo.
  // 5. Suma líneas y ajustes; si el bruto queda < 0, RangeError.
  // 6. Retención y líquido.
  void lessons;
  void attendance;
  void rates;
  void settings;
  void adjustments;
  void withholdingBp;
  throw new Error("TODO(tú): computePayroll");
}
