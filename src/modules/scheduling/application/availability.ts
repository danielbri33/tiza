import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import { emitEvent } from "@/lib/outbox";
import { type Actor, can } from "@/modules/identity/domain/permissions";

import {
  type AvailabilityExceptionInput,
  type AvailabilityRuleInput,
  findOverlappingRule,
  freeSlots,
} from "../domain/availability";
import type { Interval } from "../domain/intervals";

export type SchedulingMember = { organizationId: string; actor: Actor };
type Options = { client?: PrismaClient; now?: Date };

const MESSAGES = {
  forbidden: "No tienes permiso para ver o cambiar esta disponibilidad.",
  teacher_not_found: "Ese profe no existe en este espacio.",
  overlap: "Hay dos bloques del mismo día que se pisan.",
  invalid_range: "El término debe ser después del inicio.",
  not_found: "Esa excepción no existe.",
} as const;

export class SchedulingError extends Error {
  constructor(readonly code: keyof typeof MESSAGES) {
    super(MESSAGES[code]);
    this.name = "SchedulingError";
  }
}

// ── Conversión de columnas `time` (Prisma las entrega como 1970-01-01 UTC) ──

const toLocalTime = (value: Date) => value.toISOString().slice(11, 16);
const fromLocalTime = (value: string) => new Date(`1970-01-01T${value}:00Z`);
const toIsoDate = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null);

export type WeeklyRule = { weekday: number; startLocal: string; endLocal: string };

export type TeacherAvailability = {
  teacher: { id: string; displayName: string };
  rules: WeeklyRule[];
  exceptions: (AvailabilityExceptionInput & { id: string; reason: string | null })[];
};

function assertCan(
  member: SchedulingMember,
  action: "availability.view" | "availability.edit",
  teacherId: string,
) {
  if (!can(member.actor, action, { teacherId })) throw new SchedulingError("forbidden");
}

async function findTeacher(tx: Tx, teacherId: string) {
  const teacher = await tx.teacher.findUnique({
    where: { id: teacherId },
    select: { id: true, displayName: true },
  });
  if (!teacher) throw new SchedulingError("teacher_not_found");
  return teacher;
}

/** Horario semanal y excepciones futuras de un profe. */
export async function getAvailability(
  member: SchedulingMember,
  teacherId: string,
  { client, now = new Date() }: Options = {},
): Promise<TeacherAvailability> {
  assertCan(member, "availability.view", teacherId);
  return withOrg(
    member.organizationId,
    async (tx) => {
      const teacher = await findTeacher(tx, teacherId);
      const rules = await tx.availabilityRule.findMany({
        where: { teacherId },
        orderBy: [{ weekday: "asc" }, { startLocal: "asc" }],
      });
      const exceptions = await tx.availabilityException.findMany({
        where: { teacherId, endsAt: { gt: now } },
        orderBy: { startsAt: "asc" },
      });
      return {
        teacher,
        rules: rules.map((r) => ({
          weekday: r.weekday,
          startLocal: toLocalTime(r.startLocal),
          endLocal: toLocalTime(r.endLocal),
        })),
        exceptions: exceptions.map((e) => ({
          id: e.id,
          kind: e.kind,
          startsAt: e.startsAt,
          endsAt: e.endsAt,
          reason: e.reason,
        })),
      };
    },
    { client, userId: member.actor.userId },
  );
}

/** Reemplaza el horario semanal completo del profe. */
export async function saveWeeklyRules(
  member: SchedulingMember,
  teacherId: string,
  rules: readonly WeeklyRule[],
  { client }: Options = {},
): Promise<void> {
  assertCan(member, "availability.edit", teacherId);
  if (rules.some((r) => r.endLocal <= r.startLocal)) throw new SchedulingError("invalid_range");
  if (findOverlappingRule(rules) !== null) throw new SchedulingError("overlap");

  await withOrg(
    member.organizationId,
    async (tx) => {
      await findTeacher(tx, teacherId);
      await tx.availabilityRule.deleteMany({ where: { teacherId } });
      await tx.availabilityRule.createMany({
        data: rules.map((r) => ({
          organizationId: member.organizationId,
          teacherId,
          weekday: r.weekday,
          startLocal: fromLocalTime(r.startLocal),
          endLocal: fromLocalTime(r.endLocal),
        })),
      });
      await emitEvent(tx, member.organizationId, "availability.updated", {
        teacherId,
        rules: rules.length,
      });
    },
    { client, userId: member.actor.userId },
  );
}

/** Agrega un bloqueo (vacaciones, trámite) o horas extra puntuales. */
export async function addException(
  member: SchedulingMember,
  teacherId: string,
  input: AvailabilityExceptionInput & { reason?: string },
  { client }: Options = {},
): Promise<string> {
  assertCan(member, "availability.edit", teacherId);
  if (input.endsAt <= input.startsAt) throw new SchedulingError("invalid_range");
  return withOrg(
    member.organizationId,
    async (tx) => {
      await findTeacher(tx, teacherId);
      const created = await tx.availabilityException.create({
        data: {
          organizationId: member.organizationId,
          teacherId,
          kind: input.kind,
          startsAt: input.startsAt,
          endsAt: input.endsAt,
          reason: input.reason?.trim() || null,
        },
      });
      await emitEvent(tx, member.organizationId, "availability.updated", { teacherId });
      return created.id;
    },
    { client, userId: member.actor.userId },
  );
}

export async function removeException(
  member: SchedulingMember,
  exceptionId: string,
  { client }: Options = {},
): Promise<void> {
  await withOrg(
    member.organizationId,
    async (tx) => {
      const exception = await tx.availabilityException.findUnique({ where: { id: exceptionId } });
      if (!exception) throw new SchedulingError("not_found");
      assertCan(member, "availability.edit", exception.teacherId);
      await tx.availabilityException.delete({ where: { id: exceptionId } });
      await emitEvent(tx, member.organizationId, "availability.updated", {
        teacherId: exception.teacherId,
      });
    },
    { client, userId: member.actor.userId },
  );
}

/**
 * Horarios libres de un profe entre `from` y `to`. Lo ocupado son sus clases
 * vigentes y los horarios retenidos que aún no vencen.
 */
export async function listFreeSlots(
  member: SchedulingMember,
  input: { teacherId: string; from: Date; to: Date; durationMinutes: number; stepMinutes?: number },
  { client, now = new Date() }: Options = {},
): Promise<Interval[]> {
  const { teacherId, from, to, durationMinutes, stepMinutes = 30 } = input;
  return withOrg(
    member.organizationId,
    async (tx) => {
      await findTeacher(tx, teacherId);
      const range = { startsAt: { lt: to }, endsAt: { gt: from } };
      const rules = await tx.availabilityRule.findMany({ where: { teacherId } });
      const exceptions = await tx.availabilityException.findMany({
        where: { teacherId, ...range },
      });
      const lessons = await tx.lesson.findMany({
        where: { teacherId, status: { in: ["scheduled", "completed"] }, ...range },
        select: { startsAt: true, endsAt: true },
      });
      const holds = await tx.slotHold.findMany({
        where: { teacherId, status: "active", expiresAt: { gt: now }, ...range },
        select: { startsAt: true, endsAt: true },
      });
      const holidays = await tx.holiday.findMany({
        where: { date: { gte: new Date(from.getTime() - 86_400_000), lte: to } },
      });

      const ruleInputs: AvailabilityRuleInput[] = rules.map((r) => ({
        weekday: r.weekday,
        startLocal: toLocalTime(r.startLocal),
        endLocal: toLocalTime(r.endLocal),
        validFrom: toIsoDate(r.validFrom),
        validUntil: toIsoDate(r.validUntil),
      }));
      return freeSlots({
        rules: ruleInputs,
        exceptions: exceptions.map((e) => ({
          kind: e.kind,
          startsAt: e.startsAt,
          endsAt: e.endsAt,
        })),
        busy: [...lessons, ...holds],
        holidays: holidays.map((h) => h.date.toISOString().slice(0, 10)),
        from,
        to,
        durationMinutes,
        stepMinutes,
        now,
      });
    },
    { client, userId: member.actor.userId },
  );
}
