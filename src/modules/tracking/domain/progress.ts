/** Asistencia del alumno a una clase. `date` es "YYYY-MM-DD" en hora de Chile. */
export type ProgressAttendance = {
  date: string;
  attendance: "pending" | "present" | "absent_notice" | "absent_no_notice";
};

/** Una tarea asignada al alumno. `dueOn` es "YYYY-MM-DD". Nota en décimas (10–70). */
export type ProgressSubmission = {
  dueOn: string;
  status: "pending" | "submitted" | "graded" | "missing";
  scoreTenths: number | null;
};

/** El tema de una clase del alumno. `date` es "YYYY-MM-DD" en hora de Chile. */
export type ProgressNote = { date: string; topic: string };

export type StudentProgress = {
  /** "YYYY-MM" */
  month: string;
  /** Clases con el alumno presente. */
  present: number;
  /** Clases con asistencia marcada (presente o ausente, con o sin aviso). */
  marked: number;
  /** present / marked en puntos base, hacia abajo. null si no hay clases marcadas. */
  attendanceBp: number | null;
  /** Promedio de las notas del mes en décimas (55 = 5,5). null si no hay notas. */
  averageTenths: number | null;
  /** Tareas calificadas que entran al promedio. */
  gradedCount: number;
  /** Tareas entregadas (entregada o calificada). */
  submitted: number;
  /** Tareas del mes (por fecha de entrega). */
  assigned: number;
  /** Temas vistos en el mes, en orden de fecha y sin repetir. */
  topics: string[];
};

/**
 * Progreso de un alumno en un mes (sección 7 de la SPEC).
 *
 * Todo se filtra por el mes `month` ("YYYY-MM"): asistencia y temas por `date`,
 * tareas por `dueOn`.
 *
 * - Asistencia: present / marked × 10000, hacia abajo. Las `pending` no
 *   cuentan; las ausencias con y sin aviso sí. Sin marcadas → null.
 * - Promedio: de las tareas `graded` con nota, en décimas, redondeado hacia
 *   arriba desde 0,05 (39 y 40 → 39,5 → 40). Sin notas → null.
 * - Tareas: `submitted` cuenta las entregadas y las calificadas; `assigned`,
 *   todas las del mes.
 * - Temas: ordenados por fecha; sin vacíos; sin repetir (se comparan sin
 *   espacios a los lados y sin distinguir mayúsculas; queda el primero, recortado).
 *
 * - No modifica los arreglos recibidos.
 * - @throws RangeError si `month` no es "YYYY-MM" válido, o si una nota no es un
 *   entero entre 10 y 70.
 */
export function studentProgress(
  attendance: readonly ProgressAttendance[],
  submissions: readonly ProgressSubmission[],
  notes: readonly ProgressNote[],
  month: string,
): StudentProgress {
  // TODO(tú):
  // 1. Valida `month` con una expresión regular (mes 01–12).
  // 2. Una función `inMonth(date)` que mire si la fecha empieza con `${month}-`.
  // 3. Asistencia: cuenta presentes y marcadas del mes; ojo con dividir por 0.
  // 4. Promedio: valida cada nota; suma en décimas. Para redondear "medio hacia
  //    arriba" sin decimales de coma flotante: Math.floor((2 * suma + n) / (2 * n)).
  // 5. Tareas: entregadas y asignadas del mes.
  // 6. Temas: ordena una COPIA por fecha; usa un Set con la versión normalizada.
  void attendance;
  void submissions;
  void notes;
  void month;
  throw new Error("TODO(tú): studentProgress");
}
