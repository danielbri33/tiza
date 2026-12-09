import { formatCLP } from "@/lib/format";
import type { Aging } from "@/modules/billing/domain/aging";

import { formatGrade } from "../domain/grades";
import type { StudentProgress } from "../domain/progress";

/** Todo lo que lleva el reporte mensual (PDF y correo). */
export type MonthlyReportData = {
  organizationName: string;
  studentName: string;
  /** "YYYY-MM" */
  period: string;
  progress: StudentProgress;
  grades: { title: string; dueOn: string; scoreTenths: number; feedback: string | null }[];
  /** Observaciones para la familia de las notas de clase del mes. */
  comments: { date: string; teacherName: string; text: string }[];
  /** Al momento de generar el reporte. */
  payment: { balance: number; aging: Aging };
  generatedAt: Date;
};

const pct = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 1 });

export const attendanceText = (p: StudentProgress) =>
  p.attendanceBp === null ? "-" : `${pct.format(p.attendanceBp / 100)} %`;

export const averageText = (p: StudentProgress) =>
  p.averageTenths === null ? "-" : formatGrade(p.averageTenths);

const dateText = (key: string) => key.split("-").reverse().join("-");

/** "Al día", "Por vencer: $25.000 (vence el 05-01-2027)" o "Vencido: … (12 días de atraso)". */
export function paymentText(payment: MonthlyReportData["payment"]): string {
  const { aging, balance } = payment;
  switch (aging.status) {
    case "paid_up":
      return balance < 0 ? `Al día, con saldo a favor de ${formatCLP(-balance)}` : "Al día";
    case "upcoming":
      return `Por vencer: ${formatCLP(aging.pendingAmount)} (vence el ${dateText(aging.nextDueOn)})`;
    case "overdue":
      return `Vencido: ${formatCLP(aging.overdueAmount)} (${aging.daysOverdue} ${
        aging.daysOverdue === 1 ? "día" : "días"
      } de atraso)`;
  }
}
