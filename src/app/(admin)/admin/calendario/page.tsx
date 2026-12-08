import type { Metadata } from "next";
import { Suspense } from "react";

import { CalendarView } from "@/components/scheduling/calendar-view";
import { requireMember } from "@/lib/current-member";
import { groupFormOptions } from "@/modules/scheduling/application/groups";

export const metadata: Metadata = { title: "Calendario · Tiza" };

export default function AdminCalendarPage() {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Calendario</h1>
        <p className="text-muted-foreground">
          Todas las clases del espacio. Filtra por profe para ver una agenda.
        </p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { organization, actor } = await requireMember(["owner", "admin"]);
  const { teachers } = await groupFormOptions({ organizationId: organization.id, actor });
  return (
    <CalendarView
      lessonBase="/admin/clases"
      teachers={teachers.map((t) => ({ id: t.id, name: t.displayName }))}
    />
  );
}
