"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { CancellationOutcome } from "@/modules/scheduling/domain/cancellation";

import type { SlotDay } from "./booking-actions";
import {
  cancelAction,
  type CancelRequest,
  previewCancelAction,
  rescheduleAction,
  rescheduleSlotsAction,
} from "./lesson-actions";
import { outcomeLines } from "./lesson-text";

type Target = { key: string; label: string; request: CancelRequest; attendeeOnly: boolean };

/** Acciones sobre una clase: cancelar (con vista previa de consecuencias) y reagendar. */
export function LessonPanel({
  lessonId,
  isGroup,
  cancelAsTeacher,
  students,
  canReschedule,
}: {
  lessonId: string;
  isGroup: boolean;
  cancelAsTeacher: boolean;
  /** Alumnos por los que esta persona puede cancelar. */
  students: { id: string; name: string }[];
  canReschedule: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [preview, setPreview] = useState<CancellationOutcome | null>(null);
  const [reason, setReason] = useState("");
  const [days, setDays] = useState<SlotDay[] | null>(null);
  const [newStart, setNewStart] = useState<{ iso: string; label: string } | null>(null);

  const [studentPick, setStudentPick] = useState(students[0]?.id ?? "");
  const teacherTarget: Target | null = cancelAsTeacher
    ? {
        key: "teacher",
        label: "Cancelar la clase (profe)",
        request: { lessonId, by: "teacher" },
        attendeeOnly: false,
      }
    : null;
  const studentTarget = (id: string): Target => {
    const name = students.find((s) => s.id === id)?.name ?? "";
    return {
      key: id,
      label: isGroup ? `Avisar ausencia de ${name}` : `Cancelar la clase de ${name}`,
      request: { lessonId, by: "student", studentId: id },
      attendeeOnly: isGroup,
    };
  };
  const hasActions = teacherTarget !== null || students.length > 0 || canReschedule;

  const startCancel = (t: Target) =>
    startTransition(async () => {
      setMessage(null);
      setDays(null);
      const result = await previewCancelAction(t.request);
      if (result.ok) {
        setTarget(t);
        setPreview(result.data);
        setReason("");
      } else setMessage({ kind: "error", text: result.message });
    });

  const confirmCancel = () =>
    startTransition(async () => {
      if (!target) return;
      const result = await cancelAction({ ...target.request, reason: reason || undefined });
      if (result.ok) {
        setMessage({ kind: "ok", text: "Listo, quedó registrado." });
        setTarget(null);
        router.refresh();
      } else setMessage({ kind: "error", text: result.message });
    });

  const startReschedule = () =>
    startTransition(async () => {
      setMessage(null);
      setTarget(null);
      const result = await rescheduleSlotsAction(lessonId);
      if (result.ok) setDays(result.data);
      else setMessage({ kind: "error", text: result.message });
    });

  const confirmReschedule = () =>
    startTransition(async () => {
      if (!newStart) return;
      const result = await rescheduleAction({ lessonId, startsAt: newStart.iso });
      if (result.ok) {
        setMessage({ kind: "ok", text: `Clase movida a ${newStart.label}.` });
        setDays(null);
        setNewStart(null);
        router.refresh();
      } else setMessage({ kind: "error", text: result.message });
    });

  if (!hasActions && !message) return null;

  return (
    <section aria-labelledby="actions-title" className="flex flex-col gap-4">
      <h2 id="actions-title" className="text-lg font-semibold">
        Acciones
      </h2>
      <div className="flex flex-wrap items-end gap-2">
        {teacherTarget && (
          <Button variant="outline" onClick={() => startCancel(teacherTarget)} disabled={pending}>
            {teacherTarget.label}
          </Button>
        )}
        {students.length === 1 && (
          <Button
            variant="outline"
            onClick={() => startCancel(studentTarget(students[0]!.id))}
            disabled={pending}
          >
            {studentTarget(students[0]!.id).label}
          </Button>
        )}
        {canReschedule && (
          <Button variant="outline" onClick={startReschedule} disabled={pending}>
            Reagendar
          </Button>
        )}
      </div>
      {students.length > 1 && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="absent-student">
              {isGroup ? "Avisar la ausencia de" : "Cancelar la clase de"}
            </Label>
            <select
              id="absent-student"
              value={studentPick}
              onChange={(e) => setStudentPick(e.target.value)}
              className="h-9 rounded-md border border-input bg-transparent px-3 text-base focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
            >
              {students.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
            </select>
          </div>
          <Button
            variant="outline"
            onClick={() => startCancel(studentTarget(studentPick))}
            disabled={pending || !studentPick}
          >
            {isGroup ? "Avisar ausencia" : "Cancelar"}
          </Button>
        </div>
      )}

      {message && (
        <Alert variant={message.kind === "error" ? "destructive" : "default"} role="status">
          <AlertDescription className={message.kind === "ok" ? "text-foreground" : undefined}>
            {message.text}
          </AlertDescription>
        </Alert>
      )}

      {target && preview && (
        <div className="flex flex-col gap-3 rounded-lg border p-4">
          <p className="font-medium">{target.label}</p>
          <ul className="list-disc pl-5 text-sm">
            {outcomeLines(preview, target.attendeeOnly).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <div className="flex flex-col gap-2">
            <Label htmlFor="cancel-reason">Motivo (opcional)</Label>
            <textarea
              id="cancel-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={300}
              rows={2}
              className="rounded-md border border-input bg-transparent px-3 py-2 text-base focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="destructive" onClick={confirmCancel} disabled={pending}>
              {pending ? "Guardando…" : "Confirmar"}
            </Button>
            <Button variant="ghost" onClick={() => setTarget(null)} disabled={pending}>
              Volver
            </Button>
          </div>
        </div>
      )}

      {days && (
        <div className="flex flex-col gap-3 rounded-lg border p-4">
          <p className="font-medium">Elige el nuevo horario</p>
          {days.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No hay horarios libres en los próximos 14 días.
            </p>
          ) : (
            days.map((day) => (
              <div key={day.date} className="flex flex-col gap-2">
                <h3 className="text-sm font-medium first-letter:uppercase">{day.label}</h3>
                <div className="flex flex-wrap gap-2">
                  {day.slots.map((slot) => {
                    const label = `${day.label}, ${slot.label}`;
                    const chosen = newStart?.iso === slot.startsAt;
                    return (
                      <Button
                        key={slot.startsAt}
                        size="sm"
                        variant={chosen ? "default" : "outline"}
                        aria-pressed={chosen}
                        aria-label={label}
                        onClick={() => setNewStart({ iso: slot.startsAt, label })}
                      >
                        {slot.label}
                      </Button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={confirmReschedule} disabled={pending || !newStart}>
              {pending ? "Moviendo…" : "Mover la clase"}
            </Button>
            <Button variant="ghost" onClick={() => setDays(null)} disabled={pending}>
              Volver
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
