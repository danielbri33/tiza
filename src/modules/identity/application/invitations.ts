import { createHash, randomBytes, randomUUID } from "node:crypto";

import type { PrismaClient } from "@/generated/prisma/client";
import { auditLog } from "@/lib/audit";
import { hmacSha256Hex } from "@/lib/crypto";
import { setOrgContext, type Tx, withDbContext, withOrg } from "@/lib/db";
import { credentialsKey } from "@/lib/env";
import { emitEvent } from "@/lib/outbox";

import { CONSENT_POLICY_VERSION } from "../domain/consent";
import {
  invitationExpiresAt,
  invitationStatus,
  isStaffRole,
  normalizeEmail,
} from "../domain/invitation";
import { type Actor, can, type Role } from "../domain/permissions";

// ── Errores ─────────────────────────────────────────────────────────

const MESSAGES = {
  forbidden: "No tienes permiso para invitar a esa persona.",
  student_required: "Para invitar a un apoderado, elige a su pupilo.",
  student_not_allowed: "Solo los apoderados se vinculan a un pupilo.",
  student_not_found: "Ese alumno no existe en este espacio.",
  already_member: "Esa persona ya tiene ese rol en este espacio.",
  not_found: "Esta invitación no existe.",
  accepted: "Esta invitación ya se usó.",
  expired: "Esta invitación venció. Pide una nueva a la academia.",
  login_required: "Ya tienes una cuenta en Tiza: ingresa con ella para aceptar.",
  wrong_account: "Esta invitación es para otro correo. Cierra sesión e inténtalo de nuevo.",
  name_required: "Escribe tu nombre.",
  password_required: "Crea una contraseña de al menos 10 caracteres.",
  consent_required: "Para continuar, acepta el consentimiento de datos de tu pupilo/a.",
} as const;

export type InvitationErrorCode = keyof typeof MESSAGES;

/** Error esperado (se muestra a la persona). Cualquier otro es un bug. */
export class InvitationError extends Error {
  constructor(readonly code: InvitationErrorCode) {
    super(MESSAGES[code]);
    this.name = "InvitationError";
  }
}

// ── Token ───────────────────────────────────────────────────────────

/** Token del enlace: 32 bytes al azar. En la base solo se guarda su hash. */
export function generateInvitationToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Token de una invitación cuyo correo manda el outbox, minutos después. Como la
 * base solo guarda el hash, se calcula desde el id con la clave del servidor:
 * así cada reintento manda el mismo enlace.
 */
export function deferredInvitationToken(invitationId: string, key = credentialsKey()): string {
  return hmacSha256Hex(key, `invitation-token:${invitationId}`);
}

export function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// ── Crear ───────────────────────────────────────────────────────────

export type InviterMember = { organizationId: string; actor: Actor };

export type CreateInvitationInput = {
  email: string;
  role: Role;
  /** Obligatorio si role es "guardian". */
  studentId?: string;
  /** Solo si role es "student": quedan en su ficha cuando acepte. */
  studentDetails?: { level: string | null; school: string | null };
  /** true = el correo lo manda el outbox (invitaciones en lote), no quien llama. */
  deferEmail?: boolean;
};

export type CreatedInvitation = {
  id: string;
  email: string;
  role: Role;
  expiresAt: Date;
  /** Va en el enlace del correo; no se vuelve a poder leer. */
  token: string;
};

/** Crea una invitación en su propia transacción (ver createInvitationInTx). */
export async function createInvitation(
  inviter: InviterMember,
  input: CreateInvitationInput,
  { client, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<CreatedInvitation> {
  return withOrg(inviter.organizationId, (tx) => createInvitationInTx(tx, inviter, input, now), {
    client,
    userId: inviter.actor.userId,
  });
}

/**
 * Crea una invitación. Si ya había una pendiente para el mismo correo y rol,
 * la reemplaza (equivale a "reenviar"): el enlace anterior deja de servir.
 * El correo se envía después del commit (ver sendInvitationEmail).
 */
export async function createInvitationInTx(
  tx: Tx,
  inviter: InviterMember,
  input: CreateInvitationInput,
  now: Date,
): Promise<CreatedInvitation> {
  const { actor, organizationId } = inviter;
  const email = normalizeEmail(input.email);
  const { role, studentId } = input;

  const allowed = isStaffRole(role)
    ? can(actor, "staff.invite", { staffRole: role })
    : can(actor, "family.invite");
  if (!allowed) throw new InvitationError("forbidden");
  if (role === "guardian" && !studentId) throw new InvitationError("student_required");
  if (role !== "guardian" && studentId) throw new InvitationError("student_not_allowed");

  const invitationId = randomUUID();
  const token = input.deferEmail
    ? deferredInvitationToken(invitationId)
    : generateInvitationToken();

  if (studentId) {
    // Con RLS, un alumno de otro espacio "no existe".
    const student = await tx.student.findUnique({ where: { id: studentId } });
    if (!student) throw new InvitationError("student_not_found");
  }

  const existing = await tx.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) {
    const membership = await tx.membership.findFirst({
      where: { organizationId, userId: existing.id, role },
    });
    // Un apoderado puede tener varios pupilos: solo sobra si ya está con este.
    if (membership && (!studentId || (await isLinked(tx, studentId, existing.id)))) {
      throw new InvitationError("already_member");
    }
  }

  // Por pupilo: invitar por un hermano no anula la invitación del primero.
  const replaced = { organizationId, email, role, studentId: studentId ?? null, acceptedAt: null };
  // "Reenviar" desde la app no trae nivel ni colegio: se conservan los que había.
  const previous = await tx.invitation.findFirst({
    where: replaced,
    orderBy: { createdAt: "desc" },
    select: { studentLevel: true, studentSchool: true },
  });
  const details =
    input.studentDetails ??
    (previous && { level: previous.studentLevel, school: previous.studentSchool });
  await tx.invitation.deleteMany({ where: replaced });
  const invitation = await tx.invitation.create({
    data: {
      id: invitationId,
      organizationId,
      email,
      role,
      studentId: studentId ?? null,
      studentLevel: details?.level ?? null,
      studentSchool: details?.school ?? null,
      tokenHash: hashInvitationToken(token),
      expiresAt: invitationExpiresAt(now),
      invitedById: actor.userId,
    },
  });

  const summary = { email, role, studentId: studentId ?? null };
  await auditLog(tx, {
    organizationId,
    actorId: actor.userId,
    action: "invitation.create",
    entity: "invitation",
    entityId: invitation.id,
    after: summary,
  });
  await emitEvent(tx, organizationId, "invitation.created", {
    invitationId: invitation.id,
    ...summary,
  });

  if (input.deferEmail) {
    await emitEvent(tx, organizationId, "invitation.email_requested", {
      invitationId: invitation.id,
    });
  }

  return { id: invitation.id, email, role, expiresAt: invitation.expiresAt, token };
}

// ── Listar ──────────────────────────────────────────────────────────

export type InvitationRow = {
  id: string;
  email: string;
  role: Role;
  status: "pending" | "accepted" | "expired";
  studentName: string | null;
  createdAt: Date;
  expiresAt: Date;
};

/** Últimas invitaciones del espacio (para la pantalla del admin). */
export async function listInvitations(
  inviter: InviterMember,
  { client, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<InvitationRow[]> {
  const { actor, organizationId } = inviter;
  if (!can(actor, "family.invite") && !can(actor, "staff.invite", { staffRole: "teacher" })) {
    throw new InvitationError("forbidden");
  }
  const rows = await withOrg(
    organizationId,
    (tx) =>
      tx.invitation.findMany({
        where: { organizationId },
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { student: { select: { user: { select: { name: true } } } } },
      }),
    { client, userId: actor.userId },
  );
  return rows.map((row) => ({
    id: row.id,
    email: row.email,
    role: row.role,
    status: invitationStatus(row, now),
    studentName: row.student?.user.name ?? null,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
  }));
}

// ── Leer por token (página pública) ─────────────────────────────────

export type InvitationPreview = {
  email: string;
  role: Role;
  organizationName: string;
  status: "pending" | "accepted" | "expired";
  /** ¿Ya existe una cuenta con ese correo? Entonces se acepta ingresando. */
  hasAccount: boolean;
  /** Pupilo menor: al aceptar se pide el consentimiento de datos. */
  minorStudentName: string | null;
};

/**
 * Lo que ve quien abre el enlace. Conocer el token es lo que autoriza a leer
 * la invitación (política invitation_by_token) y, con ella, su espacio.
 */
export async function getInvitationByToken(
  token: string,
  { client, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<InvitationPreview | null> {
  const invitationTokenHash = hashInvitationToken(token);
  return withDbContext(
    { invitationTokenHash },
    async (tx) => {
      const invitation = await tx.invitation.findUnique({
        where: { tokenHash: invitationTokenHash },
      });
      if (!invitation) return null;
      await setOrgContext(tx, invitation.organizationId);

      // Una transacción usa una sola conexión: las consultas van una tras otra.
      const organization = await tx.organization.findUniqueOrThrow({
        where: { id: invitation.organizationId },
        select: { name: true },
      });
      const user = await tx.user.findUnique({
        where: { email: invitation.email },
        select: { id: true },
      });
      const student = invitation.studentId
        ? await tx.student.findUnique({
            where: { id: invitation.studentId },
            select: { isMinor: true, user: { select: { name: true } } },
          })
        : null;

      return {
        email: invitation.email,
        role: invitation.role,
        organizationName: organization.name,
        status: invitationStatus(invitation, now),
        hasAccount: user !== null,
        minorStudentName: student?.isMinor ? student.user.name : null,
      };
    },
    client,
  );
}

// ── Aceptar ─────────────────────────────────────────────────────────

export type AcceptInvitationInput = {
  token: string;
  /** Persona con sesión abierta, si la hay. */
  sessionUser: { id: string; email: string } | null;
  /** Datos para crear la cuenta, si el correo no tiene una. */
  newAccount?: { name: string; passwordHash?: string };
  /** El apoderado de un menor marcó el consentimiento. */
  consent?: boolean;
};

export type AcceptedInvitation = {
  userId: string;
  email: string;
  organizationId: string;
  role: Role;
  createdAccount: boolean;
};

/**
 * Acepta una invitación en UNA transacción: crea la cuenta (si falta), la
 * membresía, la fila del rol, el consentimiento, la auditoría y el evento.
 * Si dos personas aceptan a la vez, solo una gana (UPDATE condicional).
 */
export async function acceptInvitation(
  input: AcceptInvitationInput,
  { client, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<AcceptedInvitation> {
  const invitationTokenHash = hashInvitationToken(input.token);

  return withDbContext(
    { invitationTokenHash },
    async (tx) => {
      const invitation = await tx.invitation.findUnique({
        where: { tokenHash: invitationTokenHash },
      });
      if (!invitation) throw new InvitationError("not_found");
      const status = invitationStatus(invitation, now);
      if (status !== "pending") throw new InvitationError(status);

      const { organizationId, email, role } = invitation;
      await setOrgContext(tx, organizationId);

      const userId = await resolveUser(tx, input, email, role);

      // Un solo uso: solo gana quien la marca primero.
      const claimed = await tx.invitation.updateMany({
        where: { id: invitation.id, acceptedAt: null, expiresAt: { gt: now } },
        data: { acceptedAt: now },
      });
      if (claimed.count !== 1) throw new InvitationError("accepted");

      const already = await tx.membership.findFirst({ where: { organizationId, userId, role } });
      if (already) {
        const { studentId } = invitation;
        if (!studentId || (await isLinked(tx, studentId, userId))) {
          throw new InvitationError("already_member");
        }
      } else {
        await tx.membership.create({ data: { organizationId, userId, role } });
      }
      await createRoleRow(tx, {
        organizationId,
        userId,
        role,
        studentId: invitation.studentId,
        level: invitation.studentLevel,
        school: invitation.studentSchool,
      });

      if (role === "guardian" && invitation.studentId) {
        const student = await tx.student.findUniqueOrThrow({
          where: { id: invitation.studentId },
          select: { isMinor: true },
        });
        if (student.isMinor) {
          if (!input.consent) throw new InvitationError("consent_required");
          await recordConsent(tx, { organizationId, studentId: invitation.studentId, userId, now });
        }
      }

      await auditLog(tx, {
        organizationId,
        actorId: userId,
        action: "invitation.accept",
        entity: "invitation",
        entityId: invitation.id,
        after: { email, role },
      });
      await emitEvent(tx, organizationId, "invitation.accepted", {
        invitationId: invitation.id,
        userId,
        role,
      });

      return {
        userId,
        email,
        organizationId,
        role,
        createdAccount: input.sessionUser === null && input.newAccount !== undefined,
      };
    },
    client,
  );
}

/** ¿Esa persona ya es apoderada de ese alumno? */
async function isLinked(tx: Tx, studentId: string, userId: string): Promise<boolean> {
  return (await tx.studentGuardian.count({ where: { studentId, guardian: { userId } } })) > 0;
}

/** Usa la cuenta existente (con sesión) o crea una nueva para el correo invitado. */
async function resolveUser(
  tx: Tx,
  input: AcceptInvitationInput,
  email: string,
  role: Role,
): Promise<string> {
  const existing = await tx.user.findUnique({ where: { email }, select: { id: true } });
  const { sessionUser } = input;

  if (existing) {
    if (!sessionUser) throw new InvitationError("login_required");
    if (sessionUser.id !== existing.id) throw new InvitationError("wrong_account");
    return existing.id;
  }
  if (sessionUser) throw new InvitationError("wrong_account");

  const name = input.newAccount?.name.trim();
  if (!name) throw new InvitationError("name_required");
  const passwordHash = input.newAccount?.passwordHash;
  if (isStaffRole(role) && !passwordHash) throw new InvitationError("password_required");

  // El enlace llegó a ese correo: abrirlo prueba que es suyo.
  const user = await tx.user.create({ data: { email, name, emailVerified: true } });
  if (passwordHash) {
    await tx.account.create({
      data: {
        userId: user.id,
        providerId: "credential",
        accountId: user.id,
        password: passwordHash,
      },
    });
  }
  return user.id;
}

async function createRoleRow(
  tx: Tx,
  args: {
    organizationId: string;
    userId: string;
    role: Role;
    studentId: string | null;
    level: string | null;
    school: string | null;
  },
): Promise<void> {
  const { organizationId, userId, role, studentId } = args;
  const key = { organizationId_userId: { organizationId, userId } };

  if (role === "teacher") {
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true } });
    // La tarifa la define el admin después (CLP enteros; 0 = sin definir).
    await tx.teacher.upsert({
      where: key,
      update: {},
      create: { organizationId, userId, displayName: user.name, defaultHourlyRate: 0 },
    });
  } else if (role === "student") {
    // La cuenta limitada del menor la crea el apoderado (Fase 6).
    await tx.student.upsert({
      where: key,
      update: {},
      create: { organizationId, userId, isMinor: false, level: args.level, school: args.school },
    });
  } else if (role === "guardian") {
    const guardian = await tx.guardian.upsert({
      where: key,
      update: {},
      create: { organizationId, userId },
    });
    if (studentId) {
      // El primer apoderado del alumno queda como responsable de pago.
      const payer = await tx.studentGuardian.findFirst({ where: { studentId, isPayer: true } });
      await tx.studentGuardian.upsert({
        where: { studentId_guardianId: { studentId, guardianId: guardian.id } },
        update: {},
        create: {
          organizationId,
          studentId,
          guardianId: guardian.id,
          relationship: "apoderado/a",
          isPayer: payer === null,
        },
      });
    }
  }
}

// ── Consentimiento ──────────────────────────────────────────────────

async function recordConsent(
  tx: Tx,
  args: { organizationId: string; studentId: string; userId: string; now: Date },
): Promise<void> {
  const { organizationId, studentId, userId, now } = args;
  const consent = await tx.consent.create({
    data: {
      organizationId,
      studentId,
      grantedByUserId: userId,
      policyVersion: CONSENT_POLICY_VERSION,
      grantedAt: now,
    },
  });
  await auditLog(tx, {
    organizationId,
    actorId: userId,
    action: "consent.grant",
    entity: "consent",
    entityId: consent.id,
    after: { studentId, policyVersion: CONSENT_POLICY_VERSION },
  });
}

/**
 * Un apoderado ya vinculado da el consentimiento de un pupilo menor
 * (ej. alumnos cargados desde el seed o desde Excel).
 */
export async function grantConsent(
  member: { organizationId: string; actor: Actor },
  studentId: string,
  { client, now = new Date() }: { client?: PrismaClient; now?: Date } = {},
): Promise<void> {
  const { actor, organizationId } = member;
  if (!(actor.guardianStudentIds ?? []).includes(studentId)) {
    throw new InvitationError("forbidden");
  }
  await withOrg(
    organizationId,
    async (tx) => {
      const current = await tx.consent.findFirst({
        where: { studentId, policyVersion: CONSENT_POLICY_VERSION },
      });
      if (current) return;
      await recordConsent(tx, { organizationId, studentId, userId: actor.userId, now });
    },
    { client, userId: actor.userId },
  );
}

/** Pupilos menores del apoderado que aún no tienen consentimiento vigente. */
export async function pendingConsents(
  member: { organizationId: string; actor: Actor },
  { client }: { client?: PrismaClient } = {},
): Promise<{ studentId: string; name: string }[]> {
  const { actor, organizationId } = member;
  const ids = actor.guardianStudentIds ?? [];
  if (ids.length === 0) return [];
  const students = await withOrg(
    organizationId,
    (tx) =>
      tx.student.findMany({
        where: {
          id: { in: [...ids] },
          isMinor: true,
          consents: { none: { policyVersion: CONSENT_POLICY_VERSION } },
        },
        select: { id: true, user: { select: { name: true } } },
      }),
    { client, userId: actor.userId },
  );
  return students.map((s) => ({ studentId: s.id, name: s.user.name }));
}

// ── Opciones del formulario ─────────────────────────────────────────

/** Roles que esta persona puede invitar, en orden de jerarquía. */
export function invitableRoles(actor: Actor): Role[] {
  const all: Role[] = ["owner", "admin", "teacher", "guardian", "student"];
  return all.filter((role) =>
    isStaffRole(role)
      ? can(actor, "staff.invite", { staffRole: role })
      : can(actor, "family.invite"),
  );
}

/** Alumnos del espacio, para vincular a un apoderado. */
export async function listStudentOptions(
  inviter: InviterMember,
  { client }: { client?: PrismaClient } = {},
): Promise<{ id: string; name: string; isMinor: boolean }[]> {
  const { actor, organizationId } = inviter;
  if (!can(actor, "family.invite")) return [];
  const students = await withOrg(
    organizationId,
    (tx) =>
      tx.student.findMany({
        select: { id: true, isMinor: true, user: { select: { name: true } } },
      }),
    { client, userId: actor.userId },
  );
  return students
    .map((s) => ({ id: s.id, name: s.user.name, isMinor: s.isMinor }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}
