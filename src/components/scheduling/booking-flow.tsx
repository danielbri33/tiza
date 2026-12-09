"use client";

import { Clock } from "lucide-react";
import { useEffect, useState, useTransition } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { formatCLP } from "@/lib/format";

import {
  bookingSlotsAction,
  confirmAction,
  type HeldSlot,
  holdAction,
  type PackageOption,
  packagesAction,
  payOnlineAction,
  releaseAction,
  type SlotDay,
} from "./booking-actions";

type Option = { id: string; name: string };

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-base md:text-sm " +
  "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring";

const hours = (minutes: number) =>
  minutes % 60 === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;

/** Reserva puntual: alumno → asignatura → profe → horario → confirmar (10 min retenido). */
export function BookingFlow({
  students,
  teachers,
  subjects,
  durations,
  singlePrices = null,
  singlePayment = "charge",
}: {
  students: Option[];
  teachers: Option[];
  subjects: Option[];
  durations: readonly number[];
  /** Precio de clase suelta por duración, o null si no se ofrece aquí. */
  singlePrices?: Record<number, number> | null;
  /** "charge": la academia deja el cargo. "online": la familia paga en Mercado Pago. */
  singlePayment?: "charge" | "online";
}) {
  const [studentId, setStudentId] = useState(students.length === 1 ? students[0]!.id : "");
  const [subjectId, setSubjectId] = useState("");
  const [teacherId, setTeacherId] = useState("");
  const [duration, setDuration] = useState(durations[0] ?? 60);
  const [modality, setModality] = useState<"in_person" | "online">("in_person");

  const [days, setDays] = useState<SlotDay[] | null>(null);
  const [packages, setPackages] = useState<PackageOption[] | null>(null);
  const [hold, setHold] = useState<HeldSlot | null>(null);
  const [message, setMessage] = useState<{ kind: "error" | "ok"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const [secondsLeft, setSecondsLeft] = useState(0);

  // Horarios libres al elegir profe y duración.
  useEffect(() => {
    if (!teacherId) return;
    let active = true;
    startTransition(async () => {
      const result = await bookingSlotsAction({ teacherId, durationMinutes: duration });
      if (!active) return;
      if (result.ok) setDays(result.data);
      else setMessage({ kind: "error", text: result.message });
    });
    return () => {
      active = false;
    };
  }, [teacherId, duration]);

  // Paquetes del alumno elegido.
  useEffect(() => {
    if (!studentId) return;
    let active = true;
    void packagesAction(studentId).then((result) => {
      if (active) setPackages(result.ok ? result.data : []);
    });
    return () => {
      active = false;
    };
  }, [studentId]);

  // Cuenta regresiva de la retención.
  useEffect(() => {
    if (!hold) return;
    const tick = () => {
      const left = Math.max(0, Math.round((Date.parse(hold.expiresAt) - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left === 0) {
        setHold(null);
        setMessage({ kind: "error", text: "Pasaron los 10 minutos y el horario se liberó." });
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [hold]);

  const refreshSlots = async () => {
    const result = await bookingSlotsAction({ teacherId, durationMinutes: duration });
    if (result.ok) setDays(result.data);
  };

  const choose = (startsAt: string) =>
    startTransition(async () => {
      setMessage(null);
      const result = await holdAction({
        teacherId,
        studentId,
        startsAt,
        durationMinutes: duration,
      });
      if (result.ok) setHold(result.data);
      else {
        setMessage({ kind: "error", text: result.message });
        await refreshSlots();
      }
    });

  const confirm = (payWith: "package" | "single") =>
    startTransition(async () => {
      if (!hold) return;
      const result = await confirmAction({ holdId: hold.id, subjectId, modality, payWith });
      if (result.ok) {
        const how = payWith === "single" ? " Quedó el cargo de clase suelta." : "";
        setMessage({ kind: "ok", text: `Clase reservada: ${hold.label}.${how}` });
        setHold(null);
        await refreshSlots();
        const p = await packagesAction(studentId);
        if (p.ok) setPackages(p.data);
      } else {
        setMessage({ kind: "error", text: result.message });
      }
    });

  const payOnline = () =>
    startTransition(async () => {
      if (!hold) return;
      setMessage(null);
      const result = await payOnlineAction({ holdId: hold.id, subjectId, modality });
      if (result.ok) window.location.assign(result.data.checkoutUrl);
      else setMessage({ kind: "error", text: result.message });
    });

  const release = () =>
    startTransition(async () => {
      if (!hold) return;
      await releaseAction(hold.id);
      setHold(null);
      await refreshSlots();
    });

  if (students.length === 0) {
    return (
      <p className="text-muted-foreground">
        No tienes alumnos por los que puedas reservar. Si eres menor de edad, tu apoderado/a puede
        reservar por ti.
      </p>
    );
  }

  const ready = studentId && subjectId && teacherId;
  const covered = packages?.some((p) => p.remainingMinutes >= duration) ?? false;
  const singlePrice = singlePrices?.[duration] ?? null;
  const mm = String(Math.floor(secondsLeft / 60));
  const ss = String(secondsLeft % 60).padStart(2, "0");

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      {students.length === 1 && (
        <p className="text-sm">
          Reserva para <span className="font-medium">{students[0]!.name}</span>
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {students.length > 1 && (
          <div className="flex flex-col gap-2">
            <Label htmlFor="b-student">Alumno/a</Label>
            <select
              id="b-student"
              value={studentId}
              onChange={(e) => setStudentId(e.target.value)}
              disabled={!!hold}
              className={selectClass}
            >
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
        )}
        <div className="flex flex-col gap-2">
          <Label htmlFor="b-subject">Asignatura</Label>
          <select
            id="b-subject"
            value={subjectId}
            onChange={(e) => setSubjectId(e.target.value)}
            className={selectClass}
          >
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
          <Label htmlFor="b-teacher">Profe</Label>
          <select
            id="b-teacher"
            value={teacherId}
            onChange={(e) => setTeacherId(e.target.value)}
            disabled={!!hold}
            className={selectClass}
          >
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
        <fieldset className="flex flex-col gap-2" disabled={!!hold}>
          <legend className="mb-2 text-sm font-medium">Duración</legend>
          <div className="flex gap-4">
            {durations.map((d) => (
              <label key={d} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="duration"
                  value={d}
                  checked={duration === d}
                  onChange={() => setDuration(d)}
                  className="size-4 accent-primary"
                />
                {d} min
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      {studentId && packages && (
        <div className="rounded-lg border p-4 text-sm">
          {packages.length === 0 ? (
            <p>
              {singlePrices === null
                ? "No hay paquetes vigentes. Pide a la academia que cargue un paquete."
                : singlePayment === "online"
                  ? "No hay paquetes vigentes. Puedes pagar la clase suelta en línea."
                  : "No hay paquetes vigentes. Puedes cobrarla como clase suelta."}
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {packages.map((p) => (
                <li key={p.id}>
                  <span className="font-medium">{p.planName}</span>
                  {p.teacherName && ` (con ${p.teacherName})`}: quedan {hours(p.remainingMinutes)},
                  vence el {p.expiresLabel}.
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {message && (
        <Alert variant={message.kind === "error" ? "destructive" : "default"} role="status">
          <AlertDescription className={message.kind === "ok" ? "text-foreground" : undefined}>
            {message.text}
          </AlertDescription>
        </Alert>
      )}

      {hold ? (
        <section
          aria-labelledby="hold-title"
          className="flex flex-col gap-4 rounded-lg border border-primary/40 bg-accent/40 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="hold-title" className="font-semibold first-letter:uppercase">
              {hold.label}
            </h2>
            <span className="flex items-center gap-1.5 text-sm" aria-live="off">
              <Clock aria-hidden className="size-4" /> Retenido por {mm}:{ss}
            </span>
          </div>
          <div className="flex flex-col gap-2 sm:max-w-xs">
            <Label htmlFor="b-modality">Modalidad</Label>
            <select
              id="b-modality"
              value={modality}
              onChange={(e) => setModality(e.target.value as "in_person" | "online")}
              className={selectClass}
            >
              <option value="in_person">Presencial</option>
              <option value="online">Online</option>
            </select>
          </div>
          {!covered && singlePrices === null && (
            <p className="text-sm text-destructive">
              No hay minutos suficientes en un paquete para esta clase.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {covered && (
              <Button onClick={() => confirm("package")} disabled={pending || !subjectId}>
                {pending ? "Confirmando…" : `Confirmar (descuenta ${duration} min)`}
              </Button>
            )}
            {singlePrice !== null && singlePayment === "online" && (
              <Button
                variant={covered ? "outline" : "default"}
                onClick={payOnline}
                disabled={pending || !subjectId}
              >
                {pending
                  ? "Abriendo Mercado Pago…"
                  : `Pagar clase suelta (${formatCLP(singlePrice)})`}
              </Button>
            )}
            {singlePrice !== null && singlePayment === "charge" && (
              <Button
                variant={covered ? "outline" : "default"}
                onClick={() => confirm("single")}
                disabled={pending || !subjectId}
              >
                {pending ? "Confirmando…" : `Cobrar como clase suelta (${formatCLP(singlePrice)})`}
              </Button>
            )}
            <Button variant="outline" onClick={release} disabled={pending}>
              Elegir otro horario
            </Button>
          </div>
        </section>
      ) : (
        ready &&
        (days === null || pending ? (
          <p className="text-muted-foreground">Buscando horarios…</p>
        ) : days.length === 0 ? (
          <p className="text-muted-foreground">
            Este profe no tiene horarios libres en los próximos 14 días.
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            <h2 className="font-semibold">Horarios libres</h2>
            {days.map((day) => (
              <div key={day.date} className="flex flex-col gap-2">
                <h3 className="text-sm font-medium first-letter:uppercase">{day.label}</h3>
                <div className="flex flex-wrap gap-2">
                  {day.slots.map((slot) => (
                    <Button
                      key={slot.startsAt}
                      variant="outline"
                      size="sm"
                      onClick={() => choose(slot.startsAt)}
                      aria-label={`${day.label}, ${slot.label}`}
                    >
                      {slot.label}
                    </Button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ))
      )}
    </div>
  );
}
