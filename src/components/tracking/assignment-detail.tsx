import { formatDateTimeCL } from "@/lib/format";
import { formatFileSize } from "@/modules/files/domain/upload";
import type { AssignmentDetail } from "@/modules/tracking/application/assignments";
import { formatGrade } from "@/modules/tracking/domain/grades";

import { GradeForm } from "./assignment-forms";
import { dueOnLabel, SUBMISSION_STATUS_LABEL } from "./labels";

/** Detalle de una tarea para el personal: datos, adjunto y entregas con su nota. */
export function AssignmentDetailView({ detail }: { detail: AssignmentDetail }) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{detail.title}</h1>
        <p className="text-muted-foreground">
          Entrega: {dueOnLabel(detail.dueOn)} ·{" "}
          {detail.target.kind === "group" ? "Grupo" : "Alumno"}: {detail.target.name} ·{" "}
          {detail.teacherName}
        </p>
      </div>
      {detail.instructions && <p className="whitespace-pre-line">{detail.instructions}</p>}
      {detail.attachment && (
        <p className="text-sm">
          Adjunto:{" "}
          <a
            href={`/api/archivos/${detail.attachment.id}`}
            className="font-medium underline-offset-4 hover:underline"
          >
            {detail.attachment.filename}
          </a>{" "}
          <span className="text-muted-foreground">
            ({formatFileSize(detail.attachment.sizeBytes)})
          </span>
        </p>
      )}

      <section aria-labelledby="submissions-title" className="flex flex-col gap-3">
        <h2 id="submissions-title" className="text-lg font-semibold">
          Entregas
        </h2>
        {detail.submissions.length === 0 ? (
          <p className="text-sm text-muted-foreground">Esta tarea no tiene alumnos.</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border">
            {detail.submissions.map((s) => (
              <li key={s.studentId} className="flex flex-col gap-3 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{s.studentName}</span>
                  <span className="text-muted-foreground">
                    {SUBMISSION_STATUS_LABEL[s.status]}
                    {s.late && " · atrasada"}
                    {s.scoreTenths !== null && ` · nota ${formatGrade(s.scoreTenths)}`}
                  </span>
                </div>
                {s.file && (
                  <p>
                    <a
                      href={`/api/archivos/${s.file.id}`}
                      className="underline-offset-4 hover:underline"
                    >
                      {s.file.filename}
                    </a>{" "}
                    <span className="text-muted-foreground">
                      ({formatFileSize(s.file.sizeBytes)}
                      {s.submittedAt && ` · ${formatDateTimeCL(s.submittedAt)}`})
                    </span>
                  </p>
                )}
                {detail.canGrade ? (
                  <GradeForm
                    assignmentId={detail.id}
                    studentId={s.studentId}
                    studentName={s.studentName}
                    grade={s.scoreTenths === null ? "" : formatGrade(s.scoreTenths)}
                    feedback={s.feedback ?? ""}
                  />
                ) : (
                  s.feedback && <p className="text-muted-foreground">{s.feedback}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
