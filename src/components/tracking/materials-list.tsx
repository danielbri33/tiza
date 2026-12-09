import { ExternalLink, FileText } from "lucide-react";

import { formatFileSize } from "@/modules/files/domain/upload";
import { Button } from "@/components/ui/button";
import { formatDateCL } from "@/lib/format";
import type { MaterialView } from "@/modules/tracking/application/materials";

import { deleteMaterialAction } from "./material-actions";

/** Lista de materiales: descarga (archivo) o enlace externo, y borrar si corresponde. */
export function MaterialsList({
  materials,
  showTarget = true,
  empty = "Todavía no hay materiales.",
}: {
  materials: MaterialView[];
  showTarget?: boolean;
  empty?: string;
}) {
  if (materials.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="flex flex-col divide-y rounded-lg border">
      {materials.map((m) => (
        <li key={m.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
          {m.kind === "file" ? (
            <FileText aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <ExternalLink aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          )}
          <span className="flex min-w-0 flex-1 flex-col">
            {m.kind === "file" && m.file ? (
              <a
                href={`/api/archivos/${m.file.id}`}
                className="font-medium underline-offset-4 hover:underline"
              >
                {m.title}
                <span className="sr-only"> (descargar {m.file.filename})</span>
              </a>
            ) : (
              <a
                href={m.url ?? "#"}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="font-medium underline-offset-4 hover:underline"
              >
                {m.title}
                <span className="sr-only"> (enlace externo, se abre en otra pestaña)</span>
              </a>
            )}
            <span className="text-muted-foreground">
              {m.kind === "file" && m.file
                ? `${m.file.filename} · ${formatFileSize(m.file.sizeBytes)}`
                : m.url && new URL(m.url).hostname}
              {" · "}
              {showTarget &&
                `${m.target.kind === "group" ? "Grupo" : "Alumno"}: ${m.target.name} · `}
              {m.authorName} · {formatDateCL(m.createdAt)}
            </span>
          </span>
          {m.canDelete && (
            <form action={deleteMaterialAction}>
              <input type="hidden" name="materialId" value={m.id} />
              <Button
                type="submit"
                variant="outline"
                size="sm"
                aria-label={`Borrar el material ${m.title}`}
              >
                Borrar
              </Button>
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}
