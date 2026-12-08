"use client";

import { useActionState, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

import { type AttendanceState, markAttendanceAction } from "./attendance-actions";

const OPTIONS = [
  { value: "present", label: "Presente" },
  { value: "absent_notice", label: "Ausente con aviso" },
  { value: "absent_no_notice", label: "Ausente sin aviso" },
] as const;

type Student = { studentId: string; name: string; attendance: string };

/**
 * Asistencia de una clase. En modo "correct" (plazo vencido, solo academia)
 * pide el motivo, que queda en la auditoría.
 */
export function AttendanceForm({
  lessonId,
  students,
  mode,
}: {
  lessonId: string;
  students: Student[];
  mode: "mark" | "correct";
}) {
  const [state, action, pending] = useActionState<AttendanceState, FormData>(markAttendanceAction, {
    status: "idle",
  });
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      students.map((s) => [s.studentId, s.attendance === "pending" ? "" : s.attendance]),
    ),
  );
  const allPresent = () =>
    setValues((v) =>
      Object.fromEntries(students.map((s) => [s.studentId, v[s.studentId] || "present"])),
    );

  if (students.length === 0) {
    return <p className="text-sm text-muted-foreground">La clase no tiene alumnos.</p>;
  }

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="lessonId" value={lessonId} />
      <ul className="flex flex-col divide-y rounded-lg border">
        {students.map((s) => (
          <li key={s.studentId} className="p-3">
            <fieldset className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <legend className="float-left text-sm font-medium sm:float-none">{s.name}</legend>
              <div className="clear-left flex flex-wrap gap-2">
                {OPTIONS.map((o) => {
                  const id = `${lessonId}-${s.studentId}-${o.value}`;
                  const checked = values[s.studentId] === o.value;
                  return (
                    <label
                      key={o.value}
                      htmlFor={id}
                      className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm has-focus-visible:ring-3 has-focus-visible:ring-ring/50 ${
                        checked
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-input"
                      }`}
                    >
                      <input
                        id={id}
                        type="radio"
                        name={`a:${s.studentId}`}
                        value={o.value}
                        checked={checked}
                        onChange={() => setValues((v) => ({ ...v, [s.studentId]: o.value }))}
                        className="sr-only"
                      />
                      {o.label}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          </li>
        ))}
      </ul>

      {mode === "correct" && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${lessonId}-reason`}>Motivo de la corrección</Label>
          <textarea
            id={`${lessonId}-reason`}
            name="reason"
            required
            maxLength={300}
            rows={2}
            className="rounded-md border border-input bg-transparent px-3 py-2 text-base focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
          />
          <p className="text-sm text-muted-foreground">
            El plazo para marcar ya pasó: la corrección queda en la auditoría.
          </p>
        </div>
      )}

      {state.status !== "idle" && (
        <Alert variant={state.status === "error" ? "destructive" : "default"} role="status">
          <AlertDescription className={state.status === "ok" ? "text-foreground" : undefined}>
            {state.message}
          </AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>
          {pending
            ? "Guardando…"
            : mode === "correct"
              ? "Guardar corrección"
              : "Guardar asistencia"}
        </Button>
        <Button type="button" variant="outline" onClick={allPresent} disabled={pending}>
          Los que faltan, presentes
        </Button>
      </div>
    </form>
  );
}
