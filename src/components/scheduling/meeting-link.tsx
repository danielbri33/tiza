import { ExternalLink, Video } from "lucide-react";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { MeetingInfo } from "@/modules/scheduling/domain/meeting";

/** Bloque del enlace en el detalle de una clase online. */
export function MeetingLinkSection({
  meeting,
  isTeacher,
}: {
  meeting: MeetingInfo;
  isTeacher: boolean;
}) {
  if (meeting.kind === "none") return null;
  return (
    <section
      aria-labelledby="meeting-title"
      className={cn(
        "flex flex-col gap-3 rounded-lg border p-4",
        meeting.kind === "link" && meeting.state === "open" && "border-primary bg-primary/5",
      )}
    >
      <h2 id="meeting-title" className="flex items-center gap-2 text-lg font-semibold">
        <Video className="size-5" aria-hidden />
        Clase online
      </h2>
      {meeting.kind === "missing" ? (
        <p className="text-sm">
          Esta clase todavía no tiene enlace.{" "}
          {isTeacher ? (
            <>
              Pega tu sala o conecta Google Meet en{" "}
              <Link
                href="/profe/clases-online"
                className="font-medium underline underline-offset-4"
              >
                Clases online
              </Link>
              .
            </>
          ) : (
            "Llegará antes de la clase."
          )}
        </p>
      ) : meeting.state === "open" ? (
        <>
          <p className="text-sm">La clase está por empezar o ya empezó.</p>
          <div>
            <JoinLink url={meeting.url} prominent />
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            El botón para entrar se destaca 15 minutos antes de la clase.
          </p>
          <div>
            <JoinLink url={meeting.url} />
          </div>
        </>
      )}
    </section>
  );
}

/** Enlace para entrar a la sala (se abre en otra pestaña). */
export function JoinLink({ url, prominent = false }: { url: string; prominent?: boolean }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        prominent
          ? cn(buttonVariants({ size: "lg" }), "h-11 px-4 text-base")
          : cn(buttonVariants({ variant: "outline" }), "h-10 px-3"),
        "gap-2",
      )}
    >
      <Video className="size-4" aria-hidden />
      Entrar a la clase
      <ExternalLink className="size-3.5" aria-hidden />
      <span className="sr-only">(se abre en otra pestaña)</span>
    </a>
  );
}
