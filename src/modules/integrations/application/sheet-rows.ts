import type { Tx } from "@/lib/db";
import { realEmail } from "@/lib/no-email";

import {
  attendanceRows,
  type CellValue,
  type LessonForSheet,
  lessonRow,
  paymentRow,
  payrollRow,
  type ReadOnlyTab,
} from "../domain/sheets";
import type { StudentForSheet } from "../domain/student-sync";

/**
 * Filas de cada pestaña leídas desde la base. Las usan Google Sheets y la
 * exportación a Excel, así que ambas muestran lo mismo.
 */
export type SheetRow = { tab: ReadOnlyTab; entityId: string; values: CellValue[] };

const lessonSelect = {
  id: true,
  startsAt: true,
  endsAt: true,
  modality: true,
  status: true,
  group: { select: { name: true } },
  subject: { select: { name: true } },
  teacher: { select: { displayName: true } },
  attendees: {
    select: {
      studentId: true,
      attendance: true,
      student: { select: { user: { select: { name: true } } } },
    },
  },
} as const;

export async function lessonRows(tx: Tx, where: object): Promise<SheetRow[]> {
  const lessons = await tx.lesson.findMany({
    where,
    select: lessonSelect,
    orderBy: { startsAt: "asc" },
  });
  return lessons.flatMap((l) => {
    const lesson: LessonForSheet = {
      id: l.id,
      startsAt: l.startsAt,
      endsAt: l.endsAt,
      title: l.group?.name ?? l.subject.name,
      subject: l.subject.name,
      teacher: l.teacher.displayName,
      modality: l.modality,
      status: l.status,
      attendees: l.attendees
        .map((a) => ({
          studentId: a.studentId,
          name: a.student.user.name,
          attendance: a.attendance,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, "es")),
    };
    return [
      { tab: "Clases" as const, entityId: l.id, values: lessonRow(lesson) },
      ...attendanceRows(lesson).map((r) => ({ tab: "Asistencia" as const, ...r })),
    ];
  });
}

export async function paymentRows(tx: Tx, where: object): Promise<SheetRow[]> {
  const payments = await tx.payment.findMany({
    where,
    select: {
      id: true,
      createdAt: true,
      amount: true,
      method: true,
      status: true,
      transferReference: true,
      externalId: true,
      student: { select: { user: { select: { name: true } } } },
    },
    orderBy: { createdAt: "asc" },
  });
  return payments.map((p) => ({
    tab: "Pagos" as const,
    entityId: p.id,
    values: paymentRow({
      id: p.id,
      createdAt: p.createdAt,
      student: p.student.user.name,
      amount: p.amount,
      method: p.method,
      status: p.status,
      reference: p.transferReference ?? p.externalId,
    }),
  }));
}

export async function payrollRows(tx: Tx, where: object): Promise<SheetRow[]> {
  const runs = await tx.payrollRun.findMany({
    where,
    select: {
      id: true,
      status: true,
      gross: true,
      withholding: true,
      net: true,
      period: { select: { period: true } },
      teacher: { select: { displayName: true } },
    },
    orderBy: [{ period: { period: "asc" } }, { teacher: { displayName: "asc" } }],
  });
  return runs.map((r) => ({
    tab: "Liquidaciones" as const,
    entityId: r.id,
    values: payrollRow({
      id: r.id,
      period: r.period.period,
      teacher: r.teacher.displayName,
      gross: r.gross,
      withholding: r.withholding,
      net: r.net,
      status: r.status,
    }),
  }));
}

export async function studentsForSheet(tx: Tx, where: object): Promise<StudentForSheet[]> {
  const email = { select: { email: true } } as const;
  const students = await tx.student.findMany({
    where,
    select: {
      id: true,
      level: true,
      school: true,
      isMinor: true,
      user: { select: { name: true, email: true } },
      guardians: {
        select: { guardian: { select: { user: email } } },
        orderBy: { isPayer: "desc" },
        take: 1,
      },
      invitations: {
        where: { role: "guardian", acceptedAt: null },
        select: { email: true },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
    orderBy: { user: { name: "asc" } },
  });
  return students.map((s) => ({
    id: s.id,
    name: s.user.name,
    email: realEmail(s.user.email),
    isMinor: s.isMinor,
    guardianEmail: s.guardians[0]?.guardian.user.email ?? s.invitations[0]?.email ?? null,
    level: s.level,
    school: s.school,
  }));
}
