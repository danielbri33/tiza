import type { Metadata } from "next";

import { requireMember } from "@/lib/current-member";

export const metadata: Metadata = { title: "Familia · Tiza" };

export default async function FamilyHome() {
  const { actor, user } = await requireMember(["guardian", "student"]);
  const pupils = actor.guardianStudentIds?.length ?? 0;
  return (
    <section className="flex flex-col gap-2">
      <h1 className="text-2xl font-semibold">Hola, {user.name}</h1>
      <p className="text-muted-foreground">
        {actor.roles.includes("guardian")
          ? `Tienes ${pupils} ${pupils === 1 ? "pupilo" : "pupilos"} en esta academia.`
          : "Aquí verás tus clases, tareas y materiales."}
      </p>
    </section>
  );
}
