/** Estados de asistencia de un alumno en una clase. */
export type Attendance = "pending" | "present" | "absent_notice" | "absent_no_notice";

/**
 * Faltas seguidas "sin aviso" al final del historial (más reciente primero).
 * Las clases aún sin marcar no cortan ni suman la racha; una presencia o una
 * ausencia avisada la cortan. (Se avisa al apoderado del alumno que "no llega";
 * la ausencia con aviso ya la conoce la familia.)
 */
export function absenceStreak(newestFirst: readonly Attendance[]): number {
  let streak = 0;
  for (const status of newestFirst) {
    if (status === "pending") continue;
    if (status !== "absent_no_notice") break;
    streak++;
  }
  return streak;
}

/**
 * ¿Hay que avisar ahora? Solo cuando la racha llega justo al umbral, para no
 * repetir el aviso en cada falta siguiente.
 */
export function shouldAlertAbsences(
  newestFirst: readonly Attendance[],
  threshold: number,
): boolean {
  return threshold > 0 && absenceStreak(newestFirst) === threshold;
}
