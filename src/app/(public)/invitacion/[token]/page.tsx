import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { AuthCard } from "@/components/auth/auth-card";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { getSessionUser } from "@/lib/session";
import { getInvitationByToken } from "@/modules/identity/application/invitations";
import { CONSENT_TEXT } from "@/modules/identity/domain/consent";
import { isStaffRole } from "@/modules/identity/domain/invitation";
import { ROLE_LABELS } from "@/modules/identity/domain/role-home";

import { AcceptForm } from "./accept-form";

export const metadata: Metadata = {
  title: "Invitación · Tiza",
  // El enlace es privado: que no lo indexen.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function InvitationPage({ params }: PageProps<"/invitacion/[token]">) {
  return (
    <Suspense
      fallback={
        <AuthCard title="Invitación">
          <p className="text-muted-foreground">Cargando…</p>
        </AuthCard>
      }
    >
      <Invitation params={params} />
    </Suspense>
  );
}

async function Invitation({ params }: Pick<PageProps<"/invitacion/[token]">, "params">) {
  const { token } = await params;
  // Página por petición: el estado depende de la hora actual y de la sesión.
  await connection();
  const [invitation, sessionUser] = await Promise.all([
    getInvitationByToken(token),
    getSessionUser(),
  ]);

  if (!invitation) {
    return (
      <AuthCard title="Enlace no válido">
        <p className="text-muted-foreground">
          Este enlace no existe o fue reemplazado por uno nuevo. Pide a la academia que te invite
          otra vez.
        </p>
      </AuthCard>
    );
  }

  const { email, role, organizationName, status, hasAccount, minorStudentName } = invitation;
  const title = `Únete a ${organizationName}`;
  const description = `Te invitaron como ${ROLE_LABELS[role].toLowerCase()} con el correo ${email}.`;

  if (status === "accepted") {
    return (
      <AuthCard title="Invitación ya usada">
        <p className="text-muted-foreground">
          Esta invitación ya se aceptó.{" "}
          <Link href="/ingresar" className="font-medium underline underline-offset-4">
            Entra a Tiza
          </Link>
          .
        </p>
      </AuthCard>
    );
  }
  if (status === "expired") {
    return (
      <AuthCard title="Invitación vencida">
        <p className="text-muted-foreground">
          Las invitaciones duran 7 días. Pide a {organizationName} que te envíe una nueva.
        </p>
      </AuthCard>
    );
  }

  // Con sesión de otra persona: debe cerrarla primero.
  if (sessionUser && sessionUser.email !== email) {
    return (
      <AuthCard title={title} description={description}>
        <div className="flex flex-col gap-4">
          <Alert role="alert">
            <AlertDescription>
              Tienes la sesión abierta como {sessionUser.email}. Para aceptar, ciérrala y vuelve a
              abrir este enlace.
            </AlertDescription>
          </Alert>
          <SignOutButton redirectTo={`/invitacion/${token}`} />
        </div>
      </AuthCard>
    );
  }

  // Ya tiene cuenta pero no entró: que entre y vuelva aquí.
  if (hasAccount && !sessionUser) {
    const tab = isStaffRole(role) ? "" : "&pestana=familias";
    return (
      <AuthCard title={title} description={description}>
        <div className="flex flex-col gap-4">
          <p className="text-muted-foreground">
            Ya tienes una cuenta en Tiza con este correo. Entra con ella para aceptar.
          </p>
          <Link
            href={`/ingresar?desde=${encodeURIComponent(`/invitacion/${token}`)}${tab}`}
            className="font-medium underline underline-offset-4"
          >
            Entrar para aceptar
          </Link>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard title={title} description={description}>
      <AcceptForm
        token={token}
        newAccount={sessionUser ? null : { needsPassword: isStaffRole(role) }}
        minorStudentName={minorStudentName}
        consentText={CONSENT_TEXT}
        submitLabel={sessionUser ? `Unirme a ${organizationName}` : "Crear mi cuenta"}
      />
    </AuthCard>
  );
}
