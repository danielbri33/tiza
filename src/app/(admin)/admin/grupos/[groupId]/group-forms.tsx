"use client";

import { useActionState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { enrollAction, generateAction, type GroupFormState } from "../actions";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-base md:text-sm " +
  "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring";

function Feedback({ state }: { state: GroupFormState }) {
  if (state.status === "error") {
    return (
      <Alert variant="destructive" role="alert">
        <AlertDescription>{state.message}</AlertDescription>
      </Alert>
    );
  }
  if (state.status === "ok") {
    return (
      <p role="status" className="text-sm text-primary">
        {state.message}
      </p>
    );
  }
  return null;
}

type Option = { id: string; name: string };

export function EnrollForm({
  groupId,
  students,
  plans,
  today,
  disabled,
}: {
  groupId: string;
  students: Option[];
  plans: Option[];
  today: string;
  disabled: boolean;
}) {
  const [state, action, pending] = useActionState<GroupFormState, FormData>(enrollAction, {
    status: "idle",
  });
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="groupId" value={groupId} />
      <div className="flex flex-col gap-2">
        <Label htmlFor="e-student">Alumno/a</Label>
        <select id="e-student" name="studentId" required defaultValue="" className={selectClass}>
          <option value="" disabled>
            Elige al alumno/a
          </option>
          {students.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="e-plan">Plan mensual</Label>
          <select id="e-plan" name="planId" required defaultValue="" className={selectClass}>
            <option value="" disabled>
              Elige un plan
            </option>
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="e-start">Desde</Label>
          <Input id="e-start" name="startsOn" type="date" defaultValue={today} required />
        </div>
      </div>
      <Feedback state={state} />
      <Button type="submit" disabled={pending || disabled} className="self-start">
        {disabled ? "Grupo lleno" : pending ? "Inscribiendo…" : "Inscribir"}
      </Button>
    </form>
  );
}

export function GenerateForm({
  groupId,
  months,
}: {
  groupId: string;
  months: { value: string; label: string }[];
}) {
  const [state, action, pending] = useActionState<GroupFormState, FormData>(generateAction, {
    status: "idle",
  });
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="groupId" value={groupId} />
      <div className="flex flex-wrap gap-2">
        {months.map((m) => (
          <Button
            key={m.value}
            type="submit"
            name="month"
            value={m.value}
            variant="outline"
            disabled={pending}
          >
            Generar {m.label}
          </Button>
        ))}
      </div>
      <Feedback state={state} />
    </form>
  );
}
