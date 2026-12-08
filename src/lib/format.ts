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
