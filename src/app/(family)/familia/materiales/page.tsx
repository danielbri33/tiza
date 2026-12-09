import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { MaterialsList } from "@/components/tracking/materials-list";
import { requireMember } from "@/lib/current-member";
import { familyMaterials } from "@/modules/tracking/application/materials";

export const metadata: Metadata = { title: "Materiales · Tiza" };

export default function FamilyMaterialsPage() {
  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Materiales</h1>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { organization, actor } = await requireMember(["guardian", "student"]);
  await connection();
  const lists = await familyMaterials({ organizationId: organization.id, actor });
  if (lists.length === 0) {
    return <p className="text-muted-foreground">No hay alumnos asociados a tu cuenta.</p>;
  }
  const many = lists.length > 1;
  return (
    <div className="flex flex-col gap-8">
      {lists.map((list) => (
        <section
          key={list.studentId}
          aria-label={many ? `Materiales de ${list.studentName}` : undefined}
          className="flex flex-col gap-3"
        >
          {many && <h2 className="text-lg font-semibold">{list.studentName}</h2>}
          <MaterialsList
            materials={list.materials}
            empty="Todavía no hay materiales para sus grupos."
          />
        </section>
      ))}
    </div>
  );
}
