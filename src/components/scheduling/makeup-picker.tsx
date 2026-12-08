"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";

import { joinMakeupAction, makeupSeatsAction, type SeatOption } from "./lesson-actions";

/** Elegir una clase de grupo con cupo para usar una recuperación. */
export function MakeupPicker({ makeupId }: { makeupId: string }) {
  const router = useRouter();
  const [seats, setSeats] = useState<SeatOption[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const load = () =>
    startTransition(async () => {
      const result = await makeupSeatsAction(makeupId);
      if (result.ok) setSeats(result.data);
      else setMessage(result.message);
    });

  const join = (lessonId: string) =>
    startTransition(async () => {
      const result = await joinMakeupAction({ makeupId, lessonId });
      if (result.ok) router.push(`/familia/clases/${lessonId}`);
      else {
        setMessage(result.message);
        load();
      }
    });

  return (
    <div className="flex flex-col gap-2">
      {seats === null ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={load}
          disabled={pending}
        >
          {pending ? "Buscando…" : "Usar recuperación"}
        </Button>
      ) : seats.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No hay clases de grupo con cupo antes de que venza. Consulta con la academia.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {seats.map((s) => (
            <li
              key={s.lessonId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm"
            >
              <span>
                <span className="block font-medium first-letter:uppercase">{s.label}</span>
                <span className="block text-muted-foreground">{s.detail}</span>
              </span>
              <Button size="sm" onClick={() => join(s.lessonId)} disabled={pending}>
                Sumarme
              </Button>
            </li>
          ))}
        </ul>
      )}
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
    </div>
  );
}
