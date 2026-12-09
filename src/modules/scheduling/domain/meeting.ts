/** Enlace de clases online (SPEC §6). Funciones puras. */

export type MeetingProvider = "google_meet" | "fixed_link";

/** Desde cuántos minutos antes el enlace se muestra destacado. */
export const MEETING_HIGHLIGHT_MINUTES = 15;

const MAX_URL_LENGTH = 500;

/** ¿Es un enlace de sala válido? Solo https y hasta 500 caracteres. */
export function isMeetingUrl(value: string): boolean {
  if (value.length > MAX_URL_LENGTH) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.includes(".");
  } catch {
    return false;
  }
}

/**
 * Qué proveedor usar para una clase online:
 * 1. Google Meet, si el profe lo conectó y hay permiso vigente.
 * 2. Su enlace fijo, si lo pegó.
 * 3. Ninguno: la clase queda "sin enlace" (se alerta 24 h antes).
 */
export function chooseMeetingProvider(teacher: {
  googleReady: boolean;
  fixedMeetingUrl: string | null;
}): MeetingProvider | null {
  if (teacher.googleReady) return "google_meet";
  if (teacher.fixedMeetingUrl) return "fixed_link";
  return null;
}

/**
 * Cómo mostrar el enlace según la hora:
 * - `upcoming`: falta más de 15 min (se ve, pero discreto).
 * - `open`: desde 15 min antes hasta que termina (botón destacado).
 * - `ended`: la clase ya terminó (no se muestra).
 */
export function meetingLinkState(
  lesson: { startsAt: Date; endsAt: Date },
  now: Date,
): "upcoming" | "open" | "ended" {
  if (now >= lesson.endsAt) return "ended";
  const opensAt = lesson.startsAt.getTime() - MEETING_HIGHLIGHT_MINUTES * 60_000;
  return now.getTime() >= opensAt ? "open" : "upcoming";
}

/** ¿La clase necesita enlace y no lo tiene? (online, agendada, sin enlace) */
export function needsMeetingLink(lesson: {
  modality: "in_person" | "online";
  status: string;
  meetingUrl: string | null;
}): boolean {
  return lesson.modality === "online" && lesson.status === "scheduled" && !lesson.meetingUrl;
}

/** Qué mostrar del enlace de una clase a quien la puede ver. */
export type MeetingInfo =
  /** Presencial, cancelada o ya terminada: nada. */
  | { kind: "none" }
  /** Online y agendada, pero todavía sin enlace. */
  | { kind: "missing" }
  | { kind: "link"; url: string; state: "upcoming" | "open" };

export function meetingInfo(
  lesson: {
    modality: "in_person" | "online";
    status: string;
    meetingUrl: string | null;
    startsAt: Date;
    endsAt: Date;
  },
  now: Date,
): MeetingInfo {
  if (lesson.modality !== "online" || lesson.status !== "scheduled") return { kind: "none" };
  const state = meetingLinkState(lesson, now);
  if (state === "ended") return { kind: "none" };
  if (!lesson.meetingUrl) return { kind: "missing" };
  return { kind: "link", url: lesson.meetingUrl, state };
}
