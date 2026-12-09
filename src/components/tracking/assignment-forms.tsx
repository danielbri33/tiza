"use client";

import { useActionState, useId, useState } from "react";

import { FileUpload } from "@/components/files/file-upload";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import {
  type AssignmentFormState,
  createAssignmentAction,
  gradeSubmissionAction,
  submitAssignmentAction,
} from "./assignment-actions";
import type { MaterialTarget } from "./material-form";

const fieldClass =
  "w-full rounded-md border border-input bg-transparent px-3 py-2 text-base md:text-sm " +
  "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";

function Feedback({ state }: { state: AssignmentFormState }) {
  return (
    <div role="status" aria-live="polite">
      {state.status === "ok" && <p className="text-sm">{state.message}</p>}
      {state.status === "error" && (
        <Alert variant="destructive">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

const idle: AssignmentFormState = { status: "idle" };

/** Crear tarea: para quién, título, instrucciones, fecha de entrega y adjunto opcional. */
export function AssignmentForm({ targets, today }: { targets: MaterialTarget[]; today: string }) {
  const [state, action, pending] = useActionState(createAssignmentAction, idle);
  const key = state.status === "ok" ? state.at : 0;
  return (
    <div className="flex flex-col gap-3">
      <AssignmentFields
        key={key}
        targets={targets}
        today={today}
        action={action}
        pending={pending}
      />
      <Feedback state={state} />
    </div>
  );
}

function AssignmentFields({
  targets,
  today,
  action,
  pending,
}: {
  targets: MaterialTarget[];
  today: string;
  action: (formData: FormData) => void;
  pending: boolean;
}) {
  const id = useId();
  const [uploading, setUploading] = useState(false);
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
          <select id={`${id}-target`} name="target" required className={`${fieldClass} h-9 py-0`}>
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
          placeholder="Guía de ejercicios 4"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-instructions`}>Instrucciones (opcional)</Label>
        <textarea
          id={`${id}-instructions`}
          name="instructions"
          rows={3}
          maxLength={4000}
          className={fieldClass}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-due`}>Fecha de entrega</Label>
        <Input id={`${id}-due`} name="dueOn" type="date" required min={today} className="w-fit" />
      </div>
      <FileUpload
        name="attachmentFileId"
        label="Archivo adjunto (opcional)"
        onUploading={setUploading}
      />
      <div>
        <Button type="submit" disabled={pending || uploading}>
          {pending ? "Creando…" : "Crear tarea"}
        </Button>
      </div>
    </form>
  );
}

/** El alumno sube su archivo y entrega (o reemplaza su entrega). */
export function SubmitForm({ assignmentId, again }: { assignmentId: string; again: boolean }) {
  const [state, action, pending] = useActionState(submitAssignmentAction, idle);
  // Tras entregar se vuelve a montar vacío (sin archivo elegido).
  const key = state.status === "ok" ? state.at : 0;
  return (
    <div className="flex flex-col gap-2">
      <SubmitFields
        key={key}
        assignmentId={assignmentId}
        again={again}
        action={action}
        pending={pending}
      />
      <Feedback state={state} />
    </div>
  );
}

function SubmitFields({
  assignmentId,
  again,
  action,
  pending,
}: {
  assignmentId: string;
  again: boolean;
  action: (formData: FormData) => void;
  pending: boolean;
}) {
  const [ready, setReady] = useState(false);
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="assignmentId" value={assignmentId} />
      <FileUpload
        label={again ? "Reemplazar mi entrega" : "Mi entrega"}
        onUploaded={(file) => setReady(file !== null)}
      />
      <div>
        <Button type="submit" size="sm" disabled={pending || !ready}>
          {pending ? "Enviando…" : "Entregar"}
        </Button>
      </div>
    </form>
  );
}

/** Nota (1,0 a 7,0) y comentario de una entrega. */
export function GradeForm({
  assignmentId,
  studentId,
  studentName,
  grade,
  feedback,
}: {
  assignmentId: string;
  studentId: string;
  studentName: string;
  grade: string;
  feedback: string;
}) {
  const id = useId();
  const [state, action, pending] = useActionState(gradeSubmissionAction, idle);
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="assignmentId" value={assignmentId} />
      <input type="hidden" name="studentId" value={studentId} />
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-grade`} className="text-xs">
            Nota
          </Label>
          <Input
            id={`${id}-grade`}
            name="grade"
            defaultValue={grade}
            required
            inputMode="decimal"
            pattern="[1-7]([,.][0-9])?"
            placeholder="5,5"
            aria-label={`Nota de ${studentName}`}
            className="w-20"
          />
        </div>
        <div className="flex min-w-48 flex-1 flex-col gap-1">
          <Label htmlFor={`${id}-feedback`} className="text-xs">
            Comentario (opcional)
          </Label>
          <Input
            id={`${id}-feedback`}
            name="feedback"
            defaultValue={feedback}
            maxLength={2000}
            aria-label={`Comentario para ${studentName}`}
          />
        </div>
        <Button type="submit" size="sm" variant="outline" disabled={pending}>
          {pending ? "Guardando…" : "Guardar"}
        </Button>
      </div>
      <Feedback state={state} />
    </form>
  );
}
