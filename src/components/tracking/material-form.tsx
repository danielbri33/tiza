"use client";

import { useActionState, useId, useState } from "react";

import { FileUpload } from "@/components/files/file-upload";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { type MaterialFormState, publishMaterialAction } from "./material-actions";

export type MaterialTarget = { value: string; label: string; group: "Grupos" | "Alumnos" };

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-base md:text-sm " +
  "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";

/**
 * Publicar un material: para quién (grupo o alumno), título y archivo o enlace.
 * `targets` con un solo elemento lo deja fijo (página de un grupo).
 */
export function MaterialForm({ targets }: { targets: MaterialTarget[] }) {
  const [state, action, pending] = useActionState<MaterialFormState, FormData>(
    publishMaterialAction,
    { status: "idle" },
  );
  // Tras publicar, se vuelve a montar el formulario vacío.
  const key = state.status === "ok" ? state.at : 0;
  return (
    <div className="flex flex-col gap-3">
      <MaterialFields key={key} targets={targets} action={action} pending={pending} />
      <div role="status" aria-live="polite">
        {state.status === "ok" && <p className="text-sm">{state.message}</p>}
        {state.status === "error" && (
          <Alert variant="destructive">
            <AlertDescription>{state.message}</AlertDescription>
          </Alert>
        )}
      </div>
    </div>
  );
}

function MaterialFields({
  targets,
  action,
  pending,
}: {
  targets: MaterialTarget[];
  action: (formData: FormData) => void;
  pending: boolean;
}) {
  const id = useId();
  const [kind, setKind] = useState<"file" | "link">("file");
  const [fileReady, setFileReady] = useState(false);
  const single = targets.length === 1 ? targets[0] : undefined;
  const groups = (["Grupos", "Alumnos"] as const)
    .map((label) => ({ label, items: targets.filter((t) => t.group === label) }))
    .filter((g) => g.items.length > 0);

  return (
    <form action={action} className="flex flex-col gap-4 rounded-lg border p-4">
      {single ? (
        <input type="hidden" name="target" value={single.value} />
      ) : (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-target`}>Para</Label>
          <select id={`${id}-target`} name="target" required className={selectClass}>
            {groups.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.items.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-title`}>Título</Label>
        <Input
          id={`${id}-title`}
          name="title"
          required
          minLength={2}
          maxLength={120}
          placeholder="Guía 3: funciones"
        />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">Tipo</legend>
        <div className="flex flex-wrap gap-4 text-sm">
          {(
            [
              ["file", "Archivo"],
              ["link", "Enlace"],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="flex items-center gap-2">
              <input
                type="radio"
                name="kind"
                value={value}
                checked={kind === value}
                onChange={() => setKind(value)}
                className="size-4"
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      {kind === "file" ? (
        <FileUpload label="Archivo" onUploaded={(file) => setFileReady(file !== null)} />
      ) : (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-url`}>Enlace</Label>
          <Input
            id={`${id}-url`}
            name="url"
            type="url"
            required
            maxLength={2000}
            placeholder="https://"
          />
        </div>
      )}
      <div>
        <Button type="submit" disabled={pending || (kind === "file" && !fileReady)}>
          {pending ? "Publicando…" : "Publicar"}
        </Button>
      </div>
    </form>
  );
}
