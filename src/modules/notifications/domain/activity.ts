/**
 * "Actividad en vivo" del panel de la academia (funciones puras): qué eventos
 * del outbox se muestran, con qué texto, y el formato de Server-Sent Events.
 * Solo se muestra el rótulo y, si viene, el monto: nunca el payload completo.
 */

const LABELS = {
  "lesson.booked": "Nueva reserva",
  "lesson.cancelled": "Clase cancelada",
  "lesson.rescheduled": "Clase reagendada",
  "attendance.marked": "Asistencia marcada",
  "enrollment.created": "Nueva inscripción a un grupo",
  "package.sold": "Paquete vendido",
  "payment.received": "Pago recibido",
  "transfer.reported": "Transferencia informada",
  "transfer.rejected": "Transferencia rechazada",
  "refund.requested": "Devolución solicitada",
  "invitation.accepted": "Invitación aceptada",
  "submission.submitted": "Tarea entregada",
  "payroll.approved": "Liquidación aprobada",
  "monthly_report.sent": "Reporte mensual enviado",
} as const satisfies Record<string, string>;

export type ActivityType = keyof typeof LABELS;

/** Tipos de evento que aparecen en la actividad (para filtrar en la consulta). */
export const ACTIVITY_TYPES = Object.keys(LABELS) as ActivityType[];

export type ActivityItem = {
  /** Id del evento en el outbox (texto: es un bigint). */
  id: string;
  type: ActivityType;
  label: string;
  /** CLP enteros, si el evento trae un monto. */
  amount: number | null;
  /** ISO 8601. */
  at: string;
};

const isActivityType = (type: string): type is ActivityType => Object.hasOwn(LABELS, type);

/** Convierte un evento del outbox en un ítem de actividad, o null si no se muestra. */
export function activityItem(event: {
  id: bigint;
  type: string;
  payload: unknown;
  createdAt: Date;
}): ActivityItem | null {
  if (!isActivityType(event.type)) return null;
  const raw =
    typeof event.payload === "object" && event.payload !== null
      ? (event.payload as Record<string, unknown>).amount
      : undefined;
  const amount = typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  return {
    id: event.id.toString(),
    type: event.type,
    label: LABELS[event.type],
    amount,
    at: event.createdAt.toISOString(),
  };
}

/**
 * Lee un id de evento (cabecera Last-Event-ID o ?after=). Solo enteros
 * positivos en texto; cualquier otra cosa → null.
 */
export function parseEventId(value: string | null | undefined): bigint | null {
  if (!value || !/^\d{1,19}$/.test(value)) return null;
  const id = BigInt(value);
  return id > 0n && id <= 9_223_372_036_854_775_807n ? id : null;
}

/** Un mensaje SSE con id (el navegador lo devuelve en Last-Event-ID al reconectar). */
export function sseMessage(id: string, data: unknown): string {
  return `id: ${id}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Comentario SSE: mantiene viva la conexión sin generar un evento. */
export const SSE_HEARTBEAT = ": ping\n\n";

/** Le dice al navegador cuánto esperar antes de reconectar. */
export const sseRetry = (ms: number) => `retry: ${ms}\n\n`;
