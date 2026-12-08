import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import { BillingError } from "@/modules/billing/application/common";
import {
  postJournalEntry,
  reverseJournalEntry,
  studentBalance,
} from "@/modules/billing/application/ledger";
import { ACCOUNTS, receivable } from "@/modules/billing/domain/accounts";
import { InvalidEntryError } from "@/modules/billing/domain/journal";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
/** Un alumno de Cumbre distinto a los que usan otros archivos de tests. */
const student = seed.students.filter((s) => s.organization_id === CUMBRE)[20]!;
const account = receivable(student.id);
const when = new Date("2027-05-01T10:00:00Z");

const charge = (amount: number) => [
  { account, debit: amount, credit: 0 },
  { account: ACCOUNTS.tuition, debit: 0, credit: amount },
];

describe("Libro de movimientos", () => {
  let app: PrismaClient;
  const inCumbre = <T>(fn: (tx: Tx) => Promise<T>) => withOrg(CUMBRE, fn, { client: app });
  const post = (lines: ReturnType<typeof charge>, description = "Prueba ledger") =>
    inCumbre((tx) =>
      postJournalEntry(tx, {
        organizationId: CUMBRE,
        occurredAt: when,
        description,
        studentId: student.id,
        reference: { type: "test" },
        lines,
      }),
    );
  const reverse = (entryId: string) =>
    inCumbre((tx) =>
      reverseJournalEntry(tx, {
        organizationId: CUMBRE,
        entryId,
        occurredAt: when,
        description: "Anulación de prueba",
      }),
    );
  /** Suma directa en SQL: no depende de balanceOf. */
  const rawBalance = () =>
    inCumbre(async (tx) => {
      const rows = await tx.journalLine.findMany({ where: { account } });
      return rows.reduce((s, l) => s + l.debit - l.credit, 0);
    });

  beforeAll(async () => {
    ({ app } = await connectAndSeed());
  });
  afterAll(async () => {
    await app.$disconnect();
  });

  it("guarda el asiento con sus líneas en orden", async () => {
    const id = await post(charge(12000));
    const lines = await inCumbre((tx) =>
      tx.journalLine.findMany({ where: { entryId: id }, orderBy: { lineNo: "asc" } }),
    );
    expect(lines.map((l) => [l.lineNo, l.account, l.debit, l.credit])).toEqual([
      [1, account, 12000, 0],
      [2, ACCOUNTS.tuition, 0, 12000],
    ]);
  });

  it("rechaza un asiento descuadrado antes de tocar la base de datos", async () => {
    const before = await inCumbre((tx) => tx.journalEntry.count());
    await expect(
      post([
        { account, debit: 1000, credit: 0 },
        { account: ACCOUNTS.tuition, debit: 0, credit: 999 },
      ]),
    ).rejects.toBeInstanceOf(InvalidEntryError);
    expect(await inCumbre((tx) => tx.journalEntry.count())).toBe(before);
  });

  it("un reverso deja el saldo como estaba y apunta al original", async () => {
    const before = await rawBalance();
    const id = await post(charge(30000));
    expect(await rawBalance()).toBe(before + 30000);

    const reversalId = await reverse(id);
    expect(await rawBalance()).toBe(before);

    const reversal = await inCumbre((tx) =>
      tx.journalEntry.findUniqueOrThrow({ where: { id: reversalId }, include: { lines: true } }),
    );
    expect(reversal.reversesId).toBe(id);
    expect(reversal.studentId).toBe(student.id);
    expect(reversal.lines.find((l) => l.account === account)).toMatchObject({
      debit: 0,
      credit: 30000,
    });
  });

  it("un asiento se anula una sola vez", async () => {
    const id = await post(charge(5000));
    await reverse(id);
    await expect(reverse(id)).rejects.toMatchObject({ code: "already_reversed" });
  });

  it("dos anulaciones a la vez: solo una pasa", async () => {
    const id = await post(charge(7000));
    const results = await Promise.allSettled([reverse(id), reverse(id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected");
    expect((failed as PromiseRejectedResult).reason).toBeInstanceOf(BillingError);
  });

  it("anular un asiento que no existe da not_found", async () => {
    await expect(reverse(randomUUID())).rejects.toMatchObject({ code: "not_found" });
  });

  it("studentBalance suma las líneas del alumno (usa balanceOf)", async () => {
    expect(await inCumbre((tx) => studentBalance(tx, student.id))).toBe(await rawBalance());
  });
});
