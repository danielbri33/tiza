import { sendPaymentReminderEmail } from "@/modules/billing/application/reminder-emails";

import type { OutboxHandlers } from "../application/outbox";

/**
 * Qué hace el procesador con cada tipo de evento del outbox. Los tipos que no
 * están aquí se dan por publicados (los leen el panel en vivo y la auditoría).
 */
export const outboxHandlers: OutboxHandlers = {
  "payment.reminder": sendPaymentReminderEmail,
};
