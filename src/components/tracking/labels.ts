import { formatDateCL } from "@/lib/format";
import type { SubmissionStatus } from "@/modules/tracking/domain/grades";

export const SUBMISSION_STATUS_LABEL: Record<SubmissionStatus, string> = {
  pending: "Pendiente",
  submitted: "Entregada",
  graded: "Calificada",
  missing: "No entregada",
};

/** "2028-11-15" → "15 nov 2028" (mediodía, para no correrse de día). */
export function dueOnLabel(dueOn: string): string {
  return formatDateCL(new Date(`${dueOn}T12:00:00Z`));
}
