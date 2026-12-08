import type { Tx } from "@/lib/db";
import { localDateKey } from "@/lib/format";
import { emitEvent } from "@/lib/outbox";
import { can } from "@/modules/identity/domain/permissions";

import { ACCOUNTS } from "../domain/accounts";
import { packageExpiresOn, saleLines, singleClassPrice } from "../domain/products";
import { BillingError, type BillingMember, type BillingOptions, runAs } from "./common";
import { postJournalEntry } from "./ledger";

const dateColumn = (iso: string) => new Date(`${iso}T00:00:00Z`);

export type SellableProducts = {
  packages: {
    id: string;
    name: string;
    price: number;
    creditsMinutes: number;
    validityDays: number;
  }[];
  /** Precio de la clase suelta por duración, o null si el espacio no la vende. */
  single: { planId: string; name: string; prices: Record<number, number> } | null;
};

/** Paquetes y clase suelta que vende el espacio. */
export async function sellableProducts(
  member: BillingMember,
  durations: readonly number[],
  { client }: BillingOptions = {},
): Promise<SellableProducts> {
  return runAs(
    member,
    async (tx) => {
      const plans = await tx.plan.findMany({
        where: { kind: { in: ["package", "single"] } },
        orderBy: [{ price: "asc" }, { name: "asc" }],
      });
      const single = plans.find((p) => p.kind === "single");
      return {
        packages: plans
          .filter((p) => p.kind === "package" && p.creditsMinutes && p.validityDays)
          .map((p) => ({
            id: p.id,
            name: p.name,
            price: p.price,
            creditsMinutes: p.creditsMinutes!,
            validityDays: p.validityDays!,
          })),
        single: single
          ? {
              planId: single.id,
              name: single.name,
              prices: Object.fromEntries(
                durations.map((d) => [d, singleClassPrice(single.price, d)]),
              ),
            }
          : null,
      };
    },
    client,
  );
}

export type SellPackageInput = { studentId: string; planId: string };

/**
 * Vende un paquete: crea el paquete (créditos en minutos que vencen), el
 * asiento y el cargo, que vence el mismo día (se paga antes de usarlo).
 * Lo registra la academia, o lo compra la familia (y paga en línea).
 */
export async function sellPackage(
  member: BillingMember,
  input: SellPackageInput,
  { client, now = new Date() }: BillingOptions = {},
): Promise<{ packageId: string; chargeId: string }> {
  const allowed =
    can(member.actor, "billing.record") ||
    can(member.actor, "billing.pay", { studentId: input.studentId });
  if (!allowed) throw new BillingError("forbidden");

  return runAs(
    member,
    async (tx) => {
      const plan = await tx.plan.findUnique({ where: { id: input.planId } });
      const student = await tx.student.findUnique({ where: { id: input.studentId } });
      if (!plan || plan.kind !== "package" || !plan.creditsMinutes || !plan.validityDays) {
        throw new BillingError("not_found");
      }
      if (!student) throw new BillingError("not_found");

      const today = localDateKey(now);
      const pkg = await tx.package.create({
        data: {
          organizationId: member.organizationId,
          studentId: student.id,
          planId: plan.id,
          purchasedOn: dateColumn(today),
          creditsMinutesTotal: plan.creditsMinutes,
          expiresOn: dateColumn(packageExpiresOn(today, plan.validityDays)),
        },
      });
      const description = plan.name;
      const journalEntryId = await postJournalEntry(tx, {
        organizationId: member.organizationId,
        occurredAt: now,
        description,
        studentId: student.id,
        reference: { type: "package", package_id: pkg.id },
        lines: saleLines(student.id, plan.price, ACCOUNTS.packages),
      });
      const charge = await tx.charge.create({
        data: {
          organizationId: member.organizationId,
          studentId: student.id,
          kind: "package",
          description,
          amount: plan.price,
          dueOn: dateColumn(today),
          packageId: pkg.id,
          journalEntryId,
        },
      });
      await emitEvent(tx, member.organizationId, "package.sold", {
        package_id: pkg.id,
        charge_id: charge.id,
        student_id: student.id,
        amount: plan.price,
        sold_by: member.actor.userId,
      });
      return { packageId: pkg.id, chargeId: charge.id };
    },
    client,
  );
}

export type SingleClassChargeInput = {
  organizationId: string;
  studentId: string;
  lessonId: string;
  startsAt: Date;
  durationMinutes: number;
  now: Date;
};

/**
 * Cargo de una clase suelta, dentro de la transacción que crea la clase
 * (la llama confirmBooking). Vence el día de la clase.
 */
export async function recordSingleClassCharge(
  tx: Tx,
  input: SingleClassChargeInput,
): Promise<{ chargeId: string; amount: number }> {
  const plan = await tx.plan.findFirst({
    where: { kind: "single" },
    orderBy: [{ price: "asc" }, { name: "asc" }],
  });
  if (!plan) throw new BillingError("no_single_plan");

  const amount = singleClassPrice(plan.price, input.durationMinutes);
  const description = `Clase suelta ${input.durationMinutes} min`;
  const journalEntryId = await postJournalEntry(tx, {
    organizationId: input.organizationId,
    occurredAt: input.now,
    description,
    studentId: input.studentId,
    reference: { type: "single_class", lesson_id: input.lessonId },
    lines: saleLines(input.studentId, amount, ACCOUNTS.tuition),
  });
  const charge = await tx.charge.create({
    data: {
      organizationId: input.organizationId,
      studentId: input.studentId,
      kind: "single",
      description,
      amount,
      dueOn: dateColumn(localDateKey(input.startsAt)),
      journalEntryId,
    },
  });
  await emitEvent(tx, input.organizationId, "charge.created", {
    charge_id: charge.id,
    student_id: input.studentId,
    kind: "single",
    lesson_id: input.lessonId,
    amount,
  });
  return { chargeId: charge.id, amount };
}

/** Alumnos del espacio, para los formularios de cobros de la academia. */
export async function billingStudents(
  member: BillingMember,
  { client }: BillingOptions = {},
): Promise<{ id: string; name: string }[]> {
  if (!can(member.actor, "billing.record")) throw new BillingError("forbidden");
  const students = await runAs(
    member,
    (tx) => tx.student.findMany({ select: { id: true, user: { select: { name: true } } } }),
    client,
  );
  return students
    .map((s) => ({ id: s.id, name: s.user.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}
