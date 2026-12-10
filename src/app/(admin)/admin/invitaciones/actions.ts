"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { sendInvitationEmail } from "@/modules/identity/application/invitation-email";
import { createInvitation, InvitationError } from "@/modules/identity/application/invitations";

export type InviteState =
  { status: "idle" } | { status: "sent"; email: string } | { status: "error"; message: string };

const inviteSchema = z
  .object({
    email: z.email("Escribe un correo válido.").max(254),
    role: z.enum(["owner", "admin", "teacher", "guardian", "student"], "Elige un rol."),
    studentId: z.uuid().optional(),
  })
  .refine((v) => v.role !== "guardian" || v.studentId, {
    message: "Para invitar a un apoderado, elige a su pupilo.",
  });

/** Crea la invitación y, ya guardada, envía el correo con el enlace. */
export async function inviteAction(_prev: InviteState, formData: FormData): Promise<InviteState> {
  const member = await requireMember(["owner", "admin"]);

  const parsed = inviteSchema.safeParse({
    email: formData.get("email"),
    role: formData.get("role"),
    studentId:
      formData.get("role") === "guardian" ? formData.get("studentId") || undefined : undefined,
  });
  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message ?? "Revisa los datos." };
  }

  try {
    const invitation = await createInvitation(
      { organizationId: member.organization.id, actor: member.actor },
      parsed.data,
    );
    await sendInvitationEmail(invitation, {
      organizationName: member.organization.name,
      inviterName: member.user.name,
    });
    revalidatePath("/admin/invitaciones");
    return { status: "sent", email: invitation.email };
  } catch (error) {
    if (error instanceof InvitationError) return { status: "error", message: error.message };
    throw error;
  }
}
