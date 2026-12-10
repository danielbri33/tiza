import { randomUUID } from "node:crypto";

/**
 * La cuenta exige un correo único, pero un alumno menor puede no tener. En ese
 * caso se guarda una dirección interna: ".invalid" está reservado (RFC 2606) y
 * nunca existe, así que nadie puede recibir un enlace de ingreso con ella.
 */
const DOMAIN = "@sin-correo.tiza.invalid";

export const noEmailAddress = () => `alumno-${randomUUID()}${DOMAIN}`;

/** El correo de verdad, o null si es una dirección interna. */
export const realEmail = (email: string): string | null => (email.endsWith(DOMAIN) ? null : email);
