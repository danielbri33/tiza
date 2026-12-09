import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { AssignmentForm } from "@/components/tracking/assignment-forms";
import { AssignmentsList } from "@/components/tracking/assignments-list";
import type { MaterialTarget } from "@/components/tracking/material-form";
import { requireMember } from "@/lib/current-member";
import { localDateKey } from "@/lib/format";
import { teacherAssignments } from "@/modules/tracking/application/assignments";

export const metadata: Metadata = { title: "Tareas · Tiza" };

export default function TeacherAssignmentsPage() {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Tareas</h1>
        <p className="text-muted-foreground">
          Crea tareas para tus grupos o para un alumno, revisa las entregas y califica de 1,0 a 7,0.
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
  if (!actor.teacherId) {
    return <p>Tu cuenta de profe aún no tiene ficha en este espacio.</p>;
  }
  await connection();
  const { targets, assignments } = await teacherAssignments({
    organizationId: organization.id,
    actor,
  });
  const options: MaterialTarget[] = [
    ...targets.groups.map((g) => ({
      value: `group:${g.id}`,
      label: g.name,
      group: "Grupos" as const,
    })),
    ...targets.students.map((s) => ({
      value: `student:${s.id}`,
      label: s.name,
      group: "Alumnos" as const,
    })),
  ];

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
      <section aria-labelledby="new-title" className="flex flex-col gap-3">
        <h2 id="new-title" className="text-lg font-semibold">
          Nueva tarea
        </h2>
        {options.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Cuando tengas grupos o alumnos podrás asignarles tareas.
          </p>
        ) : (
          <AssignmentForm targets={options} today={localDateKey(new Date())} />
        )}
      </section>
      <section aria-labelledby="list-title" className="flex flex-col gap-3">
        <h2 id="list-title" className="text-lg font-semibold">
          Mis tareas
        </h2>
        <AssignmentsList assignments={assignments} hrefFor={(id) => `/profe/tareas/${id}`} />
      </section>
    </div>
  );
}
