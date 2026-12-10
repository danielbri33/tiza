import { sendPaymentReminderEmail } from "@/modules/billing/application/reminder-emails";
import { sendDeferredInvitationEmail } from "@/modules/identity/application/invitation-email";
import { sheetsHandlers } from "@/modules/integrations/application/sheets";

import type { OutboxHandlers } from "../application/outbox";

/**
 * Qué hace el procesador con cada tipo de evento del outbox. Los tipos que no
 * están aquí se dan por publicados (los leen el panel en vivo y la auditoría).
 * Un tipo tiene un solo manejador: si algún día necesita dos (correo y
 * Sheets), se combinan aquí.
 */
export const outboxHandlers: OutboxHandlers = {
  ...sheetsHandlers(),
  "payment.reminder": sendPaymentReminderEmail,
  "invitation.email_requested": sendDeferredInvitationEmail,
};
