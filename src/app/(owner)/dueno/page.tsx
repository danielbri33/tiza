import type { Metadata } from "next";
import { Suspense } from "react";

import { requireMember } from "@/lib/current-member";

export const metadata: Metadata = { title: "Panel · Tiza" };

async function OwnerHomeContent() {
  const { organization } = await requireMember(["owner"]);
  return (
    <section className="flex flex-col gap-2">
      <h1 className="text-2xl font-semibold">Panel de {organization.name}</h1>
      <p className="text-muted-foreground">
        Aquí verás ingresos, morosidad y liquidaciones por aprobar (Fase 9).
      </p>
    </section>
  );
}

/** Cada página lee la sesión dentro de su propio Suspense (navegación instantánea). */
export default function OwnerHome() {
  return (
    <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
      <OwnerHomeContent />
    </Suspense>
  );
}
