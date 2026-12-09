import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { es } from "date-fns/locale";

const clp = new Intl.NumberFormat("es-CL", {
  style: "currency",
  currency: "CLP",
  maximumFractionDigits: 0,
});

/**
 * Formatea un monto en pesos chilenos enteros: 15000 → "$15.000".
 * Rechaza decimales porque los montos siempre se guardan como enteros.
 */
export function formatCLP(amount: number): string {
  if (!Number.isSafeInteger(amount)) {
    throw new RangeError(`El monto debe ser un entero en CLP (recibido: ${amount}).`);
  }
  return clp.format(amount);
}

const SANTIAGO = "America/Santiago";

/**
 * Fecha (guardada en UTC) como se ve en Chile: "14 dic 2026".
 * Usa la zona America/Santiago, con su horario de verano.
 */
export function formatDateCL(date: Date): string {
  return format(new TZDate(date, SANTIAGO), "d MMM yyyy", { locale: es });
}

/** Fecha y hora en Chile: "14 dic 2026, 12:00". */
export function formatDateTimeCL(date: Date): string {
  return format(new TZDate(date, SANTIAGO), "d MMM yyyy, HH:mm", { locale: es });
}

/** Solo la hora en Chile: "17:00". */
export function formatTimeCL(date: Date): string {
  return format(new TZDate(date, SANTIAGO), "HH:mm");
}

/** Día con nombre en Chile: "lunes 14 de diciembre". */
export function formatWeekdayCL(date: Date): string {
  return format(new TZDate(date, SANTIAGO), "EEEE d 'de' MMMM", { locale: es });
}

/** Clave de día en Chile ("YYYY-MM-DD"), para agrupar por fecha local. */
export function localDateKey(date: Date): string {
  return format(new TZDate(date, SANTIAGO), "yyyy-MM-dd");
}

/**
 * Lee un monto en pesos escrito por una persona: "45000", "45.000" o "$ 45.000".
 * Devuelve null si no es un entero positivo bien escrito (ej. "45,5" o "4.50").
 */
export function parseCLPInput(text: string): number | null {
  const clean = text.trim().replace(/^\$\s*/, "");
  if (!/^(\d+|\d{1,3}(\.\d{3})+)$/.test(clean)) return null;
  const amount = Number(clean.replaceAll(".", ""));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}
