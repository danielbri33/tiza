import type { Metadata } from "next";

import { requireMember } from "@/lib/current-member";

export const metadata: Metadata = { title: "Administración · Tiza" };

export default async function AdminHome() {
  const { organization } = await requireMember(["admin"]);
  return (
    <section className="flex flex-col gap-2">
      <h1 className="text-2xl font-semibold">Administración</h1>
      <p className="text-muted-foreground">
        Operación de {organization.name}: alumnos, agenda, pagos y conciliación.
      </p>
    </section>
  );
}
