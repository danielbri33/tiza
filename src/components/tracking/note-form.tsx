"use client";

import { useActionState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { LessonNoteView } from "@/modules/tracking/application/notes";

import { type NoteFormState, saveLessonNoteAction } from "./note-actions";

const textareaClass =
  "w-full rounded-md border border-input bg-transparent px-3 py-2 text-base md:text-sm " +
  "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";

/** Nota de la clase: tema, resumen y observaciones públicas y privadas. */
export function NoteForm({ lessonId, note }: { lessonId: string; note: LessonNoteView | null }) {
  const [state, action, pending] = useActionState<NoteFormState, FormData>(saveLessonNoteAction, {
    status: "idle",
  });
  return (
    <form action={action} className="flex flex-col gap-4 rounded-lg border p-4">
      <input type="hidden" name="lessonId" value={lessonId} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="note-topic">Tema</Label>
        <Input
          id="note-topic"
          name="topic"
          defaultValue={note?.topic ?? ""}
          minLength={2}
          maxLength={120}
          required
          placeholder="Álgebra: ecuaciones lineales"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="note-summary">Resumen</Label>
        <textarea
          id="note-summary"
          name="summary"
          defaultValue={note?.summary ?? ""}
          maxLength={2000}
          required
          rows={3}
          className={textareaClass}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="note-public">Observaciones para la familia (opcional)</Label>
        <textarea
          id="note-public"
          name="publicNotes"
          defaultValue={note?.publicNotes ?? ""}
          maxLength={2000}
          rows={2}
          className={textareaClass}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="note-private">Observaciones privadas (solo el equipo, opcional)</Label>
        <textarea
          id="note-private"
          name="privateNotes"
          defaultValue={note?.privateNotes ?? ""}
          maxLength={2000}
          rows={2}
          className={textareaClass}
        />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="visibleToFamily"
          defaultChecked={note?.visibleToFamily ?? true}
          className="size-4"
        />
        La familia y el alumno pueden ver el tema, el resumen y las observaciones para la familia
      </label>
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Guardando…" : note ? "Guardar cambios" : "Guardar nota"}
        </Button>
      </div>
      {state.status === "error" && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}
      {state.status === "ok" && (
        <p role="status" className="text-sm text-foreground">
          {state.message}
        </p>
      )}
    </form>
  );
}
