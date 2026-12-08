import type { CancellationOutcome } from "@/modules/scheduling/domain/cancellation";

export const ATTENDANCE_LABEL: Record<string, string> = {
  pending: "Pendiente",
  present: "Presente",
  absent_notice: "Ausente con aviso",
  absent_no_notice: "Ausente sin aviso",
};

export const EVENT_LABEL: Record<string, string> = {
  created: "Clase creada",
  cancelled: "Clase cancelada",
  attendee_cancelled: "Ausencia avisada",
  rescheduled: "Clase reagendada",
  makeup_joined: "Se sumó con una recuperación",
  attendance_marked: "Asistencia marcada",
  attendance_corrected: "Asistencia corregida",
};

/** "17 de enero de 2027" desde "2027-01-17". */
function longDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const months = [
    "enero",
    "febrero",
    "marzo",
    "abril",
    "mayo",
    "junio",
    "julio",
    "agosto",
    "septiembre",
    "octubre",
    "noviembre",
    "diciembre",
  ];
  return `${d} de ${months[(m ?? 1) - 1]} de ${y}`;
}

/**
 * Consecuencias de una cancelación en palabras, para mostrarlas antes de
 * confirmar. `attendeeOnly`: es un alumno dentro de un grupo (la clase sigue).
 */
export function outcomeLines(outcome: CancellationOutcome, attendeeOnly: boolean): string[] {
  const lines: string[] = [];
  switch (outcome.lessonStatus) {
    case "cancelled_by_teacher":
      lines.push("La clase se cancela para todos. No se cobra y no se le paga al profe.");
      break;
    case "cancelled_in_time":
      lines.push(
        attendeeOnly
          ? "Queda como ausente con aviso. La clase sigue para el resto del grupo."
          : "Se cancela a tiempo: no se cobra.",
      );
      break;
    case "cancelled_late":
      lines.push(
        attendeeOnly
          ? "Avisa con menos del plazo: queda como ausente con aviso y la clase cuenta como dictada."
          : "Se cancela con menos del plazo: cuenta como dictada y se cobra.",
      );
      break;
  }
  if (outcome.makeup) {
    lines.push(
      outcome.lessonStatus === "cancelled_by_teacher"
        ? `Cada alumno recibe una recuperación que vence el ${longDate(outcome.makeup.expiresOn)}.`
        : `Recibe una recuperación que vence el ${longDate(outcome.makeup.expiresOn)}.`,
    );
  } else if (outcome.lessonStatus !== "cancelled_by_teacher") {
    lines.push("No genera recuperación.");
  }
  return lines;
}
