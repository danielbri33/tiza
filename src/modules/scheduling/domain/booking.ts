/**
 * Reglas puras de la reserva puntual: cuánto dura una retención y de qué
 * paquete se descuentan los minutos.
 */

/** Minutos que un horario queda retenido mientras se confirma o paga (por defecto). */
export const HOLD_MINUTES = 10;

export function holdExpiresAt(now: Date, minutes: number = HOLD_MINUTES): Date {
  return new Date(now.getTime() + minutes * 60_000);
}

/**
 * Estados de clase que consumen créditos del paquete. La cancelación a tiempo
 * y la cancelada por el profe los devuelven; la cancelación tardía no.
 */
const CONSUMES = new Set(["scheduled", "completed", "cancelled_late"]);

export type PackageLesson = { status: string; startsAt: Date; endsAt: Date };

export function minutesUsed(lessons: readonly PackageLesson[]): number {
  return lessons
    .filter((l) => CONSUMES.has(l.status))
    .reduce((sum, l) => sum + Math.round((l.endsAt.getTime() - l.startsAt.getTime()) / 60_000), 0);
}

export type PackageCandidate = {
  id: string;
  /** Si el paquete es para un profe en particular. */
  teacherId: string | null;
  creditsMinutesTotal: number;
  /** "YYYY-MM-DD" (último día en que se puede usar). */
  expiresOn: string;
  lessons: readonly PackageLesson[];
};

export function remainingMinutes(pkg: PackageCandidate): number {
  return pkg.creditsMinutesTotal - minutesUsed(pkg.lessons);
}

/**
 * Paquete del que se descuenta una clase: del mismo profe (o sin profe),
 * vigente el día de la clase y con minutos suficientes. Si hay varios, el que
 * vence primero, para no perder créditos. `null` si ninguno sirve.
 */
export function pickPackage(
  packages: readonly PackageCandidate[],
  lesson: { teacherId: string; localDate: string; minutes: number },
): PackageCandidate | null {
  const usable = packages.filter(
    (p) =>
      (p.teacherId === null || p.teacherId === lesson.teacherId) &&
      p.expiresOn >= lesson.localDate &&
      remainingMinutes(p) >= lesson.minutes,
  );
  usable.sort((a, b) => a.expiresOn.localeCompare(b.expiresOn) || a.id.localeCompare(b.id));
  return usable[0] ?? null;
}
