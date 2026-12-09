import { auditLog } from "@/lib/audit";
import { withOrg } from "@/lib/db";
import { parsePeriod, type Period } from "@/modules/billing/domain/monthly-charge";
import { can } from "@/modules/identity/domain/permissions";

import { PayrollError, type PayrollMember, type PayrollOptions, runAs } from "./common";
import { currentPayrollPeriod, ensurePeriod, prepareTeacherRun, withholdingBpFor } from "./prepare";

const MAX_ADJUSTMENT = 10_000_000;

export type AdjustmentInput = {
  teacherId: string;
  period: Period;
  /** CLP enteros; positivo suma, negativo descuenta. */
  amount: number;
  reason: string;
};

/**
 * Admin o dueña: agrega un ajuste con motivo a la liquidación de un profe en
 * un mes y la recalcula. Solo en borradores (si no existe, la crea). Para
 * corregir una liquidación aprobada, el ajuste va en el mes siguiente.
 * Devuelve el id del ajuste.
 */
export async function addAdjustment(
  member: PayrollMember,
  input: AdjustmentInput,
  { client, now = new Date() }: PayrollOptions = {},
): Promise<string> {
  if (!can(member.actor, "payroll.prepare")) throw new PayrollError("forbidden");
  try {
    parsePeriod(input.period);
  } catch {
    throw new PayrollError("invalid_period");
  }
  if (input.period > currentPayrollPeriod(now)) throw new PayrollError("future_period");
  if (
    !Number.isInteger(input.amount) ||
    input.amount === 0 ||
    Math.abs(input.amount) > MAX_ADJUSTMENT
  ) {
    throw new PayrollError("invalid_adjustment");
  }
  const reason = input.reason.trim();
  if (reason.length < 5) throw new PayrollError("reason_required");

  const { organizationId } = member;
  return runAs(
    member,
    async (tx) => {
      const teacher = await tx.teacher.findUnique({
        where: { id: input.teacherId },
        select: { id: true },
      });
      if (!teacher) throw new PayrollError("not_found");
      const withholdingBp = await withholdingBpFor(tx, input.period);
      const periodId = await ensurePeriod(tx, organizationId, input.period);

      // Crea (o bloquea) el borrador sin recalcular todavía.
      await tx.$executeRaw`
        INSERT INTO payroll_runs (organization_id, period_id, teacher_id, withholding_rate_bp)
        VALUES (${organizationId}::uuid, ${periodId}::uuid, ${input.teacherId}::uuid, ${withholdingBp})
        ON CONFLICT (period_id, teacher_id) DO NOTHING`;
      const [run] = await tx.$queryRaw<{ id: string; status: string }[]>`
        SELECT id, status::text AS status FROM payroll_runs
        WHERE period_id = ${periodId}::uuid AND teacher_id = ${input.teacherId}::uuid
        FOR UPDATE`;
      if (!run) throw new PayrollError("not_found");
      if (run.status !== "draft") throw new PayrollError("run_locked");

      const adjustment = await tx.payrollAdjustment.create({
        data: {
          organizationId,
          runId: run.id,
          amount: input.amount,
          reason,
          createdById: member.actor.userId,
        },
        select: { id: true },
      });
      await auditLog(tx, {
        organizationId,
        actorId: member.actor.userId,
        action: "payroll.adjust",
        entity: "payroll_adjustment",
        entityId: adjustment.id,
        after: { run_id: run.id, amount: input.amount },
        reason,
      });
      // Si el ajuste deja el bruto bajo 0, esto lanza y se deshace todo.
      await prepareTeacherRun(tx, {
        organizationId,
        periodId,
        period: input.period,
        teacherId: input.teacherId,
        withholdingBp,
        actorId: member.actor.userId,
      });
      return adjustment.id;
    },
    client,
  );
}

/** Admin o dueña: quita un ajuste de un borrador y lo recalcula. */
export async function removeAdjustment(
  member: PayrollMember,
  adjustmentId: string,
  { client }: PayrollOptions = {},
): Promise<void> {
  if (!can(member.actor, "payroll.prepare")) throw new PayrollError("forbidden");
  const { organizationId } = member;
  await withOrg(
    organizationId,
    async (tx) => {
      const adjustment = await tx.payrollAdjustment.findUnique({
        where: { id: adjustmentId },
        include: { run: { include: { period: true } } },
      });
      if (!adjustment) throw new PayrollError("not_found");
      const [run] = await tx.$queryRaw<{ status: string }[]>`
        SELECT status::text AS status FROM payroll_runs
        WHERE id = ${adjustment.runId}::uuid FOR UPDATE`;
      if (run?.status !== "draft") throw new PayrollError("run_locked");

      await tx.payrollAdjustment.delete({ where: { id: adjustment.id } });
      await auditLog(tx, {
        organizationId,
        actorId: member.actor.userId,
        action: "payroll.removeAdjustment",
        entity: "payroll_adjustment",
        entityId: adjustment.id,
        before: { run_id: adjustment.runId, amount: adjustment.amount, reason: adjustment.reason },
      });
      await prepareTeacherRun(tx, {
        organizationId,
        periodId: adjustment.run.periodId,
        period: adjustment.run.period.period,
        teacherId: adjustment.run.teacherId,
        withholdingBp: await withholdingBpFor(tx, adjustment.run.period.period),
        actorId: member.actor.userId,
      });
    },
    { client, userId: member.actor.userId },
  );
}
