"use client";

import esLocale from "@fullcalendar/core/locales/es";
import type { EventContentArg, EventInput, EventSourceFuncArg } from "@fullcalendar/core";
import dayGridPlugin from "@fullcalendar/daygrid";
import listPlugin from "@fullcalendar/list";
import FullCalendar from "@fullcalendar/react";
import timeGridPlugin from "@fullcalendar/timegrid";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";

import { wallTimeCL } from "@/lib/format-wall";

import { isCancelled, LESSON_STATUS_LABEL, teacherColor } from "./calendar-colors";

export type CalendarTeacher = { id: string; name: string };

type LessonProps = {
  teacherId: string;
  teacherName: string;
  subjectName: string;
  status: string;
  modality: "in_person" | "online";
  attendees: number;
};

/**
 * Calendario de clases. Trabaja en "UTC" con horas de reloj de Santiago que
 * arma el servidor: así se ve igual sin importar la zona del navegador.
 */
export default function LessonCalendar({
  teacherId,
  teachers = [],
  lessonBase,
}: {
  /** Fijo: calendario de un profe. Sin él y con `teachers`: general con filtro. */
  teacherId?: string;
  teachers?: CalendarTeacher[];
  /** Ruta del detalle de clase ("/admin/clases"): al hacer clic se abre. */
  lessonBase: string;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [mobile] = useState(() => window.matchMedia("(max-width: 767px)").matches);
  const selected = teacherId ?? (filter || undefined);
  const general = !teacherId && !filter;
  const colorOf = (id: string) => teacherColor(teachers.findIndex((t) => t.id === id));

  const fetchLessons = useCallback(
    async (info: EventSourceFuncArg): Promise<EventInput[]> => {
      const params = new URLSearchParams({
        from: info.startStr.slice(0, 10),
        to: info.endStr.slice(0, 10),
      });
      if (selected) params.set("teacher", selected);
      const response = await fetch(`/api/calendario?${params}`);
      if (!response.ok) {
        setError("No pudimos cargar las clases. Intenta de nuevo.");
        return [];
      }
      setError(null);
      return (await response.json()) as EventInput[];
    },
    [selected],
  );

  return (
    <div className="flex flex-col gap-4">
      {!teacherId && teachers.length > 0 && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="cal-teacher" className="text-sm font-medium">
              Profe
            </label>
            <select
              id="cal-teacher"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="h-9 rounded-md border border-input bg-transparent px-3 text-base focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
            >
              <option value="">Todos</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          {general && (
            <ul aria-label="Colores por profe" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {teachers.map((t, i) => (
                <li key={t.id} className="flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className="size-3 rounded-sm"
                    style={{ background: teacherColor(i) }}
                  />
                  {t.name}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="tiza-calendar">
        <FullCalendar
          plugins={[timeGridPlugin, dayGridPlugin, listPlugin]}
          locale={esLocale}
          timeZone="UTC"
          now={() => wallTimeCL(new Date())}
          initialView={mobile ? "listWeek" : "timeGridWeek"}
          headerToolbar={
            mobile
              ? { left: "prev,next", center: "title", right: "today" }
              : {
                  left: "prev,next today",
                  center: "title",
                  right: "timeGridWeek,dayGridMonth,listWeek",
                }
          }
          footerToolbar={mobile ? { center: "listWeek,timeGridDay" } : undefined}
          buttonText={{ listWeek: "Lista" }}
          firstDay={1}
          allDaySlot={false}
          slotMinTime="08:00:00"
          slotMaxTime="22:00:00"
          scrollTime="14:00:00"
          height="auto"
          nowIndicator
          dayMaxEvents={3}
          noEventsText="No hay clases en estas fechas."
          events={fetchLessons}
          eventDataTransform={(event) => {
            const props = event.extendedProps as LessonProps;
            const cancelled = isCancelled(props.status);
            const color = general ? colorOf(props.teacherId) : "var(--primary)";
            return {
              ...event,
              backgroundColor: cancelled ? "var(--muted)" : color,
              borderColor: cancelled ? "var(--border)" : color,
              textColor: cancelled ? "var(--muted-foreground)" : "#fff",
              classNames: cancelled ? ["tiza-cancelled"] : [],
            };
          }}
          eventClick={(info) => {
            info.jsEvent.preventDefault();
            router.push(`${lessonBase}/${info.event.id}`);
          }}
          eventContent={(arg) => <LessonContent arg={arg} showTeacher={!teacherId} />}
        />
      </div>
    </div>
  );
}

function LessonContent({ arg, showTeacher }: { arg: EventContentArg; showTeacher: boolean }) {
  const props = arg.event.extendedProps as LessonProps;
  const status = LESSON_STATUS_LABEL[props.status] ?? props.status;
  const details = [
    showTeacher ? props.teacherName : null,
    props.modality === "online" ? "online" : "presencial",
    `${props.attendees} ${props.attendees === 1 ? "alumno" : "alumnos"}`,
  ].filter(Boolean);
  const isList = arg.view.type.startsWith("list");

  return (
    <div className="flex min-w-0 flex-col overflow-hidden px-0.5 text-xs leading-tight">
      {!isList && arg.timeText && <span>{arg.timeText}</span>}
      <span className="truncate font-semibold">{arg.event.title}</span>
      <span className="truncate opacity-90">{details.join(" · ")}</span>
      {props.status !== "scheduled" && <span className="truncate italic">{status}</span>}
    </div>
  );
}
