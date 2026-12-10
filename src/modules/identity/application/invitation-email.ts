import { z } from "zod";

import { withOrg } from "@/lib/db";
import { type Email, type EmailSender, sendEmail } from "@/lib/email";
import { appUrl } from "@/lib/env";
import { formatDateCL } from "@/lib/format";
import { sendEmailOnce } from "@/modules/notifications/application/email-deliveries";
import {
  type OutboxHandler,
  PermanentOutboxError,
} from "@/modules/notifications/application/outbox";

import { ROLE_LABELS } from "../domain/role-home";
import {
  type CreatedInvitation,
  deferredInvitationToken,
  hashInvitationToken,
} from "./invitations";

type From = { organizationName: string; inviterName: string };

const invitationEmail = (
  invitation: Pick<CreatedInvitation, "email" | "role" | "expiresAt" | "token">,
  from: From,
): Email => ({
  to: invitation.email,
  subject: `Te invitaron a ${from.organizationName} en Tiza`,
  text:
    `Hola:\n\n${from.inviterName} te invitó a ${from.organizationName} como ` +
    `${ROLE_LABELS[invitation.role].toLowerCase()}.\n\nAcepta aquí (sirve una sola vez y ` +
    `vence el ${formatDateCL(invitation.expiresAt)}):\n${appUrl()}/invitacion/${invitation.token}`,
});

/**
 * Correo con el enlace de la invitación. Se manda después del commit: si
 * falla, la invitación sigue y se puede reenviar.
 */
export async function sendInvitationEmail(
  invitation: CreatedInvitation,
  from: From,
  send: EmailSender = sendEmail,
): Promise<void> {
  await send(invitationEmail(invitation, from));
}

const payloadSchema = z.object({ invitationId: z.uuid() });

/**
 * Manejador de `invitation.email_requested`: el correo de una invitación creada
 * en lote (Excel). Si ya se aceptó, venció o se reemplazó, no manda nada.
 */
export const sendDeferredInvitationEmail: OutboxHandler = async (event, { client, now, send }) => {
  const parsed = payloadSchema.safeParse(event.payload);
  if (!parsed.success) {
    throw new PermanentOutboxError("invitation.email_requested con datos inválidos");
  }
  const { invitationId } = parsed.data;
  const invitation = await withOrg(
    event.organizationId,
    (tx) =>
      tx.invitation.findFirst({
        where: { id: invitationId, acceptedAt: null, expiresAt: { gt: now } },
        include: {
          organization: { select: { name: true } },
          invitedBy: { select: { name: true } },
        },
      }),
    { client },
  );
  if (!invitation) return;
  const token = deferredInvitationToken(invitationId);
  if (hashInvitationToken(token) !== invitation.tokenHash) {
    throw new PermanentOutboxError("La clave del servidor cambió: hay que reenviar la invitación");
  }
  const result = await sendEmailOnce(
    event.organizationId,
    `invitation:${invitationId}`,
    invitationEmail(
      { ...invitation, token },
      { organizationName: invitation.organization.name, inviterName: invitation.invitedBy.name },
    ),
    { client, send, now },
  );
  if (result === "failed" || result === "in_progress") {
    throw new Error(`Correo de invitación pendiente (${result})`);
  }
};
