import type { Metadata } from "next";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { type CurrentMember, requireMember } from "@/lib/current-member";
import { pendingConsents } from "@/modules/identity/application/invitations";
import { CONSENT_TEXT } from "@/modules/identity/domain/consent";

import { grantConsentAction } from "./actions";

export const metadata: Metadata = { title: "Familia · Tiza" };

async function FamilyHomeContent() {
  const member = await requireMember(["guardian", "student"]);
  const { actor, user } = member;
  const pupils = actor.guardianStudentIds?.length ?? 0;
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Hola, {user.name}</h1>
        <p className="text-muted-foreground">
          {actor.roles.includes("guardian")
            ? `Tienes ${pupils} ${pupils === 1 ? "pupilo" : "pupilos"} en esta academia.`
            : "Aquí verás tus clases, tareas y materiales."}
        </p>
      </div>
      {actor.roles.includes("guardian") && <ConsentRequests member={member} />}
    </section>
  );
}

/** Pupilos menores sin consentimiento vigente (ej. cargados por la academia). */
async function ConsentRequests({ member }: { member: CurrentMember }) {
  const pending = await pendingConsents({
    organizationId: member.organization.id,
    actor: member.actor,
  });
  if (pending.length === 0) return null;

  return (
    <div className="flex flex-col gap-4">
      {pending.map((pupil) => (
        <form
          key={pupil.studentId}
          action={grantConsentAction}
          aria-labelledby={`consent-${pupil.studentId}`}
          className="flex flex-col gap-3 rounded-lg border p-4"
        >
          <h2 id={`consent-${pupil.studentId}`} className="font-semibold">
            Falta tu consentimiento para los datos de {pupil.name}
          </h2>
          <p className="text-sm text-muted-foreground">{CONSENT_TEXT}</p>
          <input type="hidden" name="studentId" value={pupil.studentId} />
          <Button type="submit" className="self-start">
            Doy mi consentimiento
          </Button>
        </form>
      ))}
    </div>
  );
}

/** Cada página lee la sesión dentro de su propio Suspense (navegación instantánea). */
export default function FamilyHome() {
  return (
    <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
      <FamilyHomeContent />
    </Suspense>
  );
}
