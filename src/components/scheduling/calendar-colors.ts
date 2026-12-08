/**
 * Colores para distinguir profes en el calendario general. Todos tienen
 * contraste ≥ 4,5:1 con texto blanco (WCAG AA).
 */
export const TEACHER_COLORS = [
  "#0f766e",
  "#1d4ed8",
  "#7c3aed",
  "#b45309",
  "#be123c",
  "#4d7c0f",
  "#0e7490",
  "#a21caf",
] as const;

export function teacherColor(index: number): string {
  return TEACHER_COLORS[
    ((index % TEACHER_COLORS.length) + TEACHER_COLORS.length) % TEACHER_COLORS.length
  ]!;
}

const CANCELLED = new Set(["cancelled_in_time", "cancelled_late", "cancelled_by_teacher"]);

export const isCancelled = (status: string) => CANCELLED.has(status);

export const LESSON_STATUS_LABEL: Record<string, string> = {
  scheduled: "Programada",
  completed: "Dictada",
  cancelled_in_time: "Cancelada",
  cancelled_late: "Cancelada tarde",
  cancelled_by_teacher: "Cancelada por el profe",
};
