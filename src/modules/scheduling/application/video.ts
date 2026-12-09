/**
 * Proveedores de enlace para clases online (SPEC §6). Hay dos:
 * - Google Meet (`integrations/infrastructure/google-calendar.ts`): crea un
 *   evento con sala de Meet en el calendario del profe.
 * - Enlace fijo: la sala permanente que pegó el profe (Zoom, Meet, Teams).
 */
export type MeetingRequest = {
  lessonId: string;
  title: string;
  description?: string;
  startsAt: Date;
  endsAt: Date;
};

export type CreatedMeeting = {
  url: string;
  /** Id del evento externo (Google Calendar), si lo hay. */
  eventId: string | null;
};

export interface VideoProvider {
  readonly kind: "google_meet" | "fixed_link";
  /** Crea (o devuelve) la sala de la clase. */
  createMeeting(request: MeetingRequest): Promise<CreatedMeeting>;
  /** La clase cambió de horario. */
  moveMeeting(eventId: string, request: Pick<MeetingRequest, "startsAt" | "endsAt">): Promise<void>;
  /** La clase se canceló. */
  cancelMeeting(eventId: string): Promise<void>;
}

/** Enlace fijo: siempre la misma sala; no hay evento que mover ni borrar. */
export function fixedLinkProvider(url: string): VideoProvider {
  return {
    kind: "fixed_link",
    createMeeting: async () => ({ url, eventId: null }),
    moveMeeting: async () => {},
    cancelMeeting: async () => {},
  };
}
