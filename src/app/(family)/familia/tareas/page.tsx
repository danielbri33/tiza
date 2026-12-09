import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { SubmitForm } from "@/components/tracking/assignment-forms";
import { dueOnLabel, SUBMISSION_STATUS_LABEL } from "@/components/tracking/labels";
import { requireMember } from "@/lib/current-member";
import { formatDateTimeCL } from "@/lib/format";
import { formatFileSize } from "@/modules/files/domain/upload";
import {
  type FamilyAssignment,
  familyAssignments,
} from "@/modules/tracking/application/assignments";
import { formatGrade } from "@/modules/tracking/domain/grades";

export const metadata: Metadata = { title: "Tareas · Tiza" };

export default function FamilyAssignmentsPage() {
  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Tareas</h1>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { organization, actor } = await requireMember(["guardian", "student"]);
  await connection();
  const lists = await familyAssignments({ organizationId: organization.id, actor });
  if (lists.length === 0) {
    return <p className="text-muted-foreground">No hay alumnos asociados a tu cuenta.</p>;
  }
  const many = lists.length > 1;
  return (
    <div className="flex flex-col gap-8">
      {!actor.studentId && (
        <p className="text-sm text-muted-foreground">
          Las tareas las entrega el alumno desde su cuenta. Aquí ves el estado y las notas.
        </p>
      )}
      {lists.map((list) => (
        <section
          key={list.studentId}
          aria-label={many ? `Tareas de ${list.studentName}` : undefined}
          className="flex flex-col gap-3"
        >
          {many && <h2 className="text-lg font-semibold">{list.studentName}</h2>}
          {list.assignments.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todavía no hay tareas.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {list.assignments.map((a) => (
                <AssignmentCard key={a.id} assignment={a} />
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

function AssignmentCard({ assignment: a }: { assignment: FamilyAssignment }) {
  const s = a.submission;
  return (
    <li className="flex flex-col gap-2 rounded-lg border p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <span className="flex flex-col">
          <span className="font-medium">{a.title}</span>
          <span className="text-muted-foreground">
            {a.subject} · {a.teacherName} · entrega {dueOnLabel(a.dueOn)}
          </span>
        </span>
        <span className="font-medium">
          {SUBMISSION_STATUS_LABEL[s.status]}
          {s.late && " · atrasada"}
          {s.scoreTenths !== null && ` · ${formatGrade(s.scoreTenths)}`}
        </span>
      </div>
      {a.instructions && <p className="whitespace-pre-line">{a.instructions}</p>}
      {a.attachment && (
        <p>
          Adjunto:{" "}
          <a
            href={`/api/archivos/${a.attachment.id}`}
            className="underline-offset-4 hover:underline"
          >
            {a.attachment.filename}
          </a>{" "}
          <span className="text-muted-foreground">({formatFileSize(a.attachment.sizeBytes)})</span>
        </p>
      )}
      {s.file && (
        <p>
          Entrega:{" "}
          <a href={`/api/archivos/${s.file.id}`} className="underline-offset-4 hover:underline">
            {s.file.filename}
          </a>
          {s.submittedAt && (
            <span className="text-muted-foreground"> · {formatDateTimeCL(s.submittedAt)}</span>
          )}
        </p>
      )}
      {s.feedback && (
        <p className="border-l-2 pl-3">
          <span className="font-medium">Comentario: </span>
          {s.feedback}
        </p>
      )}
      {a.canSubmit && <SubmitForm assignmentId={a.id} again={s.file !== null} />}
    </li>
  );
}
