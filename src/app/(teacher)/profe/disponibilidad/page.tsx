import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { removeExceptionAction } from "@/components/scheduling/availability-actions";
import { ExceptionForm } from "@/components/scheduling/exception-form";
import { WeeklyRulesEditor } from "@/components/scheduling/weekly-rules-editor";
import { Button } from "@/components/ui/button";
import { requireMember } from "@/lib/current-member";
import { formatDateTimeCL, formatTimeCL, formatWeekdayCL, localDateKey } from "@/lib/format";
import { getAvailability, listFreeSlots } from "@/modules/scheduling/application/availability";

export const metadata: Metadata = { title: "Disponibilidad · Tiza" };

export default function AvailabilityPage() {
  return (
    <section className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Mi disponibilidad</h1>
        <p className="text-muted-foreground">
          Las familias solo pueden reservar clases puntuales dentro de estos horarios. Las clases de
          grupo y los feriados se descuentan solos.
        </p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { organization, actor } = await requireMember(["teacher"]);
  await connection();
  const teacherId = actor.teacherId;
  if (!teacherId) return <p>Tu cuenta de profe todavía no está configurada en este espacio.</p>;

  const member = { organizationId: organization.id, actor };
  const now = new Date();
  const availability = await getAvailability(member, teacherId, { now });
  const slots = await listFreeSlots(
    member,
    {
      teacherId,
      from: now,
      to: new Date(now.getTime() + 7 * 24 * 3_600_000),
      durationMinutes: 60,
      stepMinutes: 60,
    },
    { now },
  );
  const byDay = new Map<string, Date[]>();
  for (const slot of slots) {
    const key = localDateKey(slot.startsAt);
    byDay.set(key, [...(byDay.get(key) ?? []), slot.startsAt]);
  }

  return (
    <div className="grid gap-10 xl:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="flex flex-col gap-10">
        <div className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">Horario semanal</h2>
          <WeeklyRulesEditor teacherId={teacherId} initial={availability.rules} />
        </div>

        <div className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">Excepciones</h2>
          {availability.exceptions.length > 0 && (
            <ul className="flex flex-col divide-y rounded-lg border">
              {availability.exceptions.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                  <div className="flex flex-col">
                    <span className="font-medium">
                      {e.kind === "unavailable" ? "No disponible" : "Horas extra"}
                      {e.reason ? ` · ${e.reason}` : ""}
                    </span>
                    <span className="text-muted-foreground">
                      {formatDateTimeCL(e.startsAt)} → {formatDateTimeCL(e.endsAt)}
                    </span>
                  </div>
                  <form action={removeExceptionAction}>
                    <input type="hidden" name="id" value={e.id} />
                    <Button type="submit" variant="outline" size="sm">
                      Quitar
                    </Button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          <ExceptionForm teacherId={teacherId} />
        </div>
      </div>

      <aside className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Libre los próximos 7 días</h2>
        <p className="text-sm text-muted-foreground">Inicios posibles para una clase de 1 hora.</p>
        {byDay.size === 0 ? (
          <p className="text-sm text-muted-foreground">No tienes horarios libres esta semana.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {[...byDay.values()].map((starts) => (
              <li key={localDateKey(starts[0]!)} className="flex flex-col gap-1.5">
                <span className="text-sm font-medium first-letter:uppercase">
                  {formatWeekdayCL(starts[0]!)}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {starts.map((s) => (
                    <span
                      key={s.toISOString()}
                      className="rounded-md bg-accent px-2 py-0.5 text-sm text-accent-foreground"
                    >
                      {formatTimeCL(s)}
                    </span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}
