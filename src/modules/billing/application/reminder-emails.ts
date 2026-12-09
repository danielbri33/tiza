import { z } from "zod";

import { withOrg } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { sendEmailOnce } from "@/modules/notifications/application/email-deliveries";
import {
  type OutboxHandler,
  PermanentOutboxError,
} from "@/modules/notifications/application/outbox";

import { paymentReminderEmail } from "../infrastructure/payment-reminder-email";
import { reminderRecipients } from "./delinquency";

/** Un recordatorio que se quedó atascado más que esto ya no se manda (sería confuso). */
export const PAYMENT_REMINDER_MAX_AGE_MS = 48 * 3_600_000;

const payloadSchema = z.object({
  student_id: z.uuid(),
  kind: z.enum(["before_due", "due_today", "overdue_7"]),
  due_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amount: z.number().int().positive(),
});

/**
 * Manejador de `payment.reminder`: manda el correo al apoderado que paga (o a
 * quien corresponda, igual que la campanita). Cada correo tiene su clave, así
 * que un reintento no lo repite.
 */
export const sendPaymentReminderEmail: OutboxHandler = async (event, { client, now, send }) => {
  const parsed = payloadSchema.safeParse(event.payload);
  if (!parsed.success) throw new PermanentOutboxError("payment.reminder con datos inválidos");
  if (now.getTime() - event.createdAt.getTime() > PAYMENT_REMINDER_MAX_AGE_MS) return;
  const p = parsed.data;
  const orgId = event.organizationId;

  const data = await withOrg(
    orgId,
    async (tx) => ({
      organization: await tx.organization.findUniqueOrThrow({
        where: { id: orgId },
        select: { name: true },
      }),
      recipients: await reminderRecipients(tx, p.student_id),
    }),
    { client },
  );
  if (!data.recipients) return; // el alumno ya no existe

  const failures: string[] = [];
  for (const person of data.recipients.people) {
    const email = await paymentReminderEmail(person.email, {
      kind: p.kind,
      organizationName: data.organization.name,
      recipientName: person.name,
      studentName: data.recipients.studentName,
      amount: p.amount,
      dueOn: p.due_on,
      paymentsUrl: `${appUrl()}/familia/pagos`,
    });
    const result = await sendEmailOnce(
      orgId,
      `payment-reminder:${p.student_id}:${p.kind}:${p.due_on}:${person.id}`,
      email,
      { client, send, now },
    );
    if (result === "failed" || result === "in_progress") failures.push(`${person.id}: ${result}`);
  }
  // Los que salieron no se repiten; el reintento solo manda los que faltan.
  if (failures.length > 0) throw new Error(`Correo pendiente (${failures.join(", ")})`);
};
