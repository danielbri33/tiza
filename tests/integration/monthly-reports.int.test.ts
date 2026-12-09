import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg } from "@/lib/db";
import type { Email } from "@/lib/email";
import type { FileStorage } from "@/modules/files/infrastructure/storage";
import { loadMember } from "@/modules/identity/application/membership";
import type { TrackingMember } from "@/modules/tracking/application/common";
import {
  buildReportData,
  familyReports,
  generateReportsNow,
  previousPeriod,
  reportDownloadUrl,
  reportsForPeriod,
  runMonthlyReportsJob,
} from "@/modules/tracking/application/monthly-reports";

import { CUMBRE, connectAndSeed, expectPgError, readDemoSeed, testStorage } from "./helpers";

const seed = readDemoSeed();
const cumbre = seed.memberships.filter((m) => m.organization_id === CUMBRE);
const ownerId = cumbre.find((m) => m.role === "owner")!.user_id;
const adminId = cumbre.find(
  (m) => m.role === "admin" && cumbre.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;
const diego = seed.teachers.find((t) => t.id.startsWith("1558db6b"))!;
const diegoGroup = seed.groups.find((g) => g.teacher_id === diego.id)!;
const enrolled = seed.enrollments
  .filter((e) => e.group_id === diegoGroup.id && e.status !== "ended")
  .map((e) => e.student_id);
const studentUsers = new Set(cumbre.filter((m) => m.role === "student").map((m) => m.user_id));
const guardiansOf = (studentId: string) =>
  seed.student_guardians
    .filter((sg) => sg.student_id === studentId)
    .map((sg) => seed.guardians.find((g) => g.id === sg.guardian_id)!.user_id);
const alumno = seed.students.find(
  (s) => enrolled.includes(s.id) && studentUsers.has(s.user_id) && guardiansOf(s.id).length > 0,
)!;
const guardianId = guardiansOf(alumno.id)[0]!;
// Otro alumno del grupo sin apoderados en común con el primero.
const otro = seed.students.find(
  (s) =>
    s.id !== alumno.id &&
    enrolled.includes(s.id) &&
    guardiansOf(s.id).length > 0 &&
    !guardiansOf(s.id).some((g) => guardiansOf(alumno.id).includes(g)),
)!;
const otroGuardianId = guardiansOf(otro.id)[0]!;

// Marzo de 2029: ningún otro archivo usa ese mes. La tarea corre el 2 de abril.
const PERIOD = "2029-03";
const NOW = new Date("2029-04-02T11:00:00Z");

describe("Reporte mensual al apoderado", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let storage: FileStorage;
  let otroEmail: string;
  let alumnoEmails: string[];
  const sent: Email[] = [];
  let failFor: string | null = null;
  const send = async (email: Email) => {
    if (email.to === failFor) throw new Error("buzón caído");
    sent.push(email);
  };

  const as = async (userId: string): Promise<TrackingMember> => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });
  const reportOf = (studentId: string) =>
    admin.monthlyReport.findUniqueOrThrow({
      where: { studentId_period: { studentId, period: PERIOD } },
    });
  const events = (type: string, reportId: string) =>
    admin.outboxEvent.count({ where: { type, payload: { path: ["reportId"], equals: reportId } } });

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    storage = await testStorage();
    otroEmail = (await admin.user.findUniqueOrThrow({ where: { id: otroGuardianId } })).email;
    alumnoEmails = (
      await admin.user.findMany({ where: { id: { in: guardiansOf(alumno.id) } } })
    ).map((u) => u.email);

    const lesson = async (
      iso: string,
      studentIds: string[],
      status: "completed" | "cancelled_by_teacher" = "completed",
    ) => {
      const startsAt = new Date(iso);
      return admin.lesson.create({
        data: {
          organizationId: CUMBRE,
          teacherId: diego.id,
          subjectId: diegoGroup.subject_id,
          groupId: diegoGroup.id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 90 * 60_000),
          modality: "in_person",
          source: "recurring",
          status,
          attendees: {
            create: studentIds.map((studentId) => ({
              organizationId: CUMBRE,
              studentId,
              attendance: "present" as const,
            })),
          },
        },
      });
    };
    const visible = await lesson("2029-03-06T20:00:00Z", [alumno.id, otro.id]);
    const staff = await lesson("2029-03-13T20:00:00Z", [alumno.id]);
    await lesson("2029-03-20T20:00:00Z", [alumno.id], "cancelled_by_teacher");

    const note = (
      lessonId: string,
      topic: string,
      publicNotes: string,
      visibility: "staff_only" | "guardians_and_students",
    ) =>
      admin.lessonNote.create({
        data: {
          organizationId: CUMBRE,
          lessonId,
          authorId: diego.user_id,
          topic,
          summary: "Resumen.",
          publicNotes,
          visibility,
        },
      });
    await note(visible.id, "Conectores", "Participó mucho en clase.", "guardians_and_students");
    await note(staff.id, "Repaso interno", "Esto no lo ve la familia.", "staff_only");

    await admin.assignment.create({
      data: {
        organizationId: CUMBRE,
        groupId: diegoGroup.id,
        teacherId: diego.id,
        title: "Ensayo de marzo",
        dueOn: new Date("2029-03-15T00:00:00Z"),
        submissions: {
          create: [
            {
              organizationId: CUMBRE,
              studentId: alumno.id,
              status: "graded",
              scoreTenths: 65,
              feedback: "Bien argumentado.",
              submittedAt: new Date("2029-03-14T20:00:00Z"),
            },
          ],
        },
      },
    });
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("el período es el mes anterior en hora de Chile", () => {
    expect(previousPeriod(NOW)).toBe(PERIOD);
    // 1 de enero a las 00:30 en Chile (03:30 UTC, horario de verano) → diciembre.
    expect(previousPeriod(new Date("2029-01-01T03:30:00Z"))).toBe("2028-12");
  });

  it("arma los datos con lo visible para la familia", async () => {
    const data = await withOrg(CUMBRE, (tx) => buildReportData(tx, alumno.id, PERIOD, NOW), {
      client: app,
    });
    expect(data.period).toBe(PERIOD);
    expect(data.progress).toMatchObject({ present: 2, marked: 2, averageTenths: 65 });
    // Solo el tema de la nota visible.
    expect(data.progress.topics).toEqual(["Conectores"]);
    expect(data.grades).toEqual([
      {
        title: "Ensayo de marzo",
        dueOn: "2029-03-15",
        scoreTenths: 65,
        feedback: "Bien argumentado.",
      },
    ]);
    expect(data.comments).toEqual([
      { date: "2029-03-06", teacherName: diego.display_name, text: "Participó mucho en clase." },
    ]);
    expect(["paid_up", "upcoming", "overdue"]).toContain(data.payment.aging.status);
  });

  it("la tarea genera el PDF, el registro y manda el correo; un envío fallido queda failed", async () => {
    failFor = otroEmail;
    const runs = await runMonthlyReportsJob(app, { now: NOW, storage, send });
    const cumbreRun = runs.find((r) => r.organizationId === CUMBRE)!;
    expect(cumbreRun).toMatchObject({ period: PERIOD, generated: 2, sent: 1, failed: 1 });

    const report = await reportOf(alumno.id);
    expect(report).toMatchObject({ status: "sent", generatedById: null });
    expect(report.sentAt).toEqual(NOW);
    expect(report.storageKey).toBe(`orgs/${CUMBRE}/reports/${alumno.id}/${PERIOD}.pdf`);
    const pdf = await storage.head(report.storageKey!);
    expect(pdf?.contentType).toBe("application/pdf");
    expect(pdf?.sizeBytes).toBeGreaterThan(1000);

    const mails = sent.filter((m) => alumnoEmails.includes(m.to));
    expect(mails).toHaveLength(alumnoEmails.length);
    expect(mails[0]!.text).toContain("6,5");
    expect(mails[0]!.subject).toMatch(/^Reporte de marzo/i);
    expect(mails[0]!.html).toContain("/familia/reportes");
    expect(await events("monthly_report.generated", report.id)).toBe(1);
    expect(await events("monthly_report.sent", report.id)).toBe(1);

    const failed = await reportOf(otro.id);
    expect(failed).toMatchObject({ status: "failed", sentAt: null });
    expect(await events("monthly_report.sent", failed.id)).toBe(0);
  });

  it("es idempotente: no duplica ni reenvía, y reintenta los fallidos", async () => {
    failFor = otroEmail;
    const before = sent.length;
    let run = (await runMonthlyReportsJob(app, { now: NOW, storage, send })).find(
      (r) => r.organizationId === CUMBRE,
    )!;
    // Sigue fallando: queda failed, sin cambios.
    expect(run).toMatchObject({ generated: 0, sent: 0, failed: 1 });
    expect(sent.length).toBe(before);

    failFor = null;
    run = (await runMonthlyReportsJob(app, { now: NOW, storage, send })).find(
      (r) => r.organizationId === CUMBRE,
    )!;
    expect(run).toMatchObject({ generated: 0, sent: 1, failed: 0 });
    expect(sent.slice(before).every((m) => m.to === otroEmail)).toBe(true);
    expect(await reportOf(otro.id)).toMatchObject({ status: "sent", sentAt: NOW });
    expect(await admin.monthlyReport.count({ where: { period: PERIOD } })).toBe(2);
  });

  it("el registro es inmutable: no se borra ni cambia su contenido o su envío", async () => {
    const { id } = await reportOf(alumno.id);
    expect(await expectPgError(() => admin.monthlyReport.delete({ where: { id } }))).toBe("42501");
    for (const data of [
      { period: "2029-02" },
      { storageKey: "otra/clave.pdf" },
      { status: "failed" as const },
      { sentAt: new Date() },
    ]) {
      expect(await expectPgError(() => admin.monthlyReport.update({ where: { id }, data }))).toBe(
        "42501",
      );
    }
  });

  it("lo descargan sus apoderados, la dueña y los admins; nadie más", async () => {
    const { id } = await reportOf(alumno.id);
    for (const userId of [guardianId, ownerId, adminId]) {
      const url = await reportDownloadUrl(await as(userId), id, { client: app, storage });
      expect(url).toContain(`reports/${alumno.id}/${PERIOD}.pdf`);
    }
    for (const userId of [otroGuardianId, diego.user_id, alumno.user_id]) {
      await expect(
        reportDownloadUrl(await as(userId), id, { client: app, storage }),
      ).rejects.toMatchObject({ code: "not_found" });
    }
    await expect(
      reportDownloadUrl(await as(ownerId), "no-es-uuid", { client: app, storage }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("la familia ve la lista de reportes de sus pupilos", async () => {
    const list = await familyReports(await as(guardianId), { client: app });
    const march = list.find((r) => r.period === PERIOD && r.studentId === alumno.id);
    expect(march).toMatchObject({ status: "sent", hasPdf: true });
    expect(list.some((r) => r.studentId === otro.id)).toBe(false);
    // El alumno no ve reportes (SPEC: los recibe el apoderado).
    expect(await familyReports(await as(alumno.user_id), { client: app })).toEqual([]);
  });

  it("la dueña o un admin los generan a mano, solo para meses terminados", async () => {
    const owner = await as(ownerId);
    await expect(
      generateReportsNow(await as(diego.user_id), PERIOD, { client: app, storage, send, now: NOW }),
    ).rejects.toMatchObject({ code: "forbidden" });
    for (const period of ["2029-04", "2029-13", "marzo"]) {
      await expect(
        generateReportsNow(owner, period, { client: app, storage, send, now: NOW }),
      ).rejects.toMatchObject({ code: "invalid_period" });
    }
    const run = await generateReportsNow(await as(adminId), PERIOD, {
      client: app,
      storage,
      send,
      now: NOW,
    });
    expect(run).toMatchObject({ generated: 0, sent: 0, failed: 0 });

    const list = await reportsForPeriod(owner, PERIOD, { client: app });
    expect(list.map((r) => r.studentId).sort()).toEqual([alumno.id, otro.id].sort());
    await expect(
      reportsForPeriod(await as(guardianId), PERIOD, { client: app }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});
