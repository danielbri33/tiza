import type { Tx } from "@/lib/db";

export type SchedulingSettings = {
  cancellationWindowHours: number;
  makeupValidityDays: number;
  slotHoldMinutes: number;
  attendanceEditWindowHours: number;
  payTeacherOnLateCancel: boolean;
  /** Faltas sin aviso seguidas que disparan el aviso al apoderado. */
  consecutiveAbsencesAlert: number;
};

/** Valores por defecto de la SPEC si el espacio no tiene fila en org_settings. */
export const DEFAULT_SETTINGS: SchedulingSettings = {
  cancellationWindowHours: 24,
  makeupValidityDays: 30,
  slotHoldMinutes: 10,
  attendanceEditWindowHours: 48,
  payTeacherOnLateCancel: true,
  consecutiveAbsencesAlert: 2,
};

/** Plazos del espacio actual (la transacción ya tiene app.org_id). */
export async function loadSettings(tx: Tx, organizationId: string): Promise<SchedulingSettings> {
  const row = await tx.orgSettings.findUnique({ where: { organizationId } });
  if (!row) return DEFAULT_SETTINGS;
  return {
    cancellationWindowHours: row.cancellationWindowHours,
    makeupValidityDays: row.makeupValidityDays,
    slotHoldMinutes: row.slotHoldMinutes,
    attendanceEditWindowHours: row.attendanceEditWindowHours,
    payTeacherOnLateCancel: row.payTeacherOnLateCancel,
    consecutiveAbsencesAlert: row.consecutiveAbsencesAlert,
  };
}
