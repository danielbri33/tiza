import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg } from "@/lib/db";
import { can } from "@/modules/identity/domain/permissions";
import { periodRange } from "@/modules/payroll/application/prepare";

import {
  READ_ONLY_TAB_NAMES,
  READ_ONLY_TABS,
  STUDENTS_TAB,
  STUDENTS_TAB_HEADERS,
} from "../domain/sheets";
import { STUDENT_COLUMNS } from "../domain/student-row";
import { studentRow } from "../domain/student-sync";
import { type WorkbookTab, writeWorkbook } from "../infrastructure/xlsx";
import { lessonRows, paymentRows, payrollRows, studentsForSheet } from "./sheet-rows";
import { IntegrationError, type IntegrationsMember } from "./sheets";

const studentsTab = (rows: WorkbookTab["rows"]): WorkbookTab => ({
  name: STUDENTS_TAB,
  headers: STUDENT_COLUMNS,
  rows,
  choices: { "Menor de edad": ["Sí", "No"] },
});

/** Plantilla vacía para importar alumnos. */
export const studentsTemplate = () => writeWorkbook([studentsTab([])]);

/** Todos los alumnos, en el mismo formato que se importa: se edita y se vuelve a subir. */
export async function exportStudents(
  member: IntegrationsMember,
  { client }: { client?: PrismaClient } = {},
) {
  if (!can(member.actor, "family.invite")) throw new IntegrationError("forbidden");
  const students = await withOrg(member.organizationId, (tx) => studentsForSheet(tx, {}), {
    client,
    userId: member.actor.userId,
  });
  const withoutStatus = STUDENTS_TAB_HEADERS.length - 1;
  return writeWorkbook([studentsTab(students.map((s) => studentRow(s).slice(0, withoutStatus)))]);
}

/** Un mes ("2026-12") en un libro: Clases, Asistencia, Pagos y Liquidaciones. */
export async function exportMonth(
  member: IntegrationsMember,
  month: string,
  { client }: { client?: PrismaClient } = {},
) {
  const { actor, organizationId } = member;
  const allowed = (
    ["lesson.view", "attendance.view", "billing.view", "payroll.view"] as const
  ).every((action) => can(actor, action));
  if (!allowed) throw new IntegrationError("forbidden");
  const { from, to } = periodRange(month);
  const rows = await withOrg(
    organizationId,
    async (tx) => [
      ...(await lessonRows(tx, { startsAt: { gte: from, lt: to } })),
      ...(await paymentRows(tx, { createdAt: { gte: from, lt: to } })),
      ...(await payrollRows(tx, { period: { period: month } })),
    ],
    { client, userId: actor.userId },
  );
  return writeWorkbook(
    READ_ONLY_TAB_NAMES.map((name) => ({
      name,
      headers: READ_ONLY_TABS[name],
      rows: rows.filter((r) => r.tab === name).map((r) => r.values),
    })),
  );
}
