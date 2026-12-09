import type { Prisma } from "@/generated/prisma/client";
import { type PrismaClient } from "@/generated/prisma/client";
import { auditLog } from "@/lib/audit";
import { type Tx, withOrg } from "@/lib/db";
import { localDateKey } from "@/lib/format";
import { emitEvent } from "@/lib/outbox";
import { can } from "@/modules/identity/domain/permissions";

import { localToUtc } from "../domain/availability";
import { generateLessons, type WeeklySlot, type YearMonth } from "../domain/generate-lessons";
import { overlaps } from "../domain/intervals";
import { initialMeeting } from "./meeting-links";
import { SchedulingError, type SchedulingMember } from "./common";

type Options = { client?: PrismaClient; now?: Date };

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const dateColumn = (iso: string) => new Date(`${iso}T00:00:00Z`);

function assertManage(member: SchedulingMember) {
  if (!can(member.actor, "group.manage")) throw new SchedulingError("forbidden");
}

function run<T>(member: SchedulingMember, fn: (tx: Tx) => Promise<T>, client?: PrismaClient) {
  return withOrg(member.organizationId, fn, { client, userId: member.actor.userId });
}

// ── Lectura ─────────────────────────────────────────────────────────

export type GroupSummary = {
  id: string;
  name: string;
  teacherName: string;
  subjectName: string;
  capacity: number;
  enrolled: number;
  durationMinutes: number;
  modality: "in_person" | "online";
  weeklySlots: WeeklySlot[];
  validFrom: string;
  validUntil: string | null;
};

export const weeklySlots = (value: Prisma.JsonValue): WeeklySlot[] =>
  Array.isArray(value)
    ? value.flatMap((v) =>
        v &&
        typeof v === "object" &&
        !Array.isArray(v) &&
        typeof v.weekday === "number" &&
        typeof v.start_local === "string"
          ? [{ weekday: v.weekday, startLocal: v.start_local }]
          : [],
      )
    : [];

const groupInclude = {
  teacher: { select: { displayName: true } },
  subject: { select: { name: true } },
  _count: { select: { enrollments: { where: { status: "active" } } } },
} satisfies Prisma.GroupInclude;

function toSummary(g: Prisma.GroupGetPayload<{ include: typeof groupInclude }>): GroupSummary {
  return {
    id: g.id,
    name: g.name,
    teacherName: g.teacher.displayName,
    subjectName: g.subject.name,
    capacity: g.capacity,
    enrolled: g._count.enrollments,
    durationMinutes: g.durationMinutes,
    modality: g.modality,
    weeklySlots: weeklySlots(g.weeklySlots),
    validFrom: isoDate(g.validFrom),
    validUntil: g.validUntil ? isoDate(g.validUntil) : null,
  };
}

export async function listGroups(member: SchedulingMember, { client }: Options = {}) {
  assertManage(member);
  const groups = await run(
    member,
    (tx) => tx.group.findMany({ include: groupInclude, orderBy: { name: "asc" } }),
    client,
  );
  return groups.map(toSummary);
}

export type GroupDetail = GroupSummary & {
  enrollments: {
    id: string;
    studentId: string;
    studentName: string;
    planName: string;
    startsOn: string;
  }[];
  upcoming: { id: string; startsAt: Date; endsAt: Date; attendees: number; status: string }[];
};

export async function getGroup(
  member: SchedulingMember,
  groupId: string,
  { client, now = new Date() }: Options = {},
): Promise<GroupDetail> {
  assertManage(member);
  return run(
    member,
    async (tx) => {
      const group = await tx.group.findUnique({ where: { id: groupId }, include: groupInclude });
      if (!group) throw new SchedulingError("not_found");
      const enrollments = await tx.enrollment.findMany({
        where: { groupId, status: "active" },
        include: {
          student: { select: { user: { select: { name: true } } } },
          plan: { select: { name: true } },
        },
      });
      const upcoming = await tx.lesson.findMany({
        where: { groupId, startsAt: { gte: now } },
        orderBy: { startsAt: "asc" },
        take: 12,
        include: { _count: { select: { attendees: true } } },
      });
      return {
        ...toSummary(group),
        enrollments: enrollments
          .map((e) => ({
            id: e.id,
            studentId: e.studentId,
            studentName: e.student.user.name,
            planName: e.plan.name,
            startsOn: isoDate(e.startsOn),
          }))
          .sort((a, b) => a.studentName.localeCompare(b.studentName, "es")),
        upcoming: upcoming.map((l) => ({
          id: l.id,
          startsAt: l.startsAt,
          endsAt: l.endsAt,
          attendees: l._count.attendees,
          status: l.status,
        })),
      };
    },
    client,
  );
}

/** Profes, asignaturas, alumnos y planes mensuales para los formularios. */
export async function groupFormOptions(member: SchedulingMember, { client }: Options = {}) {
  assertManage(member);
  return run(
    member,
    async (tx) => {
      const teachers = await tx.teacher.findMany({
        select: { id: true, displayName: true },
        orderBy: { displayName: "asc" },
      });
      const subjects = await tx.subject.findMany({
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      });
      const students = await tx.student.findMany({
        select: { id: true, user: { select: { name: true } } },
      });
      const plans = await tx.plan.findMany({
        where: { kind: "monthly" },
        select: { id: true, name: true },
      });
      return {
        teachers,
        subjects,
        students: students
          .map((s) => ({ id: s.id, name: s.user.name }))
          .sort((a, b) => a.name.localeCompare(b.name, "es")),
        plans,
      };
    },
    client,
  );
}

// ── Escritura ───────────────────────────────────────────────────────

export type CreateGroupInput = {
  name: string;
  teacherId: string;
  subjectId: string;
  capacity: number;
  durationMinutes: number;
  modality: "in_person" | "online";
  weeklySlots: WeeklySlot[];
  validFrom: string;
  validUntil: string | null;
};

export async function createGroup(
  member: SchedulingMember,
  input: CreateGroupInput,
  { client }: Options = {},
): Promise<string> {
  assertManage(member);
  if (input.validUntil && input.validUntil < input.validFrom)
    throw new SchedulingError("invalid_range");
  return run(
    member,
    async (tx) => {
      const [teacher, subject] = [
        await tx.teacher.findUnique({ where: { id: input.teacherId } }),
        await tx.subject.findUnique({ where: { id: input.subjectId } }),
      ];
      if (!teacher || !subject) throw new SchedulingError("not_found");
      const duplicate = await tx.group.findFirst({ where: { name: input.name.trim() } });
      if (duplicate) throw new SchedulingError("name_taken");

      const group = await tx.group.create({
        data: {
          organizationId: member.organizationId,
          name: input.name.trim(),
          teacherId: input.teacherId,
          subjectId: input.subjectId,
          capacity: input.capacity,
          durationMinutes: input.durationMinutes,
          modality: input.modality,
          // Mismo formato que el seed: [{ weekday, start_local }].
          weeklySlots: input.weeklySlots.map((s) => ({
            weekday: s.weekday,
            start_local: s.startLocal,
          })),
          validFrom: dateColumn(input.validFrom),
          validUntil: input.validUntil ? dateColumn(input.validUntil) : null,
        },
      });
      await emitEvent(tx, member.organizationId, "group.created", { groupId: group.id });
      return group.id;
    },
    client,
  );
}

/**
 * Inscribe a un alumno con un plan mensual. Respeta el cupo y lo agrega a
 * las clases ya generadas desde su fecha de inicio.
 */
export async function enrollStudent(
  member: SchedulingMember,
  input: { groupId: string; studentId: string; planId: string; startsOn: string },
  { client }: Options = {},
): Promise<string> {
  assertManage(member);
  return run(
    member,
    async (tx) => {
      // Bloquea la fila del grupo: dos inscripciones a la vez no pasan el cupo.
      await tx.$queryRaw`SELECT id FROM groups WHERE id = ${input.groupId}::uuid FOR UPDATE`;
      const group = await tx.group.findUnique({
        where: { id: input.groupId },
        include: groupInclude,
      });
      const student = await tx.student.findUnique({ where: { id: input.studentId } });
      const plan = await tx.plan.findUnique({ where: { id: input.planId } });
      if (!group || !student || !plan) throw new SchedulingError("not_found");
      if (plan.kind !== "monthly") throw new SchedulingError("plan_not_monthly");

      const current = await tx.enrollment.findFirst({
        where: { groupId: group.id, studentId: student.id, status: "active" },
      });
      if (current) throw new SchedulingError("already_enrolled");
      if (group._count.enrollments >= group.capacity) throw new SchedulingError("group_full");

      const enrollment = await tx.enrollment.create({
        data: {
          organizationId: member.organizationId,
          studentId: student.id,
          groupId: group.id,
          planId: plan.id,
          startsOn: dateColumn(input.startsOn),
        },
      });
      const future = await tx.lesson.findMany({
        where: {
          groupId: group.id,
          status: "scheduled",
          startsAt: { gte: localToUtc(input.startsOn, "00:00") },
        },
        select: { id: true },
      });
      await tx.lessonAttendee.createMany({
        data: future.map((l) => ({
          organizationId: member.organizationId,
          lessonId: l.id,
          studentId: student.id,
        })),
        skipDuplicates: true,
      });
      await emitEvent(tx, member.organizationId, "enrollment.created", {
        enrollmentId: enrollment.id,
        groupId: group.id,
        studentId: student.id,
      });
      return enrollment.id;
    },
    client,
  );
}

/** Da de baja una inscripción desde una fecha: sale de las clases siguientes. */
export async function endEnrollment(
  member: SchedulingMember,
  input: { enrollmentId: string; endsOn: string },
  { client }: Options = {},
): Promise<void> {
  assertManage(member);
  await run(
    member,
    async (tx) => {
      const enrollment = await tx.enrollment.findUnique({ where: { id: input.enrollmentId } });
      if (!enrollment || enrollment.status !== "active") throw new SchedulingError("not_found");
      await tx.enrollment.update({
        where: { id: enrollment.id },
        data: { status: "ended", endsOn: dateColumn(input.endsOn) },
      });
      // Sale de las clases que empiezan después de su último día.
      const after = new Date(localToUtc(input.endsOn, "00:00").getTime() + 24 * 3_600_000);
      await tx.lessonAttendee.deleteMany({
        where: {
          studentId: enrollment.studentId,
          attendance: "pending",
          lesson: { groupId: enrollment.groupId, status: "scheduled", startsAt: { gte: after } },
        },
      });
      await auditLog(tx, {
        organizationId: member.organizationId,
        actorId: member.actor.userId,
        action: "enrollment.end",
        entity: "enrollment",
        entityId: enrollment.id,
        after: { endsOn: input.endsOn },
      });
      await emitEvent(tx, member.organizationId, "enrollment.ended", {
        enrollmentId: enrollment.id,
      });
    },
    client,
  );
}

export type GenerateResult = { created: number; skippedExisting: number; conflicts: Date[] };

/**
 * Genera las clases de un grupo para un mes (usa generateLessons).
 * Idempotente: las que ya existen se saltan. Si una choca con otra clase
 * del profe, no se crea y se informa en `conflicts`.
 */
export async function generateMonthLessons(
  member: SchedulingMember,
  groupId: string,
  month: YearMonth,
  { client }: Options = {},
): Promise<GenerateResult> {
  assertManage(member);
  return run(
    member,
    async (tx) => {
      const group = await tx.group.findUnique({
        where: { id: groupId },
        include: { organization: { select: { address: true } } },
      });
      if (!group) throw new SchedulingError("not_found");
      const meeting = await initialMeeting(tx, group.teacherId, group.modality);

      const pad = (n: number) => String(n).padStart(2, "0");
      const first = `${month.year}-${pad(month.month)}-01`;
      const next =
        month.month === 12 ? `${month.year + 1}-01-01` : `${month.year}-${pad(month.month + 1)}-01`;
      const from = localToUtc(first, "00:00");
      const to = localToUtc(next, "00:00");

      const holidays = await tx.holiday.findMany({
        where: { date: { gte: dateColumn(first), lt: dateColumn(next) } },
      });
      const planned = generateLessons(
        {
          weeklySlots: weeklySlots(group.weeklySlots),
          durationMinutes: group.durationMinutes,
          validFrom: isoDate(group.validFrom),
          validUntil: group.validUntil ? isoDate(group.validUntil) : null,
        },
        month,
        holidays.map((h) => isoDate(h.date)),
      );

      const teacherLessons = await tx.lesson.findMany({
        where: {
          teacherId: group.teacherId,
          startsAt: { lt: to },
          endsAt: { gt: from },
          status: { in: ["scheduled", "completed"] },
        },
        select: { groupId: true, startsAt: true, endsAt: true },
      });
      const enrollments = await tx.enrollment.findMany({
        where: { groupId, status: "active" },
        select: { studentId: true, startsOn: true, endsOn: true },
      });

      const result: GenerateResult = { created: 0, skippedExisting: 0, conflicts: [] };
      for (const lesson of planned) {
        const same = teacherLessons.find(
          (l) => l.groupId === groupId && l.startsAt.getTime() === lesson.startsAt.getTime(),
        );
        if (same) {
          result.skippedExisting++;
          continue;
        }
        if (teacherLessons.some((l) => overlaps(l, lesson))) {
          result.conflicts.push(lesson.startsAt);
          continue;
        }
        const created = await tx.lesson.create({
          data: {
            organizationId: member.organizationId,
            teacherId: group.teacherId,
            subjectId: group.subjectId,
            groupId,
            startsAt: lesson.startsAt,
            endsAt: lesson.endsAt,
            modality: group.modality,
            location: group.modality === "in_person" ? group.organization.address : null,
            ...meeting,
            source: "recurring",
          },
        });
        teacherLessons.push({ groupId, ...lesson });
        const day = localDateKey(lesson.startsAt);
        const attendees = enrollments.filter(
          (e) => isoDate(e.startsOn) <= day && (!e.endsOn || isoDate(e.endsOn) >= day),
        );
        await tx.lessonAttendee.createMany({
          data: attendees.map((e) => ({
            organizationId: member.organizationId,
            lessonId: created.id,
            studentId: e.studentId,
          })),
        });
        await tx.lessonEvent.create({
          data: {
            organizationId: member.organizationId,
            lessonId: created.id,
            type: "created",
            actorId: member.actor.userId,
            data: { source: "recurring" },
          },
        });
        result.created++;
      }
      await emitEvent(tx, member.organizationId, "lessons.generated", {
        groupId,
        month: `${month.year}-${pad(month.month)}`,
        created: result.created,
      });
      return result;
    },
    client,
  );
}
