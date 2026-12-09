import { auditLog } from "@/lib/audit";
import type { Tx } from "@/lib/db";
import { emitEvent } from "@/lib/outbox";
import { postJournalEntry } from "@/modules/billing/application/ledger";
import { can } from "@/modules/identity/domain/permissions";

import { approvalLines, paymentLines } from "../domain/entries";
import { PayrollError, type PayrollMember, type PayrollOptions, runAs } from "./common";

type LockedRun = {
  id: string;
  teacher_id: string;
  status: string;
  gross: number | null;
  withholding: number | null;
  net: number | null;
  period: string;
};

/** Bloquea la liquidación (FOR UPDATE) para que dos cambios de estado no se crucen. */
async function lockRun(tx: Tx, runId: string): Promise<LockedRun> {
  const [run] = await tx.$queryRaw<LockedRun[]>`
    SELECT r.id, r.teacher_id, r.status::text AS status, r.gross, r.withholding, r.net, p.period
    FROM payroll_runs r JOIN payroll_periods p ON p.id = r.period_id
    WHERE r.id = ${runId}::uuid
    FOR UPDATE OF r`;
  if (!run) throw new PayrollError("not_found");
  return run;
}

/** Admin o dueña: el borrador pasa a revisión y el profe ya lo puede ver y objetar. */
export async function submitForReview(
  member: PayrollMember,
  runId: string,
  { client, now = new Date() }: PayrollOptions = {},
): Promise<void> {
  if (!can(member.actor, "payroll.prepare")) throw new PayrollError("forbidden");
  await runAs(
    member,
    async (tx) => {
      const run = await lockRun(tx, runId);
      if (run.status !== "draft") throw new PayrollError("wrong_status");
      if (run.gross === null) throw new PayrollError("not_prepared");
      await tx.payrollRun.update({ where: { id: run.id }, data: { status: "in_review" } });
      await emitEvent(tx, member.organizationId, "payroll.in_review", {
        run_id: run.id,
        teacher_id: run.teacher_id,
        period: run.period,
        net: run.net,
        at: now.toISOString(),
      });
    },
    client,
  );
}

/**
 * Admin o dueña: devuelve a borrador una liquidación en revisión (por ejemplo,
 * tras una objeción) para recalcularla. Siempre con motivo.
 */
export async function returnToDraft(
  member: PayrollMember,
  input: { runId: string; reason: string },
  { client }: PayrollOptions = {},
): Promise<void> {
  if (!can(member.actor, "payroll.prepare")) throw new PayrollError("forbidden");
  const reason = input.reason.trim();
  if (reason.length < 5) throw new PayrollError("reason_required");
  await runAs(
    member,
    async (tx) => {
      const run = await lockRun(tx, input.runId);
      if (run.status !== "in_review") throw new PayrollError("wrong_status");
      await tx.payrollRun.update({ where: { id: run.id }, data: { status: "draft" } });
      await auditLog(tx, {
        organizationId: member.organizationId,
        actorId: member.actor.userId,
        action: "payroll.returnToDraft",
        entity: "payroll_run",
        entityId: run.id,
        before: { status: "in_review" },
        after: { status: "draft" },
        reason,
      });
      await emitEvent(tx, member.organizationId, "payroll.returned_to_draft", {
        run_id: run.id,
        teacher_id: run.teacher_id,
        period: run.period,
      });
    },
    client,
  );
}

/**
 * Solo la dueña: aprueba una liquidación en revisión. Desde aquí es inmutable
 * (trigger). En la misma transacción: asiento gasto / por pagar / retención,
 * auditoría y evento del outbox.
 */
export async function approvePayroll(
  member: PayrollMember,
  runId: string,
  { client, now = new Date() }: PayrollOptions = {},
): Promise<void> {
  if (!can(member.actor, "payroll.approve")) throw new PayrollError("forbidden");
  await runAs(
    member,
    async (tx) => {
      const run = await lockRun(tx, runId);
      if (run.status !== "in_review") throw new PayrollError("wrong_status");
      if (run.gross === null || run.withholding === null || run.net === null) {
        throw new PayrollError("not_prepared");
      }
      const openObjections = await tx.payrollObjection.count({
        where: { runId: run.id, status: "open" },
      });
      if (openObjections > 0) throw new PayrollError("open_objections");

      await tx.payrollRun.update({
        where: { id: run.id },
        data: { status: "approved", approvedById: member.actor.userId, approvedAt: now },
      });

      const totals = { gross: run.gross, withholding: run.withholding, net: run.net };
      const lines = approvalLines(run.teacher_id, totals);
      if (lines.length > 0) {
        await postJournalEntry(tx, {
          organizationId: member.organizationId,
          occurredAt: now,
          description: `Liquidación ${run.period}`,
          reference: { type: "payroll_approval", run_id: run.id, period: run.period },
          lines,
        });
      }
      await auditLog(tx, {
        organizationId: member.organizationId,
        actorId: member.actor.userId,
        action: "payroll.approve",
        entity: "payroll_run",
        entityId: run.id,
        before: { status: "in_review" },
        after: { status: "approved", ...totals },
      });
      await emitEvent(tx, member.organizationId, "payroll.approved", {
        run_id: run.id,
        teacher_id: run.teacher_id,
        period: run.period,
        ...totals,
      });
    },
    client,
  );
}

/**
 * Solo la dueña: marca pagada una liquidación aprobada. En la misma
 * transacción cancela la cuenta por pagar al profe contra el banco, deja
 * auditoría y evento del outbox. El trigger solo permite cambiar estado y
 * fecha de pago.
 */
export async function markPayrollPaid(
  member: PayrollMember,
  runId: string,
  { client, now = new Date() }: PayrollOptions = {},
): Promise<void> {
  if (!can(member.actor, "payroll.markPaid")) throw new PayrollError("forbidden");
  await runAs(
    member,
    async (tx) => {
      const run = await lockRun(tx, runId);
      if (run.status !== "approved") throw new PayrollError("wrong_status");
      if (run.net === null) throw new PayrollError("not_prepared");

      await tx.payrollRun.update({
        where: { id: run.id },
        data: { status: "paid", paidAt: now },
      });
      const lines = paymentLines(run.teacher_id, run.net);
      if (lines.length > 0) {
        await postJournalEntry(tx, {
          organizationId: member.organizationId,
          occurredAt: now,
          description: `Pago liquidación ${run.period}`,
          reference: { type: "payroll_payment", run_id: run.id, period: run.period },
          lines,
        });
      }
      await auditLog(tx, {
        organizationId: member.organizationId,
        actorId: member.actor.userId,
        action: "payroll.markPaid",
        entity: "payroll_run",
        entityId: run.id,
        before: { status: "approved" },
        after: { status: "paid", net: run.net },
      });
      await emitEvent(tx, member.organizationId, "payroll.paid", {
        run_id: run.id,
        teacher_id: run.teacher_id,
        period: run.period,
        net: run.net,
      });
    },
    client,
  );
}
