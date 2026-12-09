import { RUN_STATUS_LABEL } from "@/components/payroll/labels";
import type { Period } from "@/modules/billing/domain/monthly-charge";

import { payrollCsv, UTF8_BOM } from "../domain/csv";
import { renderPayrollPdf } from "../infrastructure/payroll-pdf";
import type { PayrollMember, PayrollOptions } from "./common";
import { findPayrollDetail, payrollPeriodOverview } from "./queries";

/** CSV (con BOM para Excel) de las liquidaciones de un mes. Admin o dueña. */
export async function periodCsv(
  member: PayrollMember,
  period: Period,
  options: PayrollOptions = {},
): Promise<string> {
  const overview = await payrollPeriodOverview(member, period, options);
  return (
    UTF8_BOM +
    payrollCsv(
      overview.runs.map((r) => ({
        teacherName: r.teacherName,
        teacherRut: r.teacherRut,
        period,
        status: RUN_STATUS_LABEL[r.status],
        lessons: r.lines,
        gross: r.gross,
        withholdingRateBp: r.withholdingRateBp,
        withholding: r.withholding,
        net: r.net,
      })),
    )
  );
}

/**
 * PDF de una liquidación, con los mismos permisos que su detalle (el profe
 * solo las suyas y no en borrador). null si no existe o no corresponde.
 */
export async function payrollPdf(
  member: PayrollMember,
  runId: string,
  { client, now = new Date(), organizationName }: PayrollOptions & { organizationName: string },
): Promise<{ filename: string; pdf: Buffer } | null> {
  const detail = await findPayrollDetail(member, runId, { client });
  if (!detail) return null;
  const pdf = await renderPayrollPdf({ detail, organizationName, generatedAt: now });
  const slug = detail.teacherName
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
  return { filename: `liquidacion-${detail.period}-${slug}.pdf`, pdf };
}
