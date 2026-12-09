import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { requireMember } from "@/lib/current-member";
import { teacherMeetingSettings } from "@/modules/scheduling/application/meeting-links";

import { ConnectGoogleButton, FixedLinkForm, GoogleMeetToggle } from "./meeting-forms";

export const metadata: Metadata = { title: "Clases online · Tiza" };

export default function OnlineClassesPage() {
  return (
    <section className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Clases online</h1>
        <p className="text-muted-foreground">
          Cada clase online necesita un enlace. Tiza usa Google Meet si lo conectas; si no, tu sala
          fija. Solo lo ven los alumnos de la clase, sus apoderados y la academia.
        </p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { organization, actor } = await requireMember(["teacher"]);
  await connection();
  if (!actor.teacherId) {
    return <p>Tu cuenta de profe todavía no está configurada en este espacio.</p>;
  }
  const settings = await teacherMeetingSettings({ organizationId: organization.id, actor });
  const using =
    settings.googleMeetEnabled && settings.calendarPermission
      ? "Google Meet"
      : settings.fixedMeetingUrl
        ? "tu enlace fijo"
        : null;

  return (
    <>
      <div
        role="status"
        className={
          settings.lessonsWithoutLink > 0
            ? "rounded-lg border border-destructive/50 bg-destructive/5 p-4 text-sm"
            : "rounded-lg border p-4 text-sm"
        }
      >
        {using ? <p>Tus clases online usan {using}.</p> : <p>Todavía no configuras un enlace.</p>}
        {settings.lessonsWithoutLink > 0 && (
          <p className="mt-1 font-medium">
            {settings.lessonsWithoutLink === 1
              ? "1 clase online de los próximos 30 días no tiene enlace."
              : `${settings.lessonsWithoutLink} clases online de los próximos 30 días no tienen enlace.`}
          </p>
        )}
      </div>

      <section aria-labelledby="google-title" className="flex flex-col gap-3">
        <h2 id="google-title" className="text-lg font-semibold">
          Google Meet
        </h2>
        {!settings.googleAvailable ? (
          <p className="text-sm text-muted-foreground">
            Google no está configurado en esta instalación de Tiza. Usa tu enlace fijo.
          </p>
        ) : !settings.calendarPermission ? (
          <>
            <p className="text-sm text-muted-foreground">
              Conecta tu cuenta de Google: Tiza creará un evento con sala de Meet en tu calendario
              para cada clase online.
            </p>
            <ConnectGoogleButton />
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {settings.googleMeetEnabled
                ? "Cada clase online nueva tiene su propia sala de Meet en tu calendario."
                : "Tu cuenta de Google está conectada, pero tus clases no usan Meet."}
            </p>
            <GoogleMeetToggle enabled={settings.googleMeetEnabled} />
          </>
        )}
      </section>

      <section aria-labelledby="fixed-title" className="flex flex-col gap-3">
        <h2 id="fixed-title" className="text-lg font-semibold">
          Enlace fijo
        </h2>
        <p className="text-sm text-muted-foreground">
          Tu sala permanente. Se usa si no tienes Google Meet o si Google falla.
        </p>
        <FixedLinkForm current={settings.fixedMeetingUrl} />
      </section>
    </>
  );
}
