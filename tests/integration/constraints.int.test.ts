import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";

import { CUMBRE, connectAndSeed, expectPgError, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const [teacherA, teacherB] = seed.teachers.filter((t) => t.organization_id === CUMBRE);
const subject = seed.subjects.find((s) => s.organization_id === CUMBRE);
const student = seed.students.find((s) => s.organization_id === CUMBRE);
const owner = seed.memberships.find((m) => m.organization_id === CUMBRE && m.role === "owner");

if (!teacherA || !teacherB || !subject || !student || !owner) {
  throw new Error("El seed de demo no tiene los datos que estos tests necesitan");
}

/** Crea una clase el 2027-01-11 (fuera de las fechas del seed) en hora UTC. */
function createLesson(
  tx: Tx,
  {
    from,
    to,
    teacherId = teacherA!.id,
    status = "scheduled" as const,
  }: {
    from: string;
    to: string;
    teacherId?: string;
    status?: "scheduled" | "cancelled_by_teacher";
  },
) {
  return tx.lesson.create({
    data: {
      organizationId: CUMBRE,
      teacherId,
      subjectId: subject!.id,
      startsAt: new Date(`2027-01-11T${from}:00Z`),
      endsAt: new Date(`2027-01-11T${to}:00Z`),
      modality: "online",
      source: "booking",
      status,
    },
  });
}

describe("restricciones en la base de datos", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  const inCumbre = <T>(fn: (tx: Tx) => Promise<T>) => withOrg(CUMBRE, fn, { client: app });

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    // Cada test usa horarios propios del 2027-01-11: se limpian antes de empezar
    // (solo ese día: otros archivos de test usan otras fechas de 2027).
    await admin.lesson.deleteMany({
      where: { startsAt: { gte: new Date("2027-01-11"), lt: new Date("2027-01-12") } },
    });
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  describe("EXCLUDE: un profe no puede tener dos clases que se solapan", () => {
    it("la segunda clase solapada falla", async () => {
      await inCumbre((tx) => createLesson(tx, { from: "13:00", to: "14:00" }));

      const code = await expectPgError(() =>
        inCumbre((tx) => createLesson(tx, { from: "13:30", to: "14:30" })),
      );
      expect(code).toBe("23P01"); // exclusion_violation
    });

    it("una clase que empieza justo cuando termina la otra sí se puede", async () => {
      await expect(
        inCumbre((tx) => createLesson(tx, { from: "14:00", to: "15:00" })),
      ).resolves.toBeDefined();
    });

    it("otro profe en el mismo horario sí se puede", async () => {
      await expect(
        inCumbre((tx) => createLesson(tx, { from: "13:00", to: "14:00", teacherId: teacherB.id })),
      ).resolves.toBeDefined();
    });

    it("una clase cancelada no bloquea el horario", async () => {
      await inCumbre((tx) =>
        createLesson(tx, { from: "16:00", to: "17:00", status: "cancelled_by_teacher" }),
      );
      await expect(
        inCumbre((tx) => createLesson(tx, { from: "16:00", to: "17:00" })),
      ).resolves.toBeDefined();
    });
  });

  describe("ledger: cada asiento debe sumar cero", () => {
    const postEntry = (lines: { account: string; debit: number; credit: number }[]) =>
      inCumbre(async (tx) => {
        const entry = await tx.journalEntry.create({
          data: { organizationId: CUMBRE, occurredAt: new Date(), description: "Prueba" },
        });
        await tx.journalLine.createMany({
          data: lines.map((line, i) => ({
            organizationId: CUMBRE,
            entryId: entry.id,
            lineNo: i + 1,
            ...line,
          })),
        });
        return entry;
      });

    it("un asiento que no suma cero falla al hacer COMMIT", async () => {
      const code = await expectPgError(() =>
        postEntry([
          { account: `receivable:${student.id}`, debit: 10000, credit: 0 },
          { account: "revenue:tuition", debit: 0, credit: 9000 },
        ]),
      );
      expect(code).toBe("23514"); // check_violation (trigger)
    });

    it("un asiento con una sola línea falla", async () => {
      const code = await expectPgError(() =>
        postEntry([{ account: "cash:bank", debit: 5000, credit: 0 }]),
      );
      expect(code).toBe("23514");
    });

    it("una línea con debe y haber a la vez falla", async () => {
      const code = await expectPgError(() =>
        postEntry([
          { account: "cash:bank", debit: 5000, credit: 5000 },
          { account: "revenue:tuition", debit: 0, credit: 0 },
        ]),
      );
      expect(code).toBe("23514"); // CHECK journal_lines_one_side
    });

    it("un asiento que cuadra se guarda", async () => {
      const entry = await postEntry([
        { account: `receivable:${student.id}`, debit: 10000, credit: 0 },
        { account: "revenue:tuition", debit: 0, credit: 10000 },
      ]);
      const lines = await inCumbre((tx) =>
        tx.journalLine.findMany({ where: { entryId: entry.id } }),
      );
      expect(lines).toHaveLength(2);
    });
  });

  describe("ledger inmutable: no se edita ni se borra", () => {
    const someEntryId = seed.journal_entries[0]!.id;

    it("UPDATE desde la app falla por permisos", async () => {
      const code = await expectPgError(() =>
        inCumbre((tx) =>
          tx.journalLine.updateMany({ where: { entryId: someEntryId }, data: { debit: 1 } }),
        ),
      );
      expect(code).toBe("42501"); // insufficient_privilege
    });

    it("DELETE desde la app falla por permisos", async () => {
      const code = await expectPgError(() =>
        inCumbre((tx) => tx.journalEntry.deleteMany({ where: { id: someEntryId } })),
      );
      expect(code).toBe("42501");
    });

    it("ni siquiera el dueño de las tablas puede editarlo (trigger)", async () => {
      const code = await expectPgError(() =>
        admin.journalEntry.update({
          where: { id: someEntryId },
          data: { description: "cambiado" },
        }),
      );
      expect(code).toBe("42501");
    });
  });

  describe("liquidación aprobada: inmutable", () => {
    it("solo puede pasar de aprobada a pagada; después no cambia", async () => {
      const run = await inCumbre(async (tx) => {
        const period = await tx.payrollPeriod.create({
          data: { organizationId: CUMBRE, period: "2027-01" },
        });
        const created = await tx.payrollRun.create({
          data: {
            organizationId: CUMBRE,
            periodId: period.id,
            teacherId: teacherA.id,
            withholdingRateBp: 1525,
            gross: 100000,
            withholding: 15250,
            net: 84750,
          },
        });
        // Desde borrador se puede editar y aprobar.
        return tx.payrollRun.update({
          where: { id: created.id },
          data: { status: "approved", approvedById: owner.user_id, approvedAt: new Date() },
        });
      });

      // Aprobada: cambiar un monto falla.
      expect(
        await expectPgError(() =>
          inCumbre((tx) => tx.payrollRun.update({ where: { id: run.id }, data: { gross: 1 } })),
        ),
      ).toBe("42501");

      // Aprobada → pagada sí se puede.
      const paid = await inCumbre((tx) =>
        tx.payrollRun.update({
          where: { id: run.id },
          data: { status: "paid", paidAt: new Date() },
        }),
      );
      expect(paid.status).toBe("paid");

      // Pagada: ya no cambia, ni se le agregan ajustes.
      expect(
        await expectPgError(() =>
          inCumbre((tx) =>
            tx.payrollAdjustment.create({
              data: {
                organizationId: CUMBRE,
                runId: run.id,
                amount: 5000,
                reason: "tarde",
                createdById: owner.user_id,
              },
            }),
          ),
        ),
      ).toBe("42501");
    });
  });
});
