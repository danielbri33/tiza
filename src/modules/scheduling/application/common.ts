import type { Actor } from "@/modules/identity/domain/permissions";

/** Quién usa un caso de uso de agenda: su espacio y su Actor para can(). */
export type SchedulingMember = { organizationId: string; actor: Actor };

const MESSAGES = {
  forbidden: "No tienes permiso para hacer esto.",
  teacher_not_found: "Ese profe no existe en este espacio.",
  overlap: "Hay dos bloques del mismo día que se pisan.",
  invalid_range: "El término debe ser después del inicio.",
  not_found: "No encontramos lo que buscas en este espacio.",
  group_full: "El grupo ya está lleno.",
  already_enrolled: "Ese alumno ya está inscrito en el grupo.",
  plan_not_monthly: "Los grupos se inscriben con un plan mensual.",
  name_taken: "Ya existe un grupo con ese nombre.",
  slot_unavailable: "Ese horario ya no está disponible. Elige otro.",
  slot_taken: "Alguien tomó ese horario recién. Elige otro.",
  hold_expired: "Pasaron los 10 minutos y el horario se liberó. Elígelo de nuevo.",
  no_credits: "No hay un paquete vigente con minutos suficientes para esta clase.",
  not_cancellable: "Esta clase ya no está programada.",
  already_cancelled: "Ya avisaste la ausencia a esta clase.",
  lesson_started: "La clase ya empezó: eso es una inasistencia, no una cancelación.",
  late_reschedule: "Falta menos del plazo para la clase: ya no se puede reagendar, solo cancelar.",
  group_reschedule: "Las clases de grupo solo las mueve la academia o el profe.",
  makeup_unavailable: "Esa recuperación ya se usó o venció.",
  lesson_full: "Esa clase ya no tiene cupo.",
  attendance_not_started: "La asistencia se marca desde que empieza la clase.",
  attendance_locked: "Pasó el plazo para marcar. Solo la academia puede corregir, con un motivo.",
  reason_required: "Para corregir una asistencia ya cerrada hay que indicar el motivo.",
  not_attendee: "Ese alumno no está en la clase.",
  blocked_by_debt:
    "Hay pagos vencidos hace más de lo que permite la academia. Ponte al día en Pagos para volver a reservar.",
  invalid_meeting_url: "Pega un enlace de sala que empiece con https:// (Zoom, Meet o Teams).",
  google_not_connected: "Primero conecta tu cuenta de Google y acepta el permiso de calendario.",
} as const;

export type SchedulingErrorCode = keyof typeof MESSAGES;

/** Error esperado de agenda (se muestra a la persona). */
export class SchedulingError extends Error {
  constructor(readonly code: SchedulingErrorCode) {
    super(MESSAGES[code]);
    this.name = "SchedulingError";
  }
}
