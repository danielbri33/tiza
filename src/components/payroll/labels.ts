import { format } from "date-fns";
import { es } from "date-fns/locale";

import { parsePeriod } from "@/modules/billing/domain/monthly-charge";
import type { PayrollLineRow, RunStatus } from "@/modules/payroll/application/queries";

export const RUN_STATUS_LABEL: Record<RunStatus, string> = {
  draft: "Borrador",
  in_review: "En revisión",
  approved: "Aprobada",
  paid: "Pagada",
};

export const RULE_LABEL: Record<PayrollLineRow["rule"], string> = {
  lesson_completed: "Dictada",
  student_no_show: "Ausencia sin aviso",
  late_cancellation: "Cancelación tardía",
};

/** "2026-11" → "noviembre 2026". */
export function monthLabel(period: string): string {
  const { year, month } = parsePeriod(period);
  return format(new Date(year, month - 1, 1), "MMMM yyyy", { locale: es });
}

/** 1525 → "15,25 %". */
export function percentFromBp(bp: number): string {
  return `${(bp / 100).toLocaleString("es-CL", { maximumFractionDigits: 2 })} %`;
}
