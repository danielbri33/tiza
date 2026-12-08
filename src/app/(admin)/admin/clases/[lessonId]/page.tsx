import type { Metadata } from "next";
import { Suspense } from "react";

import { LessonView } from "@/components/scheduling/lesson-view";

export const metadata: Metadata = { title: "Clase · Tiza" };

export default function LessonPage({ params }: PageProps<"/admin/clases/[lessonId]">) {
  return (
    <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
      <Content params={params} />
    </Suspense>
  );
}

async function Content({ params }: Pick<PageProps<"/admin/clases/[lessonId]">, "params">) {
  const { lessonId } = await params;
  return (
    <LessonView
      lessonId={lessonId}
      roles={["owner", "admin"]}
      back={{ href: "/admin/calendario", label: "Calendario" }}
    />
  );
}
