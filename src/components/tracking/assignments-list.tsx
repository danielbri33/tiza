import Link from "next/link";

import type { AssignmentSummary } from "@/modules/tracking/application/assignments";

import { dueOnLabel } from "./labels";

/** Tareas con su avance (entregadas y calificadas); cada una lleva a su detalle. */
export function AssignmentsList({
  assignments,
  hrefFor,
  showTarget = true,
  empty = "Todavía no hay tareas.",
}: {
  assignments: AssignmentSummary[];
  hrefFor: (id: string) => string;
  showTarget?: boolean;
  empty?: string;
}) {
  if (assignments.length === 0) {
    return <p className="text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <ul className="flex flex-col divide-y rounded-lg border">
      {assignments.map((a) => (
        <li key={a.id}>
          <Link
            href={hrefFor(a.id)}
            className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="flex flex-col">
              <span className="font-medium">{a.title}</span>
              <span className="text-muted-foreground">
                Entrega: {dueOnLabel(a.dueOn)}
                {showTarget &&
                  ` · ${a.target.kind === "group" ? "Grupo" : "Alumno"}: ${a.target.name}`}
              </span>
            </span>
            <span className="text-muted-foreground">
              {a.submitted}/{a.total} entregadas · {a.graded} calificadas
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
