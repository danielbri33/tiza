import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { MaterialForm, type MaterialTarget } from "@/components/tracking/material-form";
import { MaterialsList } from "@/components/tracking/materials-list";
import { requireMember } from "@/lib/current-member";
import { teacherMaterials } from "@/modules/tracking/application/materials";

export const metadata: Metadata = { title: "Materiales · Tiza" };

export default function TeacherMaterialsPage() {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Materiales</h1>
        <p className="text-muted-foreground">
          Guías, apuntes y enlaces para tus grupos o para un alumno. Las familias los ven en su
          sección de materiales.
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
  const { targets, materials } = await teacherMaterials({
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
      <section aria-labelledby="publish-title" className="flex flex-col gap-3">
        <h2 id="publish-title" className="text-lg font-semibold">
          Publicar
        </h2>
        {options.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Cuando tengas grupos o alumnos podrás publicarles materiales.
          </p>
        ) : (
          <MaterialForm targets={options} />
        )}
      </section>
      <section aria-labelledby="list-title" className="flex flex-col gap-3">
        <h2 id="list-title" className="text-lg font-semibold">
          Publicados
        </h2>
        <MaterialsList materials={materials} />
      </section>
    </div>
  );
}
