"use client";

import { Plus, Trash2 } from "lucide-react";
import { useActionState, useState } from "react";

import { WEEKDAYS } from "@/components/scheduling/weekly-rules-editor";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { createGroupAction, type GroupFormState } from "../actions";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-base md:text-sm " +
  "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring";

type Option = { id: string; name: string };

export function GroupForm({
  teachers,
  subjects,
  today,
}: {
  teachers: Option[];
  subjects: Option[];
  today: string;
}) {
  const [state, action, pending] = useActionState<GroupFormState, FormData>(createGroupAction, {
    status: "idle",
  });
  const [slots, setSlots] = useState([{ weekday: 0, startLocal: "17:00" }]);

  return (
    <form action={action} className="flex max-w-2xl flex-col gap-5">
      <input type="hidden" name="weeklySlots" value={JSON.stringify(slots)} />

      <div className="flex flex-col gap-2">
        <Label htmlFor="g-name">Nombre</Label>
        <Input id="g-name" name="name" required maxLength={80} placeholder="PAES M1 · Grupo B" />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="g-subject">Asignatura</Label>
          <select id="g-subject" name="subjectId" required defaultValue="" className={selectClass}>
            <option value="" disabled>
              Elige una
            </option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="g-teacher">Profe</Label>
          <select id="g-teacher" name="teacherId" required defaultValue="" className={selectClass}>
            <option value="" disabled>
              Elige un profe
            </option>
            {teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor="g-capacity">Cupo</Label>
          <Input
            id="g-capacity"
            name="capacity"
            type="number"
            min={1}
            max={60}
            defaultValue={8}
            required
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="g-duration">Duración (min)</Label>
          <Input
            id="g-duration"
            name="durationMinutes"
            type="number"
            min={30}
            max={240}
            step={15}
            defaultValue={90}
            required
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="g-modality">Modalidad</Label>
          <select id="g-modality" name="modality" defaultValue="in_person" className={selectClass}>
            <option value="in_person">Presencial</option>
            <option value="online">Online</option>
          </select>
        </div>
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-sm font-medium">Horario semanal</legend>
        {slots.map((slot, index) => (
          <div key={index} className="flex flex-wrap items-center gap-2">
            <select
              aria-label={`Día del bloque ${index + 1}`}
              value={slot.weekday}
              onChange={(e) =>
                setSlots((list) =>
                  list.map((s, i) => (i === index ? { ...s, weekday: Number(e.target.value) } : s)),
                )
              }
              className={`${selectClass} w-36`}
            >
              {WEEKDAYS.map((label, weekday) => (
                <option key={label} value={weekday}>
                  {label}
                </option>
              ))}
            </select>
            <Input
              type="time"
              aria-label={`Hora del bloque ${index + 1}`}
              value={slot.startLocal}
              onChange={(e) =>
                setSlots((list) =>
                  list.map((s, i) => (i === index ? { ...s, startLocal: e.target.value } : s)),
                )
              }
              className="w-28"
              required
            />
            {slots.length > 1 && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Quitar bloque ${index + 1}`}
                onClick={() => setSlots((list) => list.filter((_, i) => i !== index))}
              >
                <Trash2 aria-hidden />
              </Button>
            )}
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => setSlots((list) => [...list, { weekday: 2, startLocal: "17:00" }])}
        >
          <Plus aria-hidden /> Otro día
        </Button>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="g-from">Desde</Label>
          <Input id="g-from" name="validFrom" type="date" defaultValue={today} required />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="g-until">Hasta (opcional)</Label>
          <Input id="g-until" name="validUntil" type="date" />
        </div>
      </div>

      {state.status === "error" && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
      )}
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? "Creando…" : "Crear grupo"}
      </Button>
    </form>
  );
}
