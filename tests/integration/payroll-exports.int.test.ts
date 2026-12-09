import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { loadMember } from "@/modules/identity/application/membership";
import { PayrollError } from "@/modules/payroll/application/common";
import { payrollPdf, periodCsv } from "@/modules/payroll/application/exports";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbreSeed = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);
const memberships = inCumbreSeed(seed.memberships);
const adminId = memberships.find(
  (m) => m.role === "admin" && memberships.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;
const teachers = inCumbreSeed(seed.teachers);
const diego = teachers.find((t) => t.id.startsWith("1558db6b"))!;
const valentina = teachers.find((t) => t.id.startsWith("5082ec35"))!;
const november = seed.payroll_periods.find((p) => p.period === "2026-11")!;
const novemberRuns = seed.payroll_runs.filter((r) => r.period_id === november.id);
const runOf = (teacherId: string) => novemberRuns.find((r) => r.teacher_id === teacherId)!;
const NOW = new Date("2026-12-08T15:00:00Z");

describe("Exportar liquidaciones", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  const as = async (userId: string) => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
  });

  afterAll(async () => {
    await app.$disconnect();
    await admin.$disconnect();
  });

  it("el CSV del mes trae BOM, encabezado y una fila por profe con los montos", async () => {
    const csv = await periodCsv(await as(adminId), "2026-11", { client: app });
    expect(csv.startsWith("﻿Profe;RUT;Mes;Estado;")).toBe(true);
    const rows = csv.trim().split("\r\n");
    expect(rows).toHaveLength(novemberRuns.length + 1);
    const diegoRow = rows.find((r) => r.startsWith(`${diego.display_name};`))!;
    expect(diegoRow).toMatch(/;2026-11;Pagada;7;168000;15,25;25620;142380$/);
  });

  it("el profe no descarga el CSV del mes", async () => {
    await expect(periodCsv(await as(diego.user_id), "2026-11", { client: app })).rejects.toThrow(
      PayrollError,
    );
  });

  it("el PDF es un PDF válido con nombre de archivo legible", async () => {
    const result = await payrollPdf(await as(diego.user_id), runOf(diego.id).id, {
      client: app,
      now: NOW,
      organizationName: "Academia Cumbre",
    });
    expect(result).not.toBeNull();
    expect(result!.filename).toBe("liquidacion-2026-11-diego-fuentes.pdf");
    expect(result!.pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(result!.pdf.length).toBeGreaterThan(1000);
  }, 30_000);

  it("el profe no obtiene el PDF de otro", async () => {
    const result = await payrollPdf(await as(diego.user_id), runOf(valentina.id).id, {
      client: app,
      organizationName: "Academia Cumbre",
    });
    expect(result).toBeNull();
  });
});
