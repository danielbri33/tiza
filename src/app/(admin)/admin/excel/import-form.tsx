"use client";

import { useRef, useState, useTransition } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type {
  ImportCounts,
  ImportPreview,
  ImportRowResult,
} from "@/modules/integrations/application/student-import";

import { commitImportAction, type ImportState, previewImportAction } from "./actions";

/** Igual que MAX_FILE_BYTES: se avisa antes de subirlo. */
const MAX_BYTES = 800_000;

const OUTCOME: Record<ImportRowResult["outcome"], string> = {
  created: "Alumno nuevo",
  invited: "Se invita",
  updated: "Se actualiza",
  unchanged: "Sin cambios",
  invitation_pending: "Ya está invitado",
  error: "Con error",
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function summary(c: ImportCounts): string {
  const parts = [
    c.created > 0 && plural(c.created, "alumno nuevo", "alumnos nuevos"),
    c.invited > 0 && plural(c.invited, "invitado", "invitados"),
    c.updated > 0 && plural(c.updated, "actualizado", "actualizados"),
    c.unchanged > 0 && `${c.unchanged} sin cambios`,
  ].filter((p) => p !== false);
  return parts.join(", ");
}

/** Elegir el archivo → revisar la vista previa → importar todo o nada. */
export function ImportForm() {
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<ImportState>({ status: "idle" });
  const [pending, startTransition] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  const run = (action: (data: FormData) => Promise<ImportState>, jobId?: string) => {
    if (!file) return setState({ status: "error", message: "Elige un archivo .xlsx." });
    if (file.size > MAX_BYTES) {
      return setState({ status: "error", message: "El archivo pesa más de 800 KB." });
    }
    const data = new FormData();
    data.set("file", file);
    if (jobId) data.set("jobId", jobId);
    startTransition(async () => {
      try {
        const next = await action(data);
        setState(next);
        if (next.status === "done") {
          setFile(null);
          if (input.current) input.current.value = "";
        }
      } catch {
        // Si el archivo cambió en el disco después de elegirlo, el navegador no lo deja leer.
        setState({
          status: "error",
          message: "No se pudo enviar el archivo. Elígelo de nuevo e inténtalo otra vez.",
        });
      }
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          run(previewImportAction);
        }}
      >
        <Label htmlFor="import-file">Archivo de Excel (.xlsx)</Label>
        <Input
          ref={input}
          id="import-file"
          type="file"
          accept=".xlsx"
          className="h-10"
          disabled={pending}
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setState({ status: "idle" });
          }}
        />
        <Button type="submit" variant="outline" disabled={pending} className="h-10 w-fit">
          {pending && state.status !== "preview" ? "Revisando…" : "Revisar archivo"}
        </Button>
      </form>

      {state.status === "error" && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}
      {state.status === "done" && (
        <Alert role="status">
          <AlertTitle>Importación lista</AlertTitle>
          <AlertDescription>
            {summary(state.counts)}.
            {state.counts.emails > 0 &&
              ` ${plural(state.counts.emails, "correo de invitación sale", "correos de invitación salen")} en los próximos minutos.`}
          </AlertDescription>
        </Alert>
      )}
      {state.status === "preview" && (
        <Preview
          preview={state.preview}
          pending={pending}
          onConfirm={state.jobId ? () => run(commitImportAction, state.jobId!) : null}
        />
      )}
    </div>
  );
}

function Preview({
  preview: { rows, counts },
  pending,
  onConfirm,
}: {
  preview: ImportPreview;
  pending: boolean;
  onConfirm: (() => void) | null;
}) {
  const hasErrors = counts.errors > 0;
  // Con errores se ven solo esas filas; sin errores, las que hacen algo.
  const visible = rows.filter((r) =>
    hasErrors
      ? r.outcome === "error"
      : r.invites.length > 0 || !["unchanged", "invitation_pending"].includes(r.outcome),
  );
  const nothingToDo = !hasErrors && visible.length === 0;

  return (
    <div className="flex flex-col gap-4">
      {hasErrors ? (
        <Alert variant="destructive" role="alert">
          <AlertTitle>
            {plural(counts.errors, "fila con error", "filas con error")} de {counts.total}
          </AlertTitle>
          <AlertDescription>
            No se importó nada. Corrige estas filas en Excel, guarda y vuelve a elegir el archivo.
          </AlertDescription>
        </Alert>
      ) : (
        <Alert role="status">
          <AlertTitle>Vista previa: todavía no se guarda nada</AlertTitle>
          <AlertDescription>
            {summary(counts)}.
            {counts.emails > 0 &&
              ` Se ${counts.emails === 1 ? "enviará" : "enviarán"} ${plural(counts.emails, "correo", "correos")} de invitación.`}
          </AlertDescription>
        </Alert>
      )}

      {visible.length > 0 && (
        <div
          className="max-h-96 overflow-auto rounded-lg border"
          tabIndex={0}
          role="region"
          aria-label="Filas del archivo"
        >
          <table className="w-full text-left text-sm">
            <caption className="sr-only">
              {hasErrors ? "Filas con error" : "Lo que hará la importación, fila por fila"}
            </caption>
            <thead>
              <tr className="border-b">
                <th scope="col" className="p-3 font-medium">
                  Fila
                </th>
                <th scope="col" className="p-3 font-medium">
                  Alumno
                </th>
                <th scope="col" className="p-3 font-medium">
                  {hasErrors ? "Qué corregir" : "Qué pasará"}
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.rowNumber} className="border-b align-top last:border-0">
                  <td className="p-3 tabular-nums">{r.rowNumber}</td>
                  <td className="p-3">{r.name || "(sin nombre)"}</td>
                  <td className="p-3">
                    {r.outcome === "error" ? (
                      r.errors.map((e) => <p key={e}>{e}</p>)
                    ) : (
                      <>
                        <p className="font-medium">{OUTCOME[r.outcome]}</p>
                        {r.changes.map((c) => (
                          <p key={c.field} className="text-muted-foreground">
                            {c.field}: {c.before ?? "vacío"} → {c.after ?? "vacío"}
                          </p>
                        ))}
                        {r.invites.map((email) => (
                          <p key={email} className="break-all text-muted-foreground">
                            Correo a {email}
                          </p>
                        ))}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {nothingToDo && <p className="text-sm">El archivo es igual a lo que ya está en Tiza.</p>}
      {!hasErrors && !nothingToDo && onConfirm && (
        <Button type="button" onClick={onConfirm} disabled={pending} className="h-10 w-fit">
          {pending ? "Importando…" : "Importar"}
        </Button>
      )}
    </div>
  );
}
