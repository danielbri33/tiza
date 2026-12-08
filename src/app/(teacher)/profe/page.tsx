import type { Metadata } from "next";
import { Suspense } from "react";

import { requireMember } from "@/lib/current-member";

export const metadata: Metadata = { title: "Mis clases · Tiza" };

async function TeacherHomeContent() {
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

/** Cada página lee la sesión dentro de su propio Suspense (navegación instantánea). */
export default function TeacherHome() {
  return (
    <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
      <TeacherHomeContent />
    </Suspense>
  );
}
