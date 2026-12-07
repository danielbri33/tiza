/**
 * Envío de correos. En desarrollo se imprimen en la terminal; el envío real
 * con Resend + React Email llega en la Fase 7 (misma firma).
 */
export type Email = {
  to: string;
  subject: string;
  text: string;
};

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
