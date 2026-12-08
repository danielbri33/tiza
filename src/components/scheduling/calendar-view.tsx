"use client";

import dynamic from "next/dynamic";

import type { CalendarTeacher } from "./lesson-calendar";

/** FullCalendar solo en el navegador: depende del ancho de pantalla y de la hora actual. */
export const CalendarView = dynamic<{
  teacherId?: string;
  teachers?: CalendarTeacher[];
  lessonBase: string;
}>(() => import("./lesson-calendar"), {
  ssr: false,
  loading: () => <p className="text-muted-foreground">Cargando calendario…</p>,
});
