import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { LiveActivity } from "@/components/notifications/live-activity";
import { requireMember } from "@/lib/current-member";
import { recentActivity } from "@/modules/notifications/application/activity";

export const metadata: Metadata = { title: "Administración · Tiza" };

async function AdminHomeContent() {
  const { organization, actor } = await requireMember(["owner", "admin"]);
  const activity = await recentActivity({ organizationId: organization.id, actor });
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
      <LiveActivity initial={activity.items} lastId={activity.lastId} />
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
