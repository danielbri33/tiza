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

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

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
  if (!MONTH.test(month)) throw new RangeError(`Mes inválido: "${month}" (se espera YYYY-MM).`);
  const inMonth = (date: string) => date.startsWith(`${month}-`);

  // Asistencia: las pendientes no cuentan.
  let present = 0;
  let marked = 0;
  for (const a of attendance) {
    if (!inMonth(a.date) || a.attendance === "pending") continue;
    marked++;
    if (a.attendance === "present") present++;
  }
  const attendanceBp = marked === 0 ? null : Math.floor((present * 10000) / marked);

  // Tareas y promedio.
  let assigned = 0;
  let submitted = 0;
  let scoreSum = 0;
  let gradedCount = 0;
  for (const s of submissions) {
    if (!inMonth(s.dueOn)) continue;
    assigned++;
    if (s.status === "submitted" || s.status === "graded") submitted++;
    if (s.status === "graded" && s.scoreTenths !== null) {
      if (!Number.isInteger(s.scoreTenths) || s.scoreTenths < 10 || s.scoreTenths > 70) {
        throw new RangeError("Las notas deben ser enteros entre 10 y 70 décimas (1,0–7,0).");
      }
      scoreSum += s.scoreTenths;
      gradedCount++;
    }
  }
  // Medio hacia arriba con enteros: floor((2·suma + n) / (2·n)) = round(suma / n).
  const averageTenths =
    gradedCount === 0 ? null : Math.floor((2 * scoreSum + gradedCount) / (2 * gradedCount));

  // Temas: por fecha, sin vacíos ni repetidos (comparación sin mayúsculas ni espacios).
  const seen = new Set<string>();
  const topics: string[] = [];
  const byDate = notes.filter((n) => inMonth(n.date)).sort((a, b) => a.date.localeCompare(b.date));
  for (const n of byDate) {
    const topic = n.topic.trim();
    const key = topic.toLocaleLowerCase("es");
    if (!topic || seen.has(key)) continue;
    seen.add(key);
    topics.push(topic);
  }

  return {
    month,
    present,
    marked,
    attendanceBp,
    averageTenths,
    gradedCount,
    submitted,
    assigned,
    topics,
  };
}
