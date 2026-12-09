/**
 * Envío de correos. En desarrollo se imprimen en la terminal; el envío real
 * con Resend + React Email llega en la Fase 7 (misma firma).
 */
export type Email = {
  to: string;
  subject: string;
  /** Versión en texto plano (siempre). */
  text: string;
  /** Versión HTML (React Email), opcional. */
  html?: string;
};

/** Quien envía: en la app, sendEmail; en tests, un doble que los guarda. */
export type EmailSender = (email: Email) => Promise<void>;

export async function sendEmail(email: Email): Promise<void> {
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
}
