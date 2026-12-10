import { Resend } from "resend";

import { emailEnv } from "@/lib/env";
import { realEmail } from "@/lib/no-email";

/**
 * Envío de correos. Con RESEND_API_KEY se envían con Resend (React Email arma
 * el HTML); sin ella se imprimen en la terminal (desarrollo y tests).
 */
export type Email = {
  to: string;
  subject: string;
  /** Versión en texto plano (siempre). */
  text: string;
  /** Versión HTML (React Email), opcional. */
  html?: string;
};

export type SendOptions = {
  /**
   * Clave para que el proveedor no mande dos veces el mismo correo si se
   * reintenta (Resend la recuerda 24 h). Ver sendEmailOnce.
   */
  idempotencyKey?: string;
};

/** Quien envía: en la app, sendEmail; en tests, un doble que los guarda. */
export type EmailSender = (email: Email, options?: SendOptions) => Promise<void>;

/** Error del proveedor de correo (se registra y la tarea reintenta). */
export class EmailError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailError";
  }
}

/** Lo mínimo del cliente de Resend que usamos (así se puede probar con un doble). */
export type ResendLike = {
  emails: {
    send(
      payload: { from: string; to: string; subject: string; text: string; html?: string },
      options?: { idempotencyKey?: string },
    ): Promise<{ data: { id: string } | null; error: { message: string } | null }>;
  };
};

/** Envía con Resend. Lanza EmailError si Resend responde con error. */
export function resendSender(client: ResendLike, from: string): EmailSender {
  return async (email, options = {}) => {
    const { error } = await client.emails.send(
      {
        from,
        to: email.to,
        subject: email.subject,
        text: email.text,
        ...(email.html ? { html: email.html } : {}),
      },
      options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : undefined,
    );
    if (error) throw new EmailError(`Resend no aceptó el correo: ${error.message}`);
  };
}

/** Imprime el correo en la terminal (sin enviarlo). */
export const consoleSender: EmailSender = async (email) => {
  console.info(
    [
      "",
      "┌─ Correo (desarrollo: no se envía) ─────────────────",
      `│ Para:   ${email.to}`,
      `│ Asunto: ${email.subject}`,
      "│",
      ...email.text.split("\n").map((line) => `│ ${line}`),
      "└─────────────────────────────────────────────────────",
    ].join("\n"),
  );
};

let cached: { key: string; sender: EmailSender } | undefined;

/** El envío configurado: Resend si hay RESEND_API_KEY, si no la terminal. */
export function defaultSender(): EmailSender {
  const { apiKey, from } = emailEnv();
  if (!apiKey) return consoleSender;
  const key = `${apiKey}|${from}`;
  if (cached?.key !== key) cached = { key, sender: resendSender(new Resend(apiKey), from) };
  return cached.sender;
}

export async function sendEmail(email: Email, options?: SendOptions): Promise<void> {
  if (realEmail(email.to) === null) return; // alumno sin correo: no hay a quién escribirle
  return defaultSender()(email, options);
}
