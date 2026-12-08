import type { Metadata } from "next";

import { requireMember } from "@/lib/current-member";

export const metadata: Metadata = { title: "Panel · Tiza" };

export default async function OwnerHome() {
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
