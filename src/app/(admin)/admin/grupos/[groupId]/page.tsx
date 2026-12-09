import { TZDate } from "@date-fns/tz";
import { addMonths, format } from "date-fns";
import { es } from "date-fns/locale";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { scheduleText } from "@/components/scheduling/schedule-text";
import { AssignmentForm } from "@/components/tracking/assignment-forms";
import { AssignmentsList } from "@/components/tracking/assignments-list";
import { MaterialForm } from "@/components/tracking/material-form";
import { MaterialsList } from "@/components/tracking/materials-list";
import { Button } from "@/components/ui/button";
import { requireMember } from "@/lib/current-member";
import { formatDateCL, formatTimeCL, formatWeekdayCL, localDateKey } from "@/lib/format";
import { SchedulingError } from "@/modules/scheduling/application/common";
import { getGroup, groupFormOptions } from "@/modules/scheduling/application/groups";
import { groupAssignments } from "@/modules/tracking/application/assignments";
import { groupMaterials } from "@/modules/tracking/application/materials";

import { endEnrollmentAction } from "../actions";
import { EnrollForm, GenerateForm } from "./group-forms";

export const metadata: Metadata = { title: "Grupo · Tiza" };

export default function GroupPage({ params }: PageProps<"/admin/grupos/[groupId]">) {
  return (
    <section className="flex flex-col gap-6">
      <Link
        href="/admin/grupos"
        className="text-sm text-muted-foreground underline-offset-4 hover:underline"
      >
        ← Grupos
      </Link>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content params={params} />
      </Suspense>
    </section>
  );
}

const STATUS = {
  scheduled: "Programada",
  completed: "Dictada",
  cancelled_in_time: "Cancelada",
  cancelled_late: "Cancelada tarde",
  cancelled_by_teacher: "Cancelada por el profe",
} as const;

async function Content({ params }: Pick<PageProps<"/admin/grupos/[groupId]">, "params">) {
  const { groupId } = await params;
  const { organization, actor } = await requireMember(["owner", "admin"]);
  await connection();
  const member = { organizationId: organization.id, actor };

  let group;
  try {
    group = await getGroup(member, groupId);
  } catch (error) {
    if (error instanceof SchedulingError) return <p>No encontramos ese grupo.</p>;
    throw error;
  }
  const options = await groupFormOptions(member);
  const materials = await groupMaterials(member, group.id);
  const assignments = await groupAssignments(member, group.id);
  const enrolledIds = new Set(group.enrollments.map((e) => e.studentId));
  const now = new TZDate(new Date(), "America/Santiago");
  const months = [now, addMonths(now, 1)].map((d) => ({
    value: format(d, "yyyy-MM"),
    label: format(d, "MMMM", { locale: es }),
  }));
  const today = localDateKey(new Date());

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{group.name}</h1>
        <p className="text-muted-foreground">
          {group.subjectName} · {group.teacherName} · {scheduleText(group.weeklySlots)} ·{" "}
          {group.durationMinutes} min · {group.modality === "online" ? "online" : "presencial"}
        </p>
        <p className="text-sm text-muted-foreground">
          Vigente desde el {formatDateCL(new Date(`${group.validFrom}T12:00:00Z`))}
          {group.validUntil &&
            ` hasta el ${formatDateCL(new Date(`${group.validUntil}T12:00:00Z`))}`}
        </p>
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">
            Inscritos ({group.enrolled}/{group.capacity})
          </h2>
          {group.enrollments.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todavía no hay alumnos inscritos.</p>
          ) : (
            <ul className="flex flex-col divide-y rounded-lg border">
              {group.enrollments.map((e) => (
                <li key={e.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                  <div className="flex flex-col">
                    <Link
                      href={`/admin/progreso/${e.studentId}`}
                      className="font-medium underline-offset-4 hover:underline"
                    >
                      {e.studentName}
                    </Link>
                    <span className="text-muted-foreground">{e.planName}</span>
                  </div>
                  <form action={endEnrollmentAction}>
                    <input type="hidden" name="enrollmentId" value={e.id} />
                    <input type="hidden" name="groupId" value={group.id} />
                    <input type="hidden" name="endsOn" value={today} />
                    <Button
                      type="submit"
                      variant="outline"
                      size="sm"
                      aria-label={`Dar de baja a ${e.studentName}`}
                    >
                      Dar de baja
                    </Button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          <h3 className="font-medium">Inscribir</h3>
          <EnrollForm
            groupId={group.id}
            students={options.students.filter((s) => !enrolledIds.has(s.id))}
            plans={options.plans}
            today={today}
            disabled={group.enrolled >= group.capacity}
          />
        </div>

        <div className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold">Próximas clases</h2>
          <GenerateForm groupId={group.id} months={months} />
          {group.upcoming.length === 0 ? (
            <p className="text-sm text-muted-foreground">No hay clases generadas para adelante.</p>
          ) : (
            <ul className="flex flex-col divide-y rounded-lg border">
              {group.upcoming.map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                  <span className="first-letter:uppercase">
                    {formatWeekdayCL(l.startsAt)}, {formatTimeCL(l.startsAt)}–
                    {formatTimeCL(l.endsAt)}
                  </span>
                  <span className="text-muted-foreground">
                    {STATUS[l.status as keyof typeof STATUS] ?? l.status} · {l.attendees} alumnos
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <section aria-labelledby="assignments-title" className="flex flex-col gap-4">
        <h2 id="assignments-title" className="text-lg font-semibold">
          Tareas
        </h2>
        <div className="grid gap-8 lg:grid-cols-2">
          <AssignmentsList
            assignments={assignments.assignments}
            hrefFor={(id) => `/admin/tareas/${id}`}
            showTarget={false}
            empty="Este grupo todavía no tiene tareas."
          />
          {assignments.canCreate && (
            <AssignmentForm
              targets={[{ value: `group:${group.id}`, label: group.name, group: "Grupos" }]}
              today={today}
            />
          )}
        </div>
      </section>

      <section aria-labelledby="materials-title" className="flex flex-col gap-4">
        <h2 id="materials-title" className="text-lg font-semibold">
          Materiales
        </h2>
        <div className="grid gap-8 lg:grid-cols-2">
          <MaterialsList
            materials={materials.materials}
            showTarget={false}
            empty="Este grupo todavía no tiene materiales."
          />
          {materials.canPublish && (
            <MaterialForm
              targets={[{ value: `group:${group.id}`, label: group.name, group: "Grupos" }]}
            />
          )}
        </div>
      </section>
    </div>
  );
}
