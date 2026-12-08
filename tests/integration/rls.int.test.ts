import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg } from "@/lib/db";

import { CUMBRE, IGNACIO, connectAndSeed, expectPgError, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const cumbreStudents = seed.students.filter((s) => s.organization_id === CUMBRE);
const ignacioStudents = seed.students.filter((s) => s.organization_id === IGNACIO);

describe("RLS: un espacio no ve los datos de otro", () => {
  let app: PrismaClient;
  let admin: PrismaClient;

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("sin WHERE, cada espacio solo ve a sus alumnos", async () => {
    const fromCumbre = await withOrg(CUMBRE, (tx) => tx.student.findMany(), { client: app });
    const fromIgnacio = await withOrg(IGNACIO, (tx) => tx.student.findMany(), { client: app });

    // Se compara con lo que ve el dueño de las tablas (otros tests agregan alumnos).
    const inCumbre = await admin.student.count({ where: { organizationId: CUMBRE } });
    const inIgnacio = await admin.student.count({ where: { organizationId: IGNACIO } });
    expect(fromCumbre).toHaveLength(inCumbre);
    expect(fromIgnacio).toHaveLength(inIgnacio);
    expect(inCumbre).toBeGreaterThanOrEqual(cumbreStudents.length);
    expect(inIgnacio).toBeGreaterThanOrEqual(ignacioStudents.length);
    expect(fromCumbre.every((s) => s.organizationId === CUMBRE)).toBe(true);
  });

  it("no encuentra una fila de otro espacio ni buscándola por id", async () => {
    const otherStudentId = cumbreStudents[0]?.id ?? "";
    const found = await withOrg(
      IGNACIO,
      (tx) => tx.student.findUnique({ where: { id: otherStudentId } }),
      { client: app },
    );
    expect(found).toBeNull();
  });

  it("no puede modificar ni borrar filas de otro espacio", async () => {
    const otherSubjectId = seed.subjects.find((s) => s.organization_id === CUMBRE)?.id ?? "";

    const updated = await withOrg(
      IGNACIO,
      (tx) => tx.subject.updateMany({ where: { id: otherSubjectId }, data: { name: "hackeado" } }),
      { client: app },
    );
    const deleted = await withOrg(
      IGNACIO,
      (tx) => tx.subject.deleteMany({ where: { id: otherSubjectId } }),
      { client: app },
    );

    expect(updated.count).toBe(0);
    expect(deleted.count).toBe(0);
  });

  it("rechaza insertar una fila con el organization_id de otro espacio", async () => {
    const code = await expectPgError(() =>
      withOrg(
        IGNACIO,
        (tx) => tx.subject.create({ data: { organizationId: CUMBRE, name: "Intruso" } }),
        { client: app },
      ),
    );
    expect(code).toBe("42501"); // new row violates row-level security policy
  });

  it("si nadie fijó el espacio (sin withOrg), no ve nada", async () => {
    expect(await app.student.count()).toBe(0);
    expect(await app.organization.count()).toBe(0);
  });

  it("el dueño de las tablas sí ve todo (por eso la app NO usa ese usuario)", async () => {
    const total = await admin.student.count();
    const byOrg = await admin.student.groupBy({ by: ["organizationId"] });
    expect(total).toBeGreaterThanOrEqual(seed.students.length);
    expect(byOrg.map((g) => g.organizationId).sort()).toEqual([CUMBRE, IGNACIO].sort());
  });
});
