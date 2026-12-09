import { emitEvent } from "@/lib/outbox";
import { can } from "@/modules/identity/domain/permissions";

import { PayrollError, type PayrollMember, type PayrollOptions, runAs } from "./common";

const OBJECTABLE = new Set(["in_review", "approved", "paid"]);

function cleanText(text: string): string {
  const clean = text.trim();
  if (clean.length < 5 || clean.length > 1000) throw new PayrollError("invalid_message");
  return clean;
}

/**
 * El profe objeta su liquidación (en revisión, aprobada o pagada). Mientras
 * haya una objeción abierta la dueña no puede aprobar; si ya estaba aprobada,
 * la corrección va como ajuste en el mes siguiente.
 */
export async function createObjection(
  member: PayrollMember,
  input: { runId: string; message: string },
  { client }: PayrollOptions = {},
): Promise<string> {
  const message = cleanText(input.message);
  return runAs(
    member,
    async (tx) => {
      const run = await tx.payrollRun.findUnique({
        where: { id: input.runId },
        select: { id: true, teacherId: true, status: true, period: { select: { period: true } } },
      });
      // Si no es suya responde igual que si no existiera: no revela nada.
      if (!run || !can(member.actor, "payroll.object", { teacherId: run.teacherId })) {
        throw new PayrollError("not_found");
      }
      if (!OBJECTABLE.has(run.status)) throw new PayrollError("not_objectable");

      const objection = await tx.payrollObjection.create({
        data: {
          organizationId: member.organizationId,
          runId: run.id,
          teacherId: run.teacherId,
          message,
        },
        select: { id: true },
      });
      await emitEvent(tx, member.organizationId, "payroll.objection_created", {
        objection_id: objection.id,
        run_id: run.id,
        teacher_id: run.teacherId,
        period: run.period.period,
      });
      return objection.id;
    },
    client,
  );
}

/**
 * Admin o dueña responden una objeción. Con `resolve` la cierran (resuelta);
 * sin él queda respondida y el profe ve la respuesta. Una resuelta no cambia más.
 */
export async function answerObjection(
  member: PayrollMember,
  input: { objectionId: string; response: string; resolve: boolean },
  { client, now = new Date() }: PayrollOptions = {},
): Promise<void> {
  if (!can(member.actor, "payroll.prepare")) throw new PayrollError("forbidden");
  const response = cleanText(input.response);
  await runAs(
    member,
    async (tx) => {
      const { count } = await tx.payrollObjection.updateMany({
        where: { id: input.objectionId, status: { in: ["open", "answered"] } },
        data: {
          status: input.resolve ? "resolved" : "answered",
          resolution: response,
          resolvedById: member.actor.userId,
          resolvedAt: now,
        },
      });
      if (count === 0) {
        const exists = await tx.payrollObjection.count({ where: { id: input.objectionId } });
        throw new PayrollError(exists ? "objection_closed" : "not_found");
      }
      const objection = await tx.payrollObjection.findUniqueOrThrow({
        where: { id: input.objectionId },
        select: { runId: true, teacherId: true },
      });
      await emitEvent(tx, member.organizationId, "payroll.objection_answered", {
        objection_id: input.objectionId,
        run_id: objection.runId,
        teacher_id: objection.teacherId,
        resolved: input.resolve,
      });
    },
    client,
  );
}
