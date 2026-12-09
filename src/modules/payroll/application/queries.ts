import { parsePeriod, type Period } from "@/modules/billing/domain/monthly-charge";
import { can } from "@/modules/identity/domain/permissions";

import { PayrollError, type PayrollMember, type PayrollOptions, runAs } from "./common";

export type RunStatus = "draft" | "in_review" | "approved" | "paid";

export type PeriodRunRow = {
  id: string;
  teacherId: string;
  teacherName: string;
  status: RunStatus;
  lines: number;
  gross: number | null;
  withholding: number | null;
  net: number | null;
};

export type AdjustmentRow = {
  id: string;
  teacherName: string;
  amount: number;
  reason: string;
  createdByName: string;
  /** Solo se puede quitar mientras la liquidación es borrador. */
  removable: boolean;
};

export type ObjectionRow = {
  id: string;
  teacherName: string;
  message: string;
  status: "open" | "answered" | "resolved";
  response: string | null;
  createdAt: Date;
};

export type PeriodOverview = {
  period: Period;
  /** Profes del espacio, para cargar ajustes. */
  teachers: { id: string; name: string }[];
  adjustments: AdjustmentRow[];
  objections: ObjectionRow[];
  /** null si el período aún no se prepara. */
  status: "open" | "closed" | null;
  runs: PeriodRunRow[];
};

/** Liquidaciones de un mes, para quien las prepara (admin o dueña). */
export async function payrollPeriodOverview(
  member: PayrollMember,
  period: Period,
  { client }: PayrollOptions = {},
): Promise<PeriodOverview> {
  if (!can(member.actor, "payroll.prepare")) throw new PayrollError("forbidden");
  try {
    parsePeriod(period);
  } catch {
    throw new PayrollError("invalid_period");
  }
  return runAs(
    member,
    async (tx) => {
      const teacherRows = await tx.teacher.findMany({
        select: { id: true, displayName: true },
        orderBy: { displayName: "asc" },
      });
      const teachers = teacherRows.map((t) => ({ id: t.id, name: t.displayName }));
      const row = await tx.payrollPeriod.findUnique({
        where: { organizationId_period: { organizationId: member.organizationId, period } },
        include: {
          runs: {
            include: {
              teacher: { select: { displayName: true } },
              _count: { select: { lines: true } },
              adjustments: {
                include: { createdBy: { select: { name: true } } },
                orderBy: { createdAt: "asc" },
              },
              objections: { orderBy: { createdAt: "asc" } },
            },
          },
        },
      });
      if (!row)
        return { period, status: null, teachers, adjustments: [], objections: [], runs: [] };
      const runs = row.runs
        .map((r) => ({
          id: r.id,
          teacherId: r.teacherId,
          teacherName: r.teacher.displayName,
          status: r.status,
          lines: r._count.lines,
          gross: r.gross,
          withholding: r.withholding,
          net: r.net,
        }))
        .sort((a, b) => a.teacherName.localeCompare(b.teacherName, "es"));
      const adjustments = row.runs
        .flatMap((r) =>
          r.adjustments.map((a) => ({
            id: a.id,
            teacherName: r.teacher.displayName,
            amount: a.amount,
            reason: a.reason,
            createdByName: a.createdBy.name,
            removable: r.status === "draft",
          })),
        )
        .sort((a, b) => a.teacherName.localeCompare(b.teacherName, "es"));
      const objections = row.runs
        .flatMap((r) =>
          r.objections.map((o) => ({
            id: o.id,
            teacherName: r.teacher.displayName,
            message: o.message,
            status: o.status,
            response: o.resolution,
            createdAt: o.createdAt,
          })),
        )
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      return { period, status: row.status, teachers, adjustments, objections, runs };
    },
    client,
  );
}
