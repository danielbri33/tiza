import { withholdingAt } from "./withholding";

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
  if (!Number.isInteger(withholdingBp) || withholdingBp < 0 || withholdingBp > 10000) {
    throw new RangeError("La retención debe ser un entero entre 0 y 10000 puntos base.");
  }
  if (adjustments.some((a) => !Number.isInteger(a.amount))) {
    throw new RangeError("Los ajustes deben ser CLP enteros.");
  }

  const marksByLesson = new Map<string, AttendanceStatus[]>();
  for (const mark of attendance) {
    const marks = marksByLesson.get(mark.lessonId) ?? [];
    marks.push(mark.attendance);
    marksByLesson.set(mark.lessonId, marks);
  }

  const lines: PayrollLineResult[] = [];
  for (const lesson of lessons) {
    const rule = ruleFor(lesson, marksByLesson.get(lesson.id) ?? [], settings);
    if (rule === null) continue;

    // `??` y no `||`: una excepción de 0 es una tarifa válida.
    const hourlyRate = rates.byKind[lesson.kind] ?? rates.defaultHourlyRate;
    if (!isCount(lesson.minutes)) throw new RangeError("Los minutos deben ser un entero ≥ 0.");
    if (!isCount(hourlyRate)) throw new RangeError("La tarifa debe ser un entero ≥ 0.");

    lines.push({
      lessonId: lesson.id,
      minutes: lesson.minutes,
      hourlyRate,
      amount: Math.floor((lesson.minutes * hourlyRate) / 60),
      rule,
    });
  }

  const linesTotal = lines.reduce((sum, l) => sum + l.amount, 0);
  const adjustmentsTotal = adjustments.reduce((sum, a) => sum + a.amount, 0);
  const gross = linesTotal + adjustmentsTotal;
  if (gross < 0) throw new RangeError("Los ajustes no pueden dejar el bruto bajo 0.");

  const withholding = withholdingAt(gross, withholdingBp);
  return { lines, linesTotal, adjustmentsTotal, gross, withholding, net: gross - withholding };
}

function isCount(n: number): boolean {
  return Number.isInteger(n) && n >= 0;
}

/** La regla con que se paga la clase, o null si no se paga. */
function ruleFor(
  lesson: PayrollLesson,
  marks: readonly AttendanceStatus[],
  settings: PayrollSettings,
): PayrollRule | null {
  switch (lesson.status) {
    case "completed":
      if (lesson.kind === "group") return "lesson_completed"; // el profe la dictó
      if (marks.length === 0 || marks.some((m) => m === "present" || m === "pending")) {
        return "lesson_completed";
      }
      if (marks.includes("absent_no_notice")) {
        return settings.payTeacherOnNoShow ? "student_no_show" : null;
      }
      return null; // avisó: no se paga
    case "cancelled_late":
      return settings.payTeacherOnLateCancel ? "late_cancellation" : null;
    case "scheduled":
    case "cancelled_in_time":
    case "cancelled_by_teacher":
      return null;
  }
}
