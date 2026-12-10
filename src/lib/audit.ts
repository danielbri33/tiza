import type { Prisma } from "@/generated/prisma/client";
import type { Tx } from "@/lib/db";

/**
 * Acciones auditadas. Las que corrigen o anulan algo exigen un motivo.
 * (Se agregan acciones a medida que llegan los módulos.)
 */
export type AuditAction =
  | "invitation.create"
  | "invitation.accept"
  | "consent.grant"
  | "membership.remove"
  | "enrollment.end"
  | "attendance.correct"
  | "payment.refund"
  | "payment.requestRefund"
  | "payment.rejectRefund"
  | "payment.credentials"
  | "org.settings"
  | "payment.reconcile"
  | "payment.rejectTransfer"
  | "payroll.approve"
  | "payroll.returnToDraft"
  | "payroll.markPaid"
  | "payroll.adjust"
  | "payroll.removeAdjustment"
  | "sheet.connect"
  | "sheet.disconnect"
  | "sheet.key"
  | "sheet.conflict"
  | "student.create"
  | "student.update"
  | "student.import";

const REQUIRES_REASON: ReadonlySet<AuditAction> = new Set([
  "membership.remove",
  "attendance.correct",
  "payment.refund",
  "payment.requestRefund",
  "payment.rejectRefund",
  "payment.rejectTransfer",
  "payroll.returnToDraft",
  "payroll.adjust",
]);

export type AuditEntry = {
  organizationId: string;
  /** Usuario que hizo la acción; null si fue el sistema. */
  actorId: string | null;
  action: AuditAction;
  /** Tabla o concepto afectado, ej. "invitation", "lesson". */
  entity: string;
  entityId: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  reason?: string;
};

/**
 * Registra una acción en audit_log. Recibe la transacción del caso de uso:
 * si el caso de uso falla, el registro de auditoría también se deshace.
 */
export async function auditLog(tx: Tx, entry: AuditEntry): Promise<void> {
  const reason = entry.reason?.trim();
  if (REQUIRES_REASON.has(entry.action) && !reason) {
    throw new Error(`La acción ${entry.action} requiere un motivo.`);
  }
  await tx.auditLog.create({
    data: {
      organizationId: entry.organizationId,
      actorId: entry.actorId,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId,
      before: entry.before,
      after: entry.after,
      reason: reason || null,
    },
  });
}
