import { applyDiscount } from "./discount";
import { prorate } from "./prorate";

/** Período de cobro "YYYY-MM". */
export type Period = string;

const PERIOD = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function parsePeriod(period: Period): { year: number; month: number } {
  const match = PERIOD.exec(period);
  if (!match) throw new RangeError(`Período inválido: "${period}" (se espera YYYY-MM).`);
  return { year: Number(match[1]), month: Number(match[2]) };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Primer y último día del período, "YYYY-MM-DD". */
export function periodBounds(period: Period): { first: string; last: string } {
  const { year, month } = parsePeriod(period);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { first: `${period}-01`, last: `${period}-${pad(days)}` };
}

/**
 * Fecha de vencimiento del cargo: el día `dueDay` del período. Si el mes es
 * más corto (ej. día 31 en febrero), vence el último día del mes.
 */
export function dueDateOf(period: Period, dueDay: number): string {
  const { last } = periodBounds(period);
  const lastDay = Number(last.slice(8));
  return `${period}-${pad(Math.min(Math.max(dueDay, 1), lastDay))}`;
}

/** Período siguiente: "2026-12" → "2027-01". */
export function nextPeriod(period: Period): Period {
  const { year, month } = parsePeriod(period);
  return month === 12 ? `${year + 1}-01` : `${year}-${pad(month + 1)}`;
}

export type MonthlyChargeInput = {
  /** Precio del plan mensual. */
  price: number;
  /** Fechas ("YYYY-MM-DD") de las clases del grupo en el mes (sin feriados). */
  lessonDates: readonly string[];
  /** Vigencia de la inscripción, "YYYY-MM-DD"; endsOn null = sigue. */
  enrollmentStartsOn: string;
  enrollmentEndsOn: string | null;
  /** Descuentos del alumno, en puntos base. Se aplica solo el mayor. */
  discountsBp: readonly number[];
};

export type MonthlyCharge = {
  lessonsInMonth: number;
  lessonsCharged: number;
  /** Precio (prorrateado si corresponde), antes del descuento. */
  gross: number;
  discountBp: number;
  discount: number;
  /** Lo que se le cobra al alumno. */
  net: number;
};

/**
 * Cuánto se cobra a una inscripción en un mes (sección 5 de la SPEC):
 * - Solo las clases dentro de la vigencia de la inscripción (entra o sale a
 *   mitad de mes → proporcional, con prorate).
 * - Si tiene varios descuentos, se aplica solo el mayor (decidido el 2026-12-08).
 */
export function monthlyCharge(input: MonthlyChargeInput): MonthlyCharge {
  const lessonsInMonth = input.lessonDates.length;
  const lessonsCharged = input.lessonDates.filter(
    (d) =>
      d >= input.enrollmentStartsOn &&
      (input.enrollmentEndsOn === null || d <= input.enrollmentEndsOn),
  ).length;
  const gross = prorate(input.price, lessonsInMonth, lessonsCharged);
  const discountBp = Math.max(0, ...input.discountsBp);
  const { discount, net } = applyDiscount(gross, discountBp);
  return { lessonsInMonth, lessonsCharged, gross, discountBp, discount, net };
}
