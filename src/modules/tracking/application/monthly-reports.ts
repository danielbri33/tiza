import { z } from "zod";

import type { PrismaClient } from "@/generated/prisma/client";
import { getDb, type Tx, withOrg } from "@/lib/db";
import { type EmailSender, sendEmail } from "@/lib/email";
import { appUrl } from "@/lib/env";
import { localDateKey } from "@/lib/format";
import { emitEvent } from "@/lib/outbox";
import { agingByStudent } from "@/modules/billing/application/delinquency";
import { studentBalance } from "@/modules/billing/application/ledger";
import { safeFilename } from "@/modules/files/domain/upload";
import { defaultStorage, type FileStorage } from "@/modules/files/infrastructure/storage";
import { can } from "@/modules/identity/domain/permissions";

import { monthlyReportEmail } from "../infrastructure/report-email";
import { renderReportPdf } from "../infrastructure/report-pdf";
import {
  familyStudentIds,
  isOwnerOrAdmin,
  runAs,
  TrackingError,
  type TrackingMember,
} from "./common";
import { loadProgressMonths, monthRange, monthsEndingAt } from "./progress";
import type { MonthlyReportData } from "./report-data";

export type ReportStatus = "generated" | "sent" | "failed";

export type ReportOptions = {
  client?: PrismaClient;
  storage?: FileStorage;
  /** Quien manda los correos (en tests, un doble). */
  send?: EmailSender;
  now?: Date;
};

const PERIOD = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

/** El mes anterior al de `now` (en hora de Chile), "YYYY-MM". */
export function previousPeriod(now: Date): string {
  return monthsEndingAt(localDateKey(now).slice(0, 7), 2)[0]!;
}

/** Dónde vive el PDF: un archivo por alumno y mes. */
export const reportStorageKey = (organizationId: string, studentId: string, period: string) =>
  `orgs/${organizationId}/reports/${studentId}/${period}.pdf`;

const inPeriod = (date: Date, period: string) => localDateKey(date).startsWith(`${period}-`);

/** Primer día del mes y del mes siguiente, como fechas (para columnas `date`). */
function periodDays(period: string): { gte: Date; lt: Date } {
  const [y, m] = period.split("-").map(Number) as [number, number];
  return { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) };
}

/**
 * Junta todo lo que lleva el reporte de un alumno en un mes (SPEC §7):
 * progreso, notas con comentario, observaciones para la familia y estado de
 * pago al momento de generarlo. Solo lo visible para la familia.
 */
export async function buildReportData(
  tx: Tx,
  studentId: string,
  period: string,
  now: Date,
): Promise<MonthlyReportData> {
  const range = monthRange([period]);
  const [student, [progress], graded, notes, balance, agings] = await Promise.all([
    tx.student.findUniqueOrThrow({
      where: { id: studentId },
      select: { user: { select: { name: true } }, organization: { select: { name: true } } },
    }),
    loadProgressMonths(tx, studentId, [period], true),
    tx.submission.findMany({
      where: { studentId, status: "graded", assignment: { dueOn: periodDays(period) } },
      select: {
        scoreTenths: true,
        feedback: true,
        assignment: { select: { title: true, dueOn: true } },
      },
      orderBy: [{ assignment: { dueOn: "asc" } }, { assignment: { title: "asc" } }],
    }),
    tx.lessonNote.findMany({
      where: {
        visibility: "guardians_and_students",
        publicNotes: { not: null },
        lesson: {
          startsAt: { gte: range.from, lt: range.to },
          status: { not: "cancelled_by_teacher" },
          attendees: { some: { studentId } },
        },
      },
      select: {
        publicNotes: true,
        lesson: { select: { startsAt: true, teacher: { select: { displayName: true } } } },
      },
      orderBy: { lesson: { startsAt: "asc" } },
    }),
    studentBalance(tx, studentId),
    agingByStudent(tx, localDateKey(now), [studentId]),
  ]);

  return {
    organizationName: student.organization.name,
    studentName: student.user.name,
    period,
    progress: progress!,
    grades: graded.map((g) => ({
      title: g.assignment.title,
      dueOn: g.assignment.dueOn.toISOString().slice(0, 10),
      scoreTenths: g.scoreTenths ?? 0,
      feedback: g.feedback,
    })),
    comments: notes
      .filter((n) => inPeriod(n.lesson.startsAt, period) && n.publicNotes?.trim())
      .map((n) => ({
        date: localDateKey(n.lesson.startsAt),
        teacherName: n.lesson.teacher.displayName,
        text: n.publicNotes!.trim(),
      })),
    payment: { balance, aging: agings[0]?.aging ?? { status: "paid_up" } },
    generatedAt: now,
  };
}

/** Alumnos con actividad en el mes: clases (no canceladas por el profe) o tareas. */
async function activeStudentIds(tx: Tx, period: string): Promise<string[]> {
  const range = monthRange([period]);
  const [attendees, submissions] = await Promise.all([
    tx.lessonAttendee.findMany({
      where: {
        lesson: {
          startsAt: { gte: range.from, lt: range.to },
          status: { not: "cancelled_by_teacher" },
        },
      },
      select: { studentId: true, lesson: { select: { startsAt: true } } },
    }),
    tx.submission.findMany({
      where: { assignment: { dueOn: periodDays(period) } },
      select: { studentId: true },
    }),
  ]);
  const ids = new Set([
    ...attendees.filter((a) => inPeriod(a.lesson.startsAt, period)).map((a) => a.studentId),
    ...submissions.map((s) => s.studentId),
  ]);
  return [...ids].sort();
}

const isUniqueConflict = (error: unknown) =>
  typeof error === "object" && error !== null && "code" in error && error.code === "P2002";

type ReportRow = { id: string; status: ReportStatus };

/**
 * Genera el reporte de un alumno y mes si no existe: arma los datos, sube el
 * PDF y crea el registro (inmutable) con su evento `monthly_report.generated`.
 * Idempotente: si ya existe, lo devuelve tal cual.
 */
async function generateReport(
  client: PrismaClient,
  storage: FileStorage,
  organizationId: string,
  studentId: string,
  period: string,
  generatedById: string | null,
  now: Date,
): Promise<{ report: ReportRow; data: MonthlyReportData | null; created: boolean }> {
  const select = { id: true, status: true } as const;
  const asOrg = { client, ...(generatedById ? { userId: generatedById } : {}) };
  const existing = await withOrg(
    organizationId,
    (tx) =>
      tx.monthlyReport.findUnique({ where: { studentId_period: { studentId, period } }, select }),
    asOrg,
  );
  if (existing) return { report: existing, data: null, created: false };

  const data = await withOrg(
    organizationId,
    (tx) => buildReportData(tx, studentId, period, now),
    asOrg,
  );
  const storageKey = reportStorageKey(organizationId, studentId, period);
  await storage.put(storageKey, await renderReportPdf(data), "application/pdf");

  try {
    const report = await withOrg(
      organizationId,
      async (tx) => {
        const row = await tx.monthlyReport.create({
          data: { organizationId, studentId, period, storageKey, generatedById },
          select,
        });
        await emitEvent(tx, organizationId, "monthly_report.generated", {
          reportId: row.id,
          studentId,
          period,
        });
        return row;
      },
      asOrg,
    );
    return { report, data, created: true };
  } catch (error) {
    // Otro proceso lo generó al mismo tiempo: el PDF es el mismo archivo.
    if (!isUniqueConflict(error)) throw error;
    const row = await withOrg(
      organizationId,
      (tx) =>
        tx.monthlyReport.findUniqueOrThrow({
          where: { studentId_period: { studentId, period } },
          select,
        }),
      asOrg,
    );
    return { report: row, data: null, created: false };
  }
}

/**
 * Manda el correo del reporte a los apoderados del alumno y registra el envío:
 * `sent` (con `sent_at` y evento `monthly_report.sent`) o `failed` si no hay a
 * quién mandarlo o el envío falla. Un `failed` se reintenta en la próxima pasada.
 */
async function deliverReport(
  client: PrismaClient,
  organizationId: string,
  report: ReportRow,
  studentId: string,
  period: string,
  data: MonthlyReportData | null,
  send: EmailSender,
  now: Date,
): Promise<ReportStatus> {
  if (report.status === "sent") return "sent";

  const { guardians, content } = await withOrg(
    organizationId,
    async (tx) => ({
      guardians: await tx.studentGuardian.findMany({
        where: { studentId },
        select: { guardian: { select: { user: { select: { name: true, email: true } } } } },
        orderBy: { isPayer: "desc" },
      }),
      content: data ?? (await buildReportData(tx, studentId, period, now)),
    }),
    { client },
  );

  let ok = guardians.length > 0;
  if (ok) {
    try {
      const url = `${appUrl()}/familia/reportes`;
      for (const { guardian } of guardians) {
        await send(
          await monthlyReportEmail({
            to: guardian.user.email,
            guardianName: guardian.user.name,
            data: content,
            url,
          }),
        );
      }
    } catch (error) {
      console.error(`No se pudo enviar el reporte ${report.id}`, error);
      ok = false;
    }
  }

  // failed → failed no se registra de nuevo: queda igual para reintentar.
  if (!ok && report.status === "failed") return "failed";
  await withOrg(
    organizationId,
    async (tx) => {
      await tx.monthlyReport.update({
        where: { id: report.id },
        data: ok ? { status: "sent", sentAt: now } : { status: "failed" },
      });
      if (ok) {
        await emitEvent(tx, organizationId, "monthly_report.sent", {
          reportId: report.id,
          studentId,
          period,
          recipients: guardians.length,
        });
      }
    },
    { client },
  );
  return ok ? "sent" : "failed";
}

export type ReportsRun = {
  organizationId: string;
  period: string;
  generated: number;
  sent: number;
  failed: number;
};

/** Genera y envía los reportes de un espacio y mes. Idempotente. */
async function runForOrg(
  client: PrismaClient,
  organizationId: string,
  period: string,
  generatedById: string | null,
  options: Required<Pick<ReportOptions, "storage" | "send" | "now">>,
): Promise<ReportsRun> {
  const run: ReportsRun = { organizationId, period, generated: 0, sent: 0, failed: 0 };
  const studentIds = await withOrg(organizationId, (tx) => activeStudentIds(tx, period), {
    client,
  });
  for (const studentId of studentIds) {
    const { report, data, created } = await generateReport(
      client,
      options.storage,
      organizationId,
      studentId,
      period,
      generatedById,
      options.now,
    );
    if (created) run.generated += 1;
    if (report.status === "sent") continue;
    const status = await deliverReport(
      client,
      organizationId,
      report,
      studentId,
      period,
      data,
      options.send,
      options.now,
    );
    if (status === "sent") run.sent += 1;
    else run.failed += 1;
  }
  return run;
}

/**
 * Tarea del día 2 de cada mes (SPEC §7): el reporte del mes anterior para cada
 * alumno con actividad, en todos los espacios. Reintenta los que fallaron.
 */
export async function runMonthlyReportsJob(
  client: PrismaClient,
  options: Omit<ReportOptions, "client"> = {},
): Promise<ReportsRun[]> {
  const now = options.now ?? new Date();
  const period = previousPeriod(now);
  const opts = {
    now,
    storage: options.storage ?? defaultStorage(),
    send: options.send ?? sendEmail,
  };
  const orgs = await client.$queryRaw<{ id: string }[]>`
    SELECT scheduled_job_organization_ids() AS id`;
  const runs: ReportsRun[] = [];
  for (const { id } of orgs) runs.push(await runForOrg(client, id, period, null, opts));
  return runs;
}

/**
 * La dueña o un admin genera (y envía) a mano los reportes de un mes que ya
 * terminó: útil si la tarea no corrió o hubo envíos fallidos.
 */
export async function generateReportsNow(
  member: TrackingMember,
  period: unknown,
  options: ReportOptions = {},
): Promise<ReportsRun> {
  if (!isOwnerOrAdmin(member.actor)) throw new TrackingError("forbidden");
  const now = options.now ?? new Date();
  const parsed = PERIOD.safeParse(period);
  if (!parsed.success || parsed.data >= localDateKey(now).slice(0, 7)) {
    throw new TrackingError("invalid_period");
  }
  return runForOrg(
    options.client ?? getDb(),
    member.organizationId,
    parsed.data,
    member.actor.userId,
    {
      now,
      storage: options.storage ?? defaultStorage(),
      send: options.send ?? sendEmail,
    },
  );
}

export type ReportListItem = {
  id: string;
  studentId: string;
  studentName: string;
  period: string;
  status: ReportStatus;
  sentAt: Date | null;
  createdAt: Date;
  /** Hay PDF para descargar. */
  hasPdf: boolean;
};

const listSelect = {
  id: true,
  studentId: true,
  period: true,
  status: true,
  sentAt: true,
  createdAt: true,
  storageKey: true,
  student: { select: { user: { select: { name: true } } } },
} as const;

type ListRow = {
  id: string;
  studentId: string;
  period: string;
  status: ReportStatus;
  sentAt: Date | null;
  createdAt: Date;
  storageKey: string | null;
  student: { user: { name: string } };
};

const toItem = (r: ListRow): ReportListItem => ({
  id: r.id,
  studentId: r.studentId,
  studentName: r.student.user.name,
  period: r.period,
  status: r.status,
  sentAt: r.sentAt,
  createdAt: r.createdAt,
  hasPdf: r.storageKey !== null,
});

/** Reportes de los pupilos del apoderado, del más nuevo al más antiguo. */
export async function familyReports(
  member: TrackingMember,
  options: Pick<ReportOptions, "client"> = {},
): Promise<ReportListItem[]> {
  const ids = familyStudentIds(member.actor).filter((studentId) =>
    can(member.actor, "reports.view", { reportKind: "student", studentId }),
  );
  if (ids.length === 0) return [];
  return runAs(
    member,
    async (tx) =>
      (
        await tx.monthlyReport.findMany({
          where: { studentId: { in: ids } },
          select: listSelect,
          orderBy: [{ period: "desc" }, { student: { user: { name: "asc" } } }],
        })
      ).map(toItem),
    options.client,
  );
}

/** Reportes de un mes (dueña y admin), por nombre del alumno. */
export async function reportsForPeriod(
  member: TrackingMember,
  period: unknown,
  options: Pick<ReportOptions, "client"> = {},
): Promise<ReportListItem[]> {
  if (!isOwnerOrAdmin(member.actor)) throw new TrackingError("forbidden");
  const parsed = PERIOD.safeParse(period);
  if (!parsed.success) throw new TrackingError("invalid_period");
  return runAs(
    member,
    async (tx) =>
      (
        await tx.monthlyReport.findMany({
          where: { period: parsed.data },
          select: listSelect,
          orderBy: { student: { user: { name: "asc" } } },
        })
      ).map(toItem),
    options.client,
  );
}

/**
 * URL firmada (10 minutos) para descargar el PDF. Lo pueden bajar los
 * apoderados del alumno, la dueña y los admins. Si no, `not_found`.
 */
export async function reportDownloadUrl(
  member: TrackingMember,
  reportId: string,
  options: Pick<ReportOptions, "client" | "storage"> = {},
): Promise<string> {
  if (!z.uuid().safeParse(reportId).success) throw new TrackingError("not_found");
  const report = await runAs(
    member,
    (tx) =>
      tx.monthlyReport.findUnique({
        where: { id: reportId },
        select: {
          studentId: true,
          period: true,
          storageKey: true,
          student: { select: { user: { select: { name: true } } } },
        },
      }),
    options.client,
  );
  if (
    !report?.storageKey ||
    !can(member.actor, "reports.view", { reportKind: "student", studentId: report.studentId })
  ) {
    throw new TrackingError("not_found");
  }
  const filename = safeFilename(`Reporte ${report.period} ${report.student.user.name}.pdf`);
  return (options.storage ?? defaultStorage()).presignDownload(report.storageKey, filename);
}

/**
 * Completa el PDF de los reportes que no lo tienen (los de la demo). Usa los
 * datos de hoy, con la fecha en que se creó el registro. Idempotente.
 */
export async function backfillReportPdfs(
  client: PrismaClient,
  storage: FileStorage = defaultStorage(),
): Promise<number> {
  const orgs = await client.$queryRaw<{ id: string }[]>`
    SELECT scheduled_job_organization_ids() AS id`;
  let done = 0;
  for (const { id: organizationId } of orgs) {
    const missing = await withOrg(
      organizationId,
      (tx) =>
        tx.monthlyReport.findMany({
          where: { storageKey: null },
          select: { id: true, studentId: true, period: true, createdAt: true },
        }),
      { client },
    );
    for (const r of missing) {
      const data = await withOrg(
        organizationId,
        (tx) => buildReportData(tx, r.studentId, r.period, r.createdAt),
        { client },
      );
      const key = reportStorageKey(organizationId, r.studentId, r.period);
      await storage.put(key, await renderReportPdf(data), "application/pdf");
      await withOrg(
        organizationId,
        (tx) => tx.monthlyReport.update({ where: { id: r.id }, data: { storageKey: key } }),
        { client },
      );
      done += 1;
    }
  }
  return done;
}
