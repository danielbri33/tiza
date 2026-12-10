import { auditLog } from "@/lib/audit";
import type { Tx } from "@/lib/db";
import { noEmailAddress, realEmail } from "@/lib/no-email";
import { emitEvent } from "@/lib/outbox";
import {
  type CreatedInvitation,
  createInvitationInTx,
  type InviterMember,
} from "@/modules/identity/application/invitations";
import { can } from "@/modules/identity/domain/permissions";

import type { CleanStudentRow, StudentColumn, StudentRowError } from "../domain/student-row";
import { compareVersions, type EditableStudent } from "../domain/student-sync";

/** La fila está bien escrita, pero no se puede aplicar. Deshace la transacción. */
export class StudentRowRejected extends Error {
  readonly errors: StudentRowError[];
  constructor(column: StudentColumn, message: string) {
    super(message);
    this.name = "StudentRowRejected";
    this.errors = [{ column, message }];
  }
}

export type AppliedRow = {
  /** Lo que va en la columna ID: el alumno o, si aún no acepta, su invitación. */
  id: string;
  /** null mientras un alumno mayor de edad no acepte su invitación. */
  student: (EditableStudent & { id: string }) | null;
  /** Cómo estaba antes, si ya existía. */
  before: EditableStudent | null;
  outcome: "created" | "updated" | "unchanged" | "invited" | "invitation_pending";
  /** Invitaciones nuevas: el correo se manda después del commit. */
  invitations: CreatedInvitation[];
};

type Context = {
  inviter: InviterMember;
  now: Date;
  /** Huella de la última versión sincronizada de ese alumno (solo Sheets: conflictos). */
  syncedHash?: (studentId: string) => Promise<string | null>;
  /** true = los correos los manda el outbox. */
  deferEmails?: boolean;
};

/**
 * De a un cambio por espacio: dos filas iguales que llegan a la vez (planilla y
 * Excel, o dos ediciones) no crean dos alumnos. Se suelta al terminar la transacción.
 */
export async function lockStudents(tx: Tx, organizationId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`students:${organizationId}`}, 0))`;
}

const studentSelect = {
  id: true,
  level: true,
  school: true,
  isMinor: true,
  user: { select: { id: true, name: true, email: true } },
} as const;

type StudentRecord = {
  id: string;
  level: string | null;
  school: string | null;
  isMinor: boolean;
  user: { id: string; name: string; email: string };
};
type PendingInvitation = { id: string; email: string; expiresAt: Date };

/**
 * Aplica una fila de Alumnos ya validada:
 * - alumno que existe → actualiza nombre, nivel y colegio;
 * - menor nuevo → crea su ficha e invita al apoderado, que da el consentimiento;
 * - mayor de edad nuevo → lo invita; su ficha nace cuando acepta.
 * Aplicar dos veces la misma fila no duplica alumnos ni invitaciones.
 */
export async function applyStudentRow(
  tx: Tx,
  row: CleanStudentRow,
  context: Context,
): Promise<AppliedRow> {
  if (!can(context.inviter.actor, "family.invite")) {
    throw new StudentRowRejected("ID", "No tienes permiso para editar alumnos.");
  }
  const found = await findTarget(tx, row, context.inviter.organizationId);
  if (found.student) return updateStudent(tx, found.student, row, context);
  return row.isMinor
    ? createMinor(tx, row, found.invitation, context)
    : inviteAdult(tx, row, found.invitation, context);
}

// ── A quién se refiere la fila ──────────────────────────────────────

type Target =
  | { student: StudentRecord; invitation?: undefined }
  | { student?: undefined; invitation: PendingInvitation | null };

async function findTarget(tx: Tx, row: CleanStudentRow, organizationId: string): Promise<Target> {
  const byEmail = (email: string) =>
    tx.student.findFirst({ where: { organizationId, user: { email } }, select: studentSelect });

  if (row.id) {
    const student = await tx.student.findUnique({ where: { id: row.id }, select: studentSelect });
    if (student) return { student };
    const invitation = await tx.invitation.findFirst({
      where: { id: row.id, role: "student" },
      select: { id: true, email: true, expiresAt: true, acceptedAt: true },
    });
    if (invitation?.acceptedAt) {
      const accepted = await byEmail(invitation.email);
      if (accepted) return { student: accepted };
    } else if (invitation) {
      return { invitation };
    }
  }

  // Sin ID (o con el de una invitación que se reenvió): la reconoce por sus datos.
  if (row.email) {
    const student = await byEmail(row.email);
    if (student) return { student };
    const invitation = await tx.invitation.findFirst({
      where: { organizationId, email: row.email, role: "student", acceptedAt: null },
      select: { id: true, email: true, expiresAt: true },
      orderBy: { createdAt: "desc" },
    });
    if (invitation) return { invitation };
  } else if (row.guardianEmail) {
    // Menor sin correo: mismo nombre y mismo apoderado.
    const student = await tx.student.findFirst({
      where: {
        organizationId,
        isMinor: true,
        user: { name: { equals: row.name, mode: "insensitive" } },
        OR: [
          { guardians: { some: { guardian: { user: { email: row.guardianEmail } } } } },
          { invitations: { some: { role: "guardian", email: row.guardianEmail } } },
        ],
      },
      select: studentSelect,
    });
    if (student) return { student };
  }
  if (row.id) {
    throw new StudentRowRejected(
      "ID",
      "Ese ID no existe en Tiza. Para crear un alumno nuevo, borra la celda ID.",
    );
  }
  return { invitation: null };
}

// ── Alumno que ya existe ────────────────────────────────────────────

async function updateStudent(
  tx: Tx,
  student: StudentRecord,
  row: CleanStudentRow,
  context: Context,
): Promise<AppliedRow> {
  const { organizationId } = context.inviter;
  if (row.isMinor !== student.isMinor) {
    throw new StudentRowRejected(
      "Menor de edad",
      `En Tiza es ${student.isMinor ? "menor" : "mayor"} de edad y no se cambia desde la planilla.`,
    );
  }
  const email = realEmail(student.user.email);
  if (row.email !== email) {
    // Solo se puede completar el correo de quien no tenía; si no, es su cuenta.
    if (email !== null || row.email === null) {
      throw new StudentRowRejected(
        "Correo",
        "El correo es la cuenta del alumno: no se cambia desde la planilla.",
      );
    }
    await assertEmailFree(tx, row.email);
    await tx.user.update({ where: { id: student.user.id }, data: { email: row.email } });
  }

  const before = { name: student.user.name, level: student.level, school: student.school };
  const after = { name: row.name, level: row.level, school: row.school };
  const result = compareVersions(before, after, (await context.syncedHash?.(student.id)) ?? null);
  if (before.name !== after.name) {
    const [shared] = await tx.$queryRaw<{ shared: boolean }[]>`
      SELECT user_in_other_organization(${student.user.id}::uuid, ${organizationId}::uuid) AS shared`;
    if (shared?.shared) {
      throw new StudentRowRejected(
        "Nombre",
        `El nombre de esta cuenta no se puede cambiar desde la planilla (en Tiza es ${before.name}).`,
      );
    }
    await tx.user.update({ where: { id: student.user.id }, data: { name: after.name } });
  }
  const invitations = await ensureGuardian(tx, student.id, row.guardianEmail, context);

  const emailAdded = row.email !== email;
  if (result !== "echo" || emailAdded) {
    await tx.student.update({
      where: { id: student.id },
      data: { level: after.level, school: after.school },
    });
    await auditLog(tx, {
      organizationId,
      actorId: context.inviter.actor.userId,
      action: result === "conflict" ? "sheet.conflict" : "student.update",
      entity: "student",
      entityId: student.id,
      before: { ...before, ...(emailAdded ? { email: null } : {}) },
      after: { ...after, ...(emailAdded ? { email: row.email } : {}) },
      reason:
        result === "conflict"
          ? "La planilla no tenía el último cambio de Tiza: ganó la planilla."
          : undefined,
    });
    await emitEvent(tx, organizationId, "student.updated", { studentId: student.id });
  }
  return {
    id: student.id,
    student: { id: student.id, ...after },
    before,
    outcome: result === "echo" && !emailAdded ? "unchanged" : "updated",
    invitations,
  };
}

/** Invita al apoderado de la fila si todavía no está vinculado ni invitado. */
async function ensureGuardian(
  tx: Tx,
  studentId: string,
  email: string | null,
  { inviter, now, deferEmails }: Context,
): Promise<CreatedInvitation[]> {
  if (!email) return [];
  const linked = await tx.studentGuardian.findMany({
    where: { studentId },
    select: { guardian: { select: { user: { select: { email: true } } } } },
  });
  if (linked.some((l) => l.guardian.user.email === email)) return [];
  if (linked.length > 0) {
    throw new StudentRowRejected(
      "Correo apoderado",
      "Este alumno ya tiene apoderado. Para sumar otro, invítalo desde Tiza.",
    );
  }
  const pending = { studentId, role: "guardian" as const, acceptedAt: null };
  if (await tx.invitation.count({ where: { ...pending, email, expiresAt: { gt: now } } })) {
    return [];
  }
  // Se corrigió el correo: la invitación a la dirección anterior deja de servir.
  await tx.invitation.deleteMany({ where: pending });
  return [
    await createInvitationInTx(
      tx,
      inviter,
      { email, role: "guardian", studentId, deferEmail: deferEmails },
      now,
    ),
  ];
}

// ── Alumnos nuevos ──────────────────────────────────────────────────

async function createMinor(
  tx: Tx,
  row: CleanStudentRow,
  invitation: PendingInvitation | null,
  context: Context,
): Promise<AppliedRow> {
  const { organizationId, actor } = context.inviter;
  // Se había invitado como mayor de edad y se corrigió.
  if (invitation) await tx.invitation.delete({ where: { id: invitation.id } });
  if (row.email) await assertEmailFree(tx, row.email);

  const user = await tx.user.create({
    data: { name: row.name, email: row.email ?? noEmailAddress() },
    select: { id: true },
  });
  const { id } = await tx.student.create({
    data: {
      organizationId,
      userId: user.id,
      isMinor: true,
      level: row.level,
      school: row.school,
    },
    select: { id: true },
  });
  const data = { name: row.name, level: row.level, school: row.school };
  await auditLog(tx, {
    organizationId,
    actorId: actor.userId,
    action: "student.create",
    entity: "student",
    entityId: id,
    after: { ...data, isMinor: true },
  });
  await emitEvent(tx, organizationId, "student.created", { studentId: id });
  return {
    id,
    student: { id, ...data },
    before: null,
    outcome: "created",
    invitations: await ensureGuardian(tx, id, row.guardianEmail, context),
  };
}

async function inviteAdult(
  tx: Tx,
  row: CleanStudentRow,
  invitation: PendingInvitation | null,
  { inviter, now, deferEmails }: Context,
): Promise<AppliedRow> {
  if (!row.email) throw new StudentRowRejected("Correo", "Falta el correo."); // ya lo validó la fila
  const details = { level: row.level, school: row.school };
  if (invitation && invitation.email === row.email && invitation.expiresAt > now) {
    // Sigue pendiente: se guardan los datos sin mandarle otro correo.
    await tx.invitation.update({
      where: { id: invitation.id },
      data: { studentLevel: details.level, studentSchool: details.school },
    });
    return {
      id: invitation.id,
      student: null,
      before: null,
      outcome: "invitation_pending",
      invitations: [],
    };
  }
  // Correo corregido o invitación vencida: la anterior deja de servir.
  if (invitation) await tx.invitation.delete({ where: { id: invitation.id } });
  const created = await createInvitationInTx(
    tx,
    inviter,
    { email: row.email, role: "student", studentDetails: details, deferEmail: deferEmails },
    now,
  );
  return {
    id: created.id,
    student: null,
    before: null,
    outcome: "invited",
    invitations: [created],
  };
}

/** Un menor no se cuelga de una cuenta ajena: esa persona no lo ha aceptado. */
async function assertEmailFree(tx: Tx, email: string): Promise<void> {
  if (await tx.user.count({ where: { email } })) {
    throw new StudentRowRejected(
      "Correo",
      "Ese correo no se puede usar para este alumno. Usa otro o déjalo vacío.",
    );
  }
}
