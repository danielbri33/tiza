import { type EmailSender, sendEmail } from "@/lib/email";
import { appUrl } from "@/lib/env";
import { formatDateCL } from "@/lib/format";

import { ROLE_LABELS } from "../domain/role-home";
import type { CreatedInvitation } from "./invitations";

/**
 * Correo con el enlace de la invitación. Se manda después del commit: si
 * falla, la invitación sigue y se puede reenviar.
 */
export async function sendInvitationEmail(
  invitation: CreatedInvitation,
  from: { organizationName: string; inviterName: string },
  send: EmailSender = sendEmail,
): Promise<void> {
  await send({
    to: invitation.email,
    subject: `Te invitaron a ${from.organizationName} en Tiza`,
    text:
      `Hola:\n\n${from.inviterName} te invitó a ${from.organizationName} como ` +
      `${ROLE_LABELS[invitation.role].toLowerCase()}.\n\nAcepta aquí (sirve una sola vez y ` +
      `vence el ${formatDateCL(invitation.expiresAt)}):\n${appUrl()}/invitacion/${invitation.token}`,
  });
}
