/**
 * Notas chilenas de 1,0 a 7,0, guardadas en décimas (55 = 5,5).
 * Funciones puras.
 */

export const MIN_GRADE_TENTHS = 10;
export const MAX_GRADE_TENTHS = 70;

/**
 * Lee una nota escrita por el profe: "5,5", "5.5", "5" o " 7,0 ".
 * Devuelve décimas, o null si no es una nota válida (fuera de 1,0–7,0,
 * más de un decimal o texto raro).
 */
export function parseGrade(text: string): number | null {
  const match = /^([1-7])(?:[.,](\d))?$/.exec(text.trim());
  if (!match) return null;
  const tenths = Number(match[1]) * 10 + Number(match[2] ?? 0);
  return tenths >= MIN_GRADE_TENTHS && tenths <= MAX_GRADE_TENTHS ? tenths : null;
}

/** 55 → "5,5"; 70 → "7,0". */
export function formatGrade(tenths: number): string {
  return `${Math.floor(tenths / 10)},${tenths % 10}`;
}

export type SubmissionStatus = "pending" | "submitted" | "graded" | "missing";

/**
 * Estado que se muestra: una pendiente cuya fecha de entrega ya pasó se ve
 * como "missing" aunque la tarea programada aún no la haya marcado.
 * Las fechas son "YYYY-MM-DD" en hora de Chile (comparables como texto).
 */
export function effectiveStatus(
  status: SubmissionStatus,
  dueOn: string,
  today: string,
): SubmissionStatus {
  return status === "pending" && dueOn < today ? "missing" : status;
}

/** ¿Se entregó después del día de entrega? (fechas en hora de Chile). */
export function isLate(submittedOn: string | null, dueOn: string): boolean {
  return submittedOn !== null && submittedOn > dueOn;
}
