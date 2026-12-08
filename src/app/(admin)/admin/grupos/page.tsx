import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { scheduleText } from "@/components/scheduling/schedule-text";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/lib/current-member";
import { listGroups } from "@/modules/scheduling/application/groups";

export const metadata: Metadata = { title: "Grupos · Tiza" };

export default function GroupsPage() {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold">Grupos</h1>
          <p className="text-muted-foreground">Clases con horario fijo semanal y cupo.</p>
        </div>
        <Link href="/admin/grupos/nuevo" className={buttonVariants()}>
          <Plus aria-hidden /> Nuevo grupo
        </Link>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <GroupList />
      </Suspense>
    </section>
  );
}

async function GroupList() {
  const { organization, actor } = await requireMember(["owner", "admin"]);
  const groups = await listGroups({ organizationId: organization.id, actor });
  if (groups.length === 0) return <p className="text-muted-foreground">Aún no hay grupos.</p>;

  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {groups.map((g) => {
        const full = g.enrolled >= g.capacity;
        return (
          <li key={g.id}>
            <Link
              href={`/admin/grupos/${g.id}`}
              className="flex h-full flex-col gap-2 rounded-lg border p-4 transition-colors hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <div className="flex items-start justify-between gap-3">
                <span className="font-semibold">{g.name}</span>
                <span
                  className={
                    full
                      ? "rounded-md bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive"
                      : "rounded-md bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground"
                  }
                >
                  {g.enrolled}/{g.capacity} {full ? "· lleno" : ""}
                </span>
              </div>
              <span className="text-sm text-muted-foreground">
                {g.subjectName} · {g.teacherName}
              </span>
              <span className="text-sm">
                {scheduleText(g.weeklySlots)} · {g.durationMinutes} min ·{" "}
                {g.modality === "online" ? "online" : "presencial"}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
