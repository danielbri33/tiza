import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { requireMember } from "@/lib/current-member";

export const metadata: Metadata = { title: "Administración · Tiza" };

async function AdminHomeContent() {
  const { organization } = await requireMember(["owner", "admin"]);
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Administración</h1>
        <p className="text-muted-foreground">
          Operación de {organization.name}: alumnos, agenda, pagos y conciliación.
        </p>
      </div>
      <ul className="flex flex-col gap-2">
        <li>
          <Link href="/admin/invitaciones" className="font-medium underline underline-offset-4">
            Invitar personas
          </Link>
        </li>
      </ul>
    </section>
  );
}

/** Cada página lee la sesión dentro de su propio Suspense (navegación instantánea). */
export default function AdminHome() {
  return (
    <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
      <AdminHomeContent />
    </Suspense>
  );
}
