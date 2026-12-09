import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import { loadMember } from "@/modules/identity/application/membership";
import { PayrollError } from "@/modules/payroll/application/common";
import {
  computeTeacherPayroll,
  preparePayroll,
  previousPeriod,
  runPayrollCloseJob,
} from "@/modules/payroll/application/prepare";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbreSeed = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);
const memberships = inCumbreSeed(seed.memberships);
const ownerId = memberships.find((m) => m.role === "owner")!.user_id;
const adminId = memberships.find(
  (m) => m.role === "admin" && memberships.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;
const camila = inCumbreSeed(seed.teachers).find((t) => t.id.startsWith("7bd622d3"))!;
const diego = inCumbreSeed(seed.teachers).find((t) => t.id.startsWith("1558db6b"))!;
const camilaGroup = seed.groups.find((g) => g.teacher_id === camila.id)!;
const student = inCumbreSeed(seed.students)[0]!;
const november = seed.payroll_periods.find((p) => p.period === "2026-11")!;
const novemberRuns = seed.payroll_runs.filter((r) => r.period_id === november.id);

// Marzo de 2028: ningún otro archivo usa ese mes. Tasa 2028 del seed: 17 %.
const PERIOD = "2028-03";
const NOW = new Date("2028-03-20T15:00:00Z");
const at = (day: number, hour: number) => new Date(Date.UTC(2028, 2, day, hour + 3)); // hora de Chile (UTC-3 en marzo)

describe("Preparar liquidaciones (borradores)", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  const inCumbre = <T>(fn: (tx: Tx) => Promise<T>) => withOrg(CUMBRE, fn, { client: app });
  const as = async (userId: string) => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });
  const runOf = () =>
    admin.payrollRun.findFirstOrThrow({
      where: { teacherId: camila.id, period: { organizationId: CUMBRE, period: PERIOD } },
      include: { lines: { orderBy: { amount: "asc" } } },
    });

  const lesson = (
    startsAt: Date,
    minutes: number,
    status: "completed" | "cancelled_late" | "cancelled_by_teacher" | "scheduled",
    opts: { group?: boolean; attendance?: "present" | "absent_no_notice" | "absent_notice" } = {},
  ) =>
    admin.lesson.create({
      data: {
        organizationId: CUMBRE,
        teacherId: camila.id,
        subjectId: camilaGroup.subject_id,
        groupId: opts.group ? camilaGroup.id : null,
        startsAt,
        endsAt: new Date(startsAt.getTime() + minutes * 60_000),
        modality: "in_person",
        source: opts.group ? "recurring" : "booking",
        status,
        attendees: {
          create: [
            {
              organizationId: CUMBRE,
              studentId: student.id,
              attendance: opts.attendance ?? "present",
            },
          ],
        },
      },
    });

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    await lesson(at(6, 16), 90, "completed", { group: true, attendance: "absent_no_notice" });
    await lesson(at(7, 16), 60, "completed", { attendance: "absent_no_notice" });
    await lesson(at(8, 16), 60, "cancelled_late");
    await lesson(at(9, 16), 60, "cancelled_by_teacher");
    await lesson(at(10, 16), 60, "completed", { attendance: "absent_notice" });
  });

  afterAll(async () => {
    await app.$disconnect();
    await admin.$disconnect();
  });

  describe("noviembre del seed", () => {
    it("el cálculo coincide con los montos de payroll_runs y sus líneas", async () => {
      expect(novemberRuns.length).toBeGreaterThan(0);
      for (const run of novemberRuns) {
        const result = await inCumbre((tx) =>
          computeTeacherPayroll(tx, {
            organizationId: CUMBRE,
            teacherId: run.teacher_id,
            period: "2026-11",
            runId: run.id,
            withholdingBp: run.withholding_rate_bp,
          }),
        );
        expect(result, run.teacher_id).toMatchObject({
          gross: run.gross,
          withholding: run.withholding,
          net: run.net,
        });
        const seedLines = seed.payroll_lines.filter((l) => l.run_id === run.id);
        expect(
          result.lines.map((l) => [l.lessonId, l.amount, l.rule]).sort(),
          run.teacher_id,
        ).toEqual(seedLines.map((l) => [l.lesson_id, l.amount, l.rule]).sort());
      }
    });

    it("preparar noviembre no toca las liquidaciones pagadas", async () => {
      const result = await preparePayroll(await as(adminId), "2026-11", { client: app, now: NOW });
      expect(result.prepared).toBe(0);
      expect(result.locked).toBe(novemberRuns.length);
      const runs = await admin.payrollRun.findMany({ where: { periodId: november.id } });
      for (const run of runs) {
        const original = novemberRuns.find((r) => r.id === run.id)!;
        expect(run.status).toBe("paid");
        expect(run.gross).toBe(original.gross);
      }
    });
  });

  describe("un mes nuevo", () => {
    it("crea el período y el borrador con las clases que se pagan", async () => {
      const result = await preparePayroll(await as(adminId), PERIOD, { client: app, now: NOW });
      expect(result).toEqual({ period: PERIOD, prepared: 1, locked: 0 });

      const run = await runOf();
      expect(run.status).toBe("draft");
      expect(run.preparedById).toBe(adminId);
      expect(run.withholdingRateBp).toBe(1700);
      // Grupal 90 min (22.500) + ausencia sin aviso 60 min (15.000) + cancelación tardía (15.000).
      expect(run.lines.map((l) => [l.rule, l.amount]).sort()).toEqual(
        [
          ["lesson_completed", 22500],
          ["late_cancellation", 15000],
          ["student_no_show", 15000],
        ].sort(),
      );
      expect(run).toMatchObject({ gross: 52500, withholding: 8925, net: 43575 });

      const events = await admin.outboxEvent.findMany({
        where: { type: "payroll.prepared", payload: { path: ["run_id"], equals: run.id } },
      });
      expect(events.length).toBeGreaterThanOrEqual(1);
    });

    it("recalcular no duplica líneas y recoge clases y ajustes nuevos", async () => {
      await lesson(at(13, 16), 60, "completed", { group: true });
      const run = await runOf();
      await admin.payrollAdjustment.create({
        data: {
          organizationId: CUMBRE,
          runId: run.id,
          amount: -2500,
          reason: "Descuento de prueba",
          createdById: adminId,
        },
      });

      await preparePayroll(await as(ownerId), PERIOD, { client: app, now: NOW });
      const again = await runOf();
      expect(again.id).toBe(run.id);
      expect(again.lines).toHaveLength(4);
      // 52.500 + 15.000 de la clase nueva − 2.500 del ajuste.
      expect(again).toMatchObject({ gross: 65000, withholding: 11050, net: 53950 });
      expect(again.preparedById).toBe(ownerId);
    });

    it("no recalcula una liquidación ya enviada a revisión", async () => {
      const run = await runOf();
      await admin.payrollRun.update({ where: { id: run.id }, data: { status: "in_review" } });
      await lesson(at(14, 16), 60, "completed", { group: true });

      const result = await preparePayroll(await as(adminId), PERIOD, { client: app, now: NOW });
      expect(result).toEqual({ period: PERIOD, prepared: 0, locked: 1 });
      const after = await runOf();
      expect(after.lines).toHaveLength(4);
      expect(after.gross).toBe(65000);

      await admin.payrollRun.update({ where: { id: run.id }, data: { status: "draft" } });
    });

    it("la tarea del día 1 cierra el mes anterior y es idempotente", async () => {
      const firstOfApril = new Date("2028-04-01T09:00:00Z");
      expect(previousPeriod("2028-04")).toBe(PERIOD);

      await runPayrollCloseJob(app, firstOfApril);
      const results = await runPayrollCloseJob(app, firstOfApril);
      const cumbre = results.find((r) => r.organizationId === CUMBRE)!;
      expect(cumbre).toMatchObject({ period: PERIOD, prepared: 1, locked: 0 });

      const period = await admin.payrollPeriod.findUniqueOrThrow({
        where: { organizationId_period: { organizationId: CUMBRE, period: PERIOD } },
        include: { runs: true },
      });
      expect(period.status).toBe("closed");
      expect(period.runs).toHaveLength(1);
      // La tarea no tiene usuario: el borrador queda sin "preparado por".
      expect(period.runs[0]!.preparedById).toBeNull();
      expect(period.runs[0]!.gross).toBe(80000); // ahora sí entra la clase del 14
    });
  });

  describe("permisos y validaciones", () => {
    it("un profe (sin otro rol) no prepara liquidaciones", async () => {
      await expect(
        preparePayroll(await as(diego.user_id), PERIOD, { client: app, now: NOW }),
      ).rejects.toMatchObject({ code: "forbidden" });
    });

    it("rechaza un mes inválido o que no ha empezado", async () => {
      const member = await as(adminId);
      await expect(preparePayroll(member, "2028-13", { client: app, now: NOW })).rejects.toThrow(
        PayrollError,
      );
      await expect(
        preparePayroll(member, "2028-04", { client: app, now: NOW }),
      ).rejects.toMatchObject({ code: "future_period" });
    });

    it("sin tasa de retención para el año no prepara nada", async () => {
      await expect(
        preparePayroll(await as(adminId), "2031-01", {
          client: app,
          now: new Date("2031-01-15T12:00:00Z"),
        }),
      ).rejects.toMatchObject({ code: "missing_rate" });
      const period = await admin.payrollPeriod.findFirst({ where: { period: "2031-01" } });
      expect(period).toBeNull();
    });
  });
});
