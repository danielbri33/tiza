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

export type PeriodOverview = {
  period: Period;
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
      const row = await tx.payrollPeriod.findUnique({
        where: { organizationId_period: { organizationId: member.organizationId, period } },
        include: {
          runs: {
            include: {
              teacher: { select: { displayName: true } },
              _count: { select: { lines: true } },
            },
          },
        },
      });
      if (!row) return { period, status: null, runs: [] };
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
      return { period, status: row.status, runs };
    },
    client,
  );
}
