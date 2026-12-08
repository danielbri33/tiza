import type { Metadata } from "next";
import { Suspense } from "react";

import { LessonView } from "@/components/scheduling/lesson-view";

export const metadata: Metadata = { title: "Clase · Tiza" };

export default function LessonPage({ params }: PageProps<"/familia/clases/[lessonId]">) {
  return (
    <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
      <Content params={params} />
    </Suspense>
  );
}

async function Content({ params }: Pick<PageProps<"/familia/clases/[lessonId]">, "params">) {
  const { lessonId } = await params;
  return (
    <LessonView
      lessonId={lessonId}
      roles={["guardian", "student"]}
      back={{ href: "/familia/clases", label: "Clases" }}
    />
  );
}
