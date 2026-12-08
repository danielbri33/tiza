import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";

/**
 * Hora de reloj en Santiago sin zona ("2026-12-07T17:00:00"). FullCalendar la
 * muestra tal cual si trabaja en UTC, así no depende de la zona del navegador.
 */
export function wallTimeCL(date: Date): string {
  return format(new TZDate(date, "America/Santiago"), "yyyy-MM-dd'T'HH:mm:ss");
}
