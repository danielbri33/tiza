"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getAuth } from "@/lib/auth";
import { setActiveOrganization } from "@/lib/current-member";
import { getSessionUser } from "@/lib/session";
import {
  type AcceptedInvitation,
  acceptInvitation,
  InvitationError,
} from "@/modules/identity/application/invitations";
import { isStaffRole } from "@/modules/identity/domain/invitation";

export type AcceptState = { status: "idle" } | { status: "error"; message: string };

const acceptSchema = z
  .object({
    token: z.string().min(20).max(100),
    name: z.string().trim().max(120).optional(),
    password: z.string().max(128).optional(),
    passwordConfirm: z.string().max(128).optional(),
    consent: z.literal("on").optional(),
  })
  .refine((v) => !v.password || v.password.length >= 10, {
    message: "La contraseña debe tener al menos 10 caracteres.",
  })
  .refine((v) => v.password === v.passwordConfirm, {
    message: "Las contraseñas no coinciden.",
  });

const optional = (value: FormDataEntryValue | null) =>
  typeof value === "string" && value !== "" ? value : undefined;

/**
 * Acepta la invitación. Después:
 * - personal con cuenta nueva: entra con su contraseña (y si es dueño o
 *   admin, el layout lo manda a activar el 2FA);
 * - familia con cuenta nueva: le llega un enlace mágico para entrar;
 * - quien ya tenía cuenta (con sesión): entra directo al espacio.
 */
export async function acceptAction(_prev: AcceptState, formData: FormData): Promise<AcceptState> {
  const parsed = acceptSchema.safeParse({
    token: formData.get("token"),
    name: optional(formData.get("name")),
    password: optional(formData.get("password")),
    passwordConfirm: optional(formData.get("passwordConfirm")),
    consent: optional(formData.get("consent")),
  });
  if (!parsed.success) {
    return { status: "error", message: parsed.error.issues[0]?.message ?? "Revisa los datos." };
  }
  const { token, name, password, consent } = parsed.data;

  const sessionUser = await getSessionUser();
  const auth = getAuth();
  const passwordHash = password ? await (await auth.$context).password.hash(password) : undefined;

  let accepted: AcceptedInvitation;
  try {
    accepted = await acceptInvitation({
      token,
      sessionUser: sessionUser && { id: sessionUser.id, email: sessionUser.email },
      newAccount: sessionUser ? undefined : { name: name ?? "", passwordHash },
      consent: consent === "on",
    });
  } catch (error) {
    if (error instanceof InvitationError) return { status: "error", message: error.message };
    throw error;
  }

  await setActiveOrganization(accepted.organizationId);

  if (accepted.createdAccount) {
    if (isStaffRole(accepted.role) && password) {
      await auth.api.signInEmail({
        body: { email: accepted.email, password },
        headers: await headers(),
      });
    } else {
      await auth.api.signInMagicLink({
        body: { email: accepted.email, callbackURL: "/inicio" },
        headers: await headers(),
      });
      // La página de la invitación ya diría "usada": el aviso va en /ingresar.
      redirect("/ingresar?enlace=enviado");
    }
  }
  redirect("/inicio");
}
