import type { Prisma } from "@/generated/prisma/client";
import type { Tx } from "@/lib/db";
import { isUniqueViolation } from "@/lib/pg-error";

import { receivable } from "../domain/accounts";
import { balanceOf } from "../domain/balance";
import { assertBalanced, type JournalLineInput, reversalLines } from "../domain/journal";
import { BillingError } from "./common";

export type PostEntryInput = {
  organizationId: string;
  occurredAt: Date;
  description: string;
  studentId?: string | null;
  /** Qué originó el asiento, ej. { type: "monthly_charge", enrollment_id, period }. */
  reference: Prisma.InputJsonObject;
  lines: readonly JournalLineInput[];
  /** Solo para reversos: el asiento que anula. */
  reversesId?: string;
};

/**
 * Guarda un asiento con sus líneas dentro de la transacción del caso de uso.
 * Valida antes que sume cero (la base de datos lo vuelve a exigir al COMMIT).
 * No revisa permisos: eso lo hace el caso de uso que lo llama.
 */
export async function postJournalEntry(tx: Tx, input: PostEntryInput): Promise<string> {
  assertBalanced(input.lines);
  const entry = await tx.journalEntry.create({
    data: {
      organizationId: input.organizationId,
      occurredAt: input.occurredAt,
      description: input.description,
      studentId: input.studentId ?? null,
      reference: input.reference,
      reversesId: input.reversesId ?? null,
    },
    select: { id: true },
  });
  await tx.journalLine.createMany({
    data: input.lines.map((l, i) => ({
      organizationId: input.organizationId,
      entryId: entry.id,
      lineNo: i + 1,
      account: l.account,
      debit: l.debit,
      credit: l.credit,
    })),
  });
  return entry.id;
}

export type ReverseEntryInput = {
  organizationId: string;
  entryId: string;
  occurredAt: Date;
  description: string;
  reference?: Prisma.InputJsonObject;
};

/**
 * Anula un asiento con otro que lo da vuelta (el original no se toca).
 * Un asiento se anula una sola vez: reverses_id es UNIQUE, así que si dos
 * anulaciones llegan a la vez, la segunda choca con la restricción.
 */
export async function reverseJournalEntry(tx: Tx, input: ReverseEntryInput): Promise<string> {
  const original = await tx.journalEntry.findUnique({
    where: { id: input.entryId },
    include: { lines: { orderBy: { lineNo: "asc" } }, reversedBy: { select: { id: true } } },
  });
  if (!original) throw new BillingError("not_found");
  if (original.reversedBy) throw new BillingError("already_reversed");

  try {
    return await postJournalEntry(tx, {
      organizationId: input.organizationId,
      occurredAt: input.occurredAt,
      description: input.description,
      studentId: original.studentId,
      reference: input.reference ?? { type: "reversal", entry_id: original.id },
      lines: reversalLines(original.lines),
      reversesId: original.id,
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new BillingError("already_reversed");
    throw error;
  }
}

/** Saldo del alumno: positivo = debe; negativo = tiene saldo a favor. */
export async function studentBalance(tx: Tx, studentId: string): Promise<number> {
  const account = receivable(studentId);
  const lines = await tx.journalLine.findMany({
    where: { account },
    select: { account: true, debit: true, credit: true },
  });
  return balanceOf(lines, account);
}
