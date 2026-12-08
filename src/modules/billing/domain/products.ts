import { addDays, format, parseISO } from "date-fns";

import { receivable } from "./accounts";
import type { JournalLineInput } from "./journal";

/** El precio del plan de clase suelta es por esta cantidad de minutos. */
export const SINGLE_CLASS_BASE_MINUTES = 60;

/**
 * Precio de una clase suelta según su duración: proporcional al precio del
 * plan (que es por 60 min), redondeado hacia abajo. 22.000 × 90/60 = 33.000.
 * Sin descuentos: solo el plan mensual los lleva (decidido el 2026-12-08).
 */
export function singleClassPrice(planPrice: number, durationMinutes: number): number {
  if (!Number.isInteger(planPrice) || planPrice < 0) {
    throw new RangeError("El precio debe ser un entero ≥ 0.");
  }
  if (!Number.isInteger(durationMinutes) || durationMinutes <= 0) {
    throw new RangeError("La duración debe ser un entero > 0.");
  }
  return Math.floor((planPrice * durationMinutes) / SINGLE_CLASS_BASE_MINUTES);
}

/** Último día de uso de un paquete: compra + días de vigencia ("YYYY-MM-DD"). */
export function packageExpiresOn(purchasedOn: string, validityDays: number): string {
  if (!Number.isInteger(validityDays) || validityDays <= 0) {
    throw new RangeError("La vigencia debe ser un entero > 0.");
  }
  return format(addDays(parseISO(purchasedOn), validityDays), "yyyy-MM-dd");
}

/** Asiento de una venta: el alumno queda debiendo y se reconoce el ingreso. */
export function saleLines(
  studentId: string,
  amount: number,
  revenueAccount: string,
): JournalLineInput[] {
  return [
    { account: receivable(studentId), debit: amount, credit: 0 },
    { account: revenueAccount, debit: 0, credit: amount },
  ];
}
