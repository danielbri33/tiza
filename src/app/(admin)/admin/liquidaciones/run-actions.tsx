"use client";

import { useActionState, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import {
  approvePayrollAction,
  markPaidAction,
  type PayrollFormState,
  returnToDraftAction,
  submitForReviewAction,
} from "./actions";

type Action = (prev: PayrollFormState, formData: FormData) => Promise<PayrollFormState>;

function Feedback({ state }: { state: PayrollFormState }) {
  if (state.status === "error") {
    return (
      <p role="alert" className="text-sm text-destructive">
        {state.message}
      </p>
    );
  }
  if (state.status === "ok") {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {state.message}
      </p>
    );
  }
  return null;
}

function StepButton({
  action,
  runId,
  label,
  pendingLabel,
  teacherName,
  variant = "outline",
}: {
  action: Action;
  runId: string;
  label: string;
  teacherName: string;
  pendingLabel: string;
  variant?: "default" | "outline";
}) {
  const [state, formAction, pending] = useActionState(action, { status: "idle" });
  return (
    <form action={formAction} className="flex flex-col items-end gap-1">
      <input type="hidden" name="runId" value={runId} />
      <Button type="submit" size="sm" variant={variant} disabled={pending}>
        {pending ? pendingLabel : label}
        <span className="sr-only"> la liquidación de {teacherName}</span>
      </Button>
      <Feedback state={state} />
    </form>
  );
}

function ReturnToDraft({ runId, teacherName }: { runId: string; teacherName: string }) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(returnToDraftAction, { status: "idle" });
  const id = useId();
  if (!open) {
    return (
      <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(true)}>
        Devolver a borrador
        <span className="sr-only"> la liquidación de {teacherName}</span>
      </Button>
    );
  }
  return (
    <form action={formAction} className="flex w-full max-w-xs flex-col gap-2">
      <input type="hidden" name="runId" value={runId} />
      <Label htmlFor={id}>Motivo para devolver la de {teacherName}</Label>
      <Input id={id} name="reason" minLength={5} required autoFocus />
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancelar
        </Button>
        <Button type="submit" size="sm" variant="outline" disabled={pending}>
          {pending ? "Devolviendo…" : "Devolver"}
        </Button>
      </div>
      <Feedback state={state} />
    </form>
  );
}

/** Acciones de una liquidación según su estado y el rol de quien mira. */
export function RunActions({
  runId,
  status,
  teacherName,
  isOwner,
}: {
  runId: string;
  status: "draft" | "in_review" | "approved" | "paid";
  teacherName: string;
  isOwner: boolean;
}) {
  if (status === "draft") {
    return (
      <StepButton
        action={submitForReviewAction}
        runId={runId}
        label="Enviar a revisión"
        teacherName={teacherName}
        pendingLabel="Enviando…"
      />
    );
  }
  if (status === "in_review") {
    return (
      <div className="flex flex-wrap items-start justify-end gap-2">
        <ReturnToDraft runId={runId} teacherName={teacherName} />
        {isOwner ? (
          <StepButton
            action={approvePayrollAction}
            runId={runId}
            label="Aprobar"
            teacherName={teacherName}
            pendingLabel="Aprobando…"
            variant="default"
          />
        ) : (
          <span className="text-sm text-muted-foreground">Espera aprobación de la dueña</span>
        )}
      </div>
    );
  }
  if (status === "approved" && isOwner) {
    return (
      <StepButton
        action={markPaidAction}
        runId={runId}
        label="Marcar pagada"
        pendingLabel="Guardando…"
        teacherName={teacherName}
        variant="default"
      />
    );
  }
  return null;
}
