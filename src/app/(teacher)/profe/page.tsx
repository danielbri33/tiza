import type { Metadata } from "next";

import { requireMember } from "@/lib/current-member";

export const metadata: Metadata = { title: "Mis clases · Tiza" };

export default async function TeacherHome() {
  const { actor, user } = await requireMember(["teacher"]);
  const count = actor.teacherStudentIds?.length ?? 0;
  return (
    <section className="flex flex-col gap-2">
      <h1 className="text-2xl font-semibold">Hola, {user.name}</h1>
      <p className="text-muted-foreground">
        Tienes {count} {count === 1 ? "alumno" : "alumnos"}. Tus clases de hoy llegan en la Fase 3.
      </p>
    </section>
  );
}
