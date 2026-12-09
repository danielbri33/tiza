"use client";

import { useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ACCEPT_ATTRIBUTE, MAX_UPLOAD_BYTES } from "@/modules/files/domain/upload";

import { confirmUploadAction, requestUploadAction } from "./file-actions";

export type UploadedFile = { id: string; filename: string; sizeBytes: number };

type State =
  | { status: "idle" }
  | { status: "uploading"; filename: string }
  | { status: "done"; file: UploadedFile }
  | { status: "error"; message: string };

const sizeFormat = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 1 });

/** "850 KB", "3,2 MB". */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${sizeFormat.format(Math.max(1, bytes / 1024))} KB`;
  return `${sizeFormat.format(bytes / (1024 * 1024))} MB`;
}

/**
 * Sube un archivo directo al bucket con URL firmada y deja su id en un input
 * oculto (`name`), para que el formulario que lo contiene lo mande al guardar.
 */
export function FileUpload({
  name = "fileId",
  label = "Archivo (opcional)",
  onUploaded,
}: {
  name?: string;
  label?: string;
  onUploaded?: (file: UploadedFile | null) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<State>({ status: "idle" });

  function reset() {
    setState({ status: "idle" });
    onUploaded?.(null);
    if (input.current) input.current.value = "";
  }

  async function upload(file: File) {
    if (file.size > MAX_UPLOAD_BYTES) {
      setState({ status: "error", message: "El archivo pesa más de 20 MB." });
      return;
    }
    setState({ status: "uploading", filename: file.name });
    try {
      const ticket = await requestUploadAction({
        filename: file.name,
        contentType: file.type,
        sizeBytes: file.size,
      });
      if (!ticket.ok) {
        setState({ status: "error", message: ticket.message });
        return;
      }
      const put = await fetch(ticket.value.url, {
        method: "PUT",
        body: file,
        headers: ticket.value.headers,
      });
      if (!put.ok) throw new Error(`PUT ${put.status}`);
      const stored = await confirmUploadAction({ key: ticket.value.key, filename: file.name });
      if (!stored.ok) {
        setState({ status: "error", message: stored.message });
        return;
      }
      setState({ status: "done", file: stored.value });
      onUploaded?.(stored.value);
    } catch {
      setState({
        status: "error",
        message: "No se pudo subir el archivo. Revisa tu conexión e inténtalo de nuevo.",
      });
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {state.status === "done" ? (
        <div className="flex flex-wrap items-center gap-3 rounded-md border px-3 py-2 text-sm">
          <span className="min-w-0 flex-1 truncate">
            {state.file.filename} · {formatFileSize(state.file.sizeBytes)}
          </span>
          <Button type="button" variant="outline" size="sm" onClick={reset}>
            Quitar
          </Button>
          <input type="hidden" name={name} value={state.file.id} />
        </div>
      ) : (
        <input
          ref={input}
          id={id}
          type="file"
          accept={ACCEPT_ATTRIBUTE}
          disabled={state.status === "uploading"}
          aria-describedby={`${id}-hint`}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void upload(file);
          }}
          className="text-sm file:mr-3 file:rounded-md file:border file:border-input file:bg-transparent file:px-3 file:py-1.5 file:text-sm"
        />
      )}
      <p id={`${id}-hint`} className="text-muted-foreground text-xs">
        PDF, imagen, Word, Excel o PowerPoint, hasta 20 MB.
      </p>
      <p role="status" aria-live="polite" className="text-sm">
        {state.status === "uploading" && `Subiendo ${state.filename}…`}
        {state.status === "error" && <span className="text-destructive">{state.message}</span>}
      </p>
    </div>
  );
}
