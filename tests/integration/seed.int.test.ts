import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadDemoSeed } from "../../prisma/seed/load-demo";
import type { PrismaClient } from "@/generated/prisma/client";

import { connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();

describe("seed de demo", () => {
  let admin: PrismaClient;
  let app: PrismaClient;

  beforeAll(async () => {
    ({ admin, app } = await connectAndSeed());
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("correrlo de nuevo no cambia nada", async () => {
    const before = await admin.lesson.count();
    const result = await loadDemoSeed(admin, seed);

    expect(result.loaded).toEqual([]);
    expect(result.skipped).toEqual(seed.organizations.map((o) => o.slug));
    expect(await admin.lesson.count()).toBe(before);
  });

  it("respeta los UUID del JSON", async () => {
    const first = seed.lessons[0]!;
    const lesson = await admin.lesson.findUnique({ where: { id: first.id } });
    expect(lesson?.startsAt.toISOString()).toBe(new Date(first.starts_at).toISOString());
  });

  it("carga las asistencias y los asientos completos", async () => {
    // Solo las clases del seed: otros tests crean clases nuevas.
    const seedLessons = seed.lessons.map((l) => l.id);
    expect(await admin.lessonAttendee.count({ where: { lessonId: { in: seedLessons } } })).toBe(
      seed.attendance.length,
    );
    // Solo los asientos del seed: otros tests registran cargos y pagos.
    const lines = seed.journal_entries.reduce((n, e) => n + e.lines.length, 0);
    const seedEntries = seed.journal_entries.map((e) => e.id);
    expect(await admin.journalLine.count({ where: { entryId: { in: seedEntries } } })).toBe(lines);
  });

  it("el ledger completo suma cero", async () => {
    const [row] = await admin.$queryRaw<{ balance: bigint }[]>`
      SELECT coalesce(sum(debit - credit), 0)::bigint AS balance FROM journal_lines`;
    expect(row?.balance).toBe(0n);
  });

  it("guarda las notas en décimas (4,8 → 48)", async () => {
    const graded = seed.submissions.find((s) => s.score !== null)!;
    const row = await admin.submission.findUnique({
      where: {
        assignmentId_studentId: {
          assignmentId: graded.assignment_id,
          studentId: graded.student_id,
        },
      },
    });
    expect(row?.scoreTenths).toBe(Math.round(graded.score! * 10));
  });
});
