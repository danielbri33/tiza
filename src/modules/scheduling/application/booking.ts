import type { PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import { localDateKey } from "@/lib/format";
import { emitEvent } from "@/lib/outbox";
import { isExclusionViolation } from "@/lib/pg-error";
import { recordSingleClassCharge } from "@/modules/billing/application/sales";
import { can } from "@/modules/identity/domain/permissions";

import {
  holdExpiresAt,
  type PackageCandidate,
  pickPackage,
  remainingMinutes,
} from "../domain/booking";
import { localToUtc } from "../domain/availability";
import { freeSlotsIn } from "./availability";
import { SchedulingError, type SchedulingMember } from "./common";
import { loadSettings } from "./settings";

type Options = { client?: PrismaClient; now?: Date };

/** Duraciones que se ofrecen para una clase puntual. */
export const BOOKING_DURATIONS = [60, 90] as const;

function run<T>(member: SchedulingMember, fn: (tx: Tx) => Promise<T>, client?: PrismaClient) {
  return withOrg(member.organizationId, fn, { client, userId: member.actor.userId });
}

function assertCanBook(member: SchedulingMember, studentId: string, teacherId?: string) {
  if (!can(member.actor, "booking.manage", { studentId, teacherId })) {
    throw new SchedulingError("forbidden");
  }
}

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

async function loadPackages(tx: Tx, studentId: string): Promise<PackageCandidate[]> {
  const packages = await tx.package.findMany({
    where: { studentId },
    include: { lessons: { select: { status: true, startsAt: true, endsAt: true } } },
  });
  return packages.map((p) => ({
    id: p.id,
    teacherId: p.teacherId,
    creditsMinutesTotal: p.creditsMinutesTotal,
    expiresOn: isoDate(p.expiresOn),
    lessons: p.lessons,
  }));
}

// ── Lectura ─────────────────────────────────────────────────────────

/** Alumnos por los que esta persona puede reservar, más profes y asignaturas. */
export async function bookingOptions(member: SchedulingMember, { client }: Options = {}) {
  return run(
    member,
    async (tx) => {
      const students = await tx.student.findMany({
        select: { id: true, user: { select: { name: true } } },
      });
      const teachers = await tx.teacher.findMany({
        select: { id: true, displayName: true },
        orderBy: { displayName: "asc" },
      });
      const subjects = await tx.subject.findMany({
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      });
      return {
        students: students
          .filter((s) => can(member.actor, "booking.manage", { studentId: s.id }))
          .map((s) => ({ id: s.id, name: s.user.name }))
          .sort((a, b) => a.name.localeCompare(b.name, "es")),
        teachers: teachers.map((t) => ({ id: t.id, name: t.displayName })),
        subjects,
      };
    },
    client,
  );
}

export type PackageBalance = {
  id: string;
  planName: string;
  teacherName: string | null;
  remainingMinutes: number;
  expiresOn: string;
};

/** Paquetes vigentes del alumno con los minutos que le quedan. */
export async function packageBalances(
  member: SchedulingMember,
  studentId: string,
  { client, now = new Date() }: Options = {},
): Promise<PackageBalance[]> {
  if (!can(member.actor, "booking.manage", { studentId })) throw new SchedulingError("forbidden");
  return run(
    member,
    async (tx) => {
      const today = localDateKey(now);
      const packages = await tx.package.findMany({
        where: { studentId },
        include: {
          lessons: { select: { status: true, startsAt: true, endsAt: true } },
          plan: { select: { name: true } },
          teacher: { select: { displayName: true } },
        },
        orderBy: { expiresOn: "asc" },
      });
      return packages
        .map((p) => ({
          id: p.id,
          planName: p.plan.name,
          teacherName: p.teacher?.displayName ?? null,
          remainingMinutes: remainingMinutes({
            id: p.id,
            teacherId: p.teacherId,
            creditsMinutesTotal: p.creditsMinutesTotal,
            expiresOn: isoDate(p.expiresOn),
            lessons: p.lessons,
          }),
          expiresOn: isoDate(p.expiresOn),
        }))
        .filter((p) => p.expiresOn >= today && p.remainingMinutes > 0);
    },
    client,
  );
}

// ── Escritura ───────────────────────────────────────────────────────

export type HoldInput = {
  teacherId: string;
  studentId: string;
  startsAt: Date;
  durationMinutes: number;
};

export type Hold = { id: string; startsAt: Date; endsAt: Date; expiresAt: Date };

/**
 * Retiene un horario libre por los minutos del espacio (10 por defecto). La restricción EXCLUDE de
 * slot_holds garantiza que dos personas no retengan el mismo horario:
 * si llegan a la vez, la segunda recibe `slot_taken`.
 */
export async function holdSlot(
  member: SchedulingMember,
  input: HoldInput,
  { client, now = new Date() }: Options = {},
): Promise<Hold> {
  assertCanBook(member, input.studentId, input.teacherId);
  const startsAt = input.startsAt;
  const endsAt = new Date(startsAt.getTime() + input.durationMinutes * 60_000);

  try {
    return await run(
      member,
      async (tx) => {
        // Las retenciones vencidas dejan de bloquear (la restricción solo mira las activas).
        await tx.slotHold.updateMany({
          where: { teacherId: input.teacherId, status: "active", expiresAt: { lte: now } },
          data: { status: "expired" },
        });
        // Una retención activa por alumno: si elige otro horario, suelta el anterior.
        await tx.slotHold.updateMany({
          where: { studentId: input.studentId, status: "active" },
          data: { status: "released" },
        });

        // El horario tiene que estar libre según la disponibilidad del profe.
        const day = localDateKey(startsAt);
        const next = new Date(`${day}T12:00:00Z`);
        next.setUTCDate(next.getUTCDate() + 1);
        const free = await freeSlotsIn(
          tx,
          {
            teacherId: input.teacherId,
            from: localToUtc(day, "00:00"),
            to: localToUtc(isoDate(next), "00:00"),
            durationMinutes: input.durationMinutes,
          },
          now,
        );
        if (!free.some((s) => s.startsAt.getTime() === startsAt.getTime())) {
          throw new SchedulingError("slot_unavailable");
        }

        const { slotHoldMinutes } = await loadSettings(tx, member.organizationId);
        const hold = await tx.slotHold.create({
          data: {
            organizationId: member.organizationId,
            teacherId: input.teacherId,
            studentId: input.studentId,
            startsAt,
            endsAt,
            expiresAt: holdExpiresAt(now, slotHoldMinutes),
          },
        });
        return { id: hold.id, startsAt, endsAt, expiresAt: hold.expiresAt };
      },
      client,
    );
  } catch (error) {
    if (isExclusionViolation(error)) throw new SchedulingError("slot_taken");
    throw error;
  }
}

/** Suelta una retención (la persona eligió no reservar). Idempotente. */
export async function releaseHold(
  member: SchedulingMember,
  holdId: string,
  { client }: Options = {},
): Promise<void> {
  await run(
    member,
    async (tx) => {
      const hold = await tx.slotHold.findUnique({ where: { id: holdId } });
      if (!hold) throw new SchedulingError("not_found");
      assertCanBook(member, hold.studentId, hold.teacherId);
      if (hold.status === "active") {
        await tx.slotHold.update({ where: { id: holdId }, data: { status: "released" } });
      }
    },
    client,
  );
}

export type ConfirmInput = {
  holdId: string;
  subjectId: string;
  modality: "in_person" | "online";
  /** "package" descuenta minutos; "single" genera el cargo de clase suelta. */
  payWith?: "package" | "single";
};

export type ConfirmResult = {
  lessonId: string;
  packageId: string | null;
  /** Solo en clase suelta: el cargo que se generó. */
  chargeId: string | null;
};

/**
 * Confirma una retención. Con paquete descuenta sus minutos; como clase suelta
 * genera el cargo (solo la academia: la familia la paga en línea antes).
 * Crea la clase, su asistente, el historial, el cargo y el evento del outbox
 * en la misma transacción.
 */
export async function confirmBooking(
  member: SchedulingMember,
  input: ConfirmInput,
  { client, now = new Date() }: Options = {},
): Promise<ConfirmResult> {
  const payWith = input.payWith ?? "package";
  if (payWith === "single" && !can(member.actor, "billing.record")) {
    throw new SchedulingError("forbidden");
  }
  try {
    return await run(
      member,
      async (tx) => {
        // Bloquea la retención: dos "confirmar" seguidos no crean dos clases.
        await tx.$queryRaw`SELECT id FROM slot_holds WHERE id = ${input.holdId}::uuid FOR UPDATE`;
        const hold = await tx.slotHold.findUnique({ where: { id: input.holdId } });
        if (!hold) throw new SchedulingError("not_found");
        assertCanBook(member, hold.studentId, hold.teacherId);
        if (hold.status !== "active" || hold.expiresAt <= now) {
          throw new SchedulingError("hold_expired");
        }

        const subject = await tx.subject.findUnique({ where: { id: input.subjectId } });
        if (!subject) throw new SchedulingError("not_found");

        const minutes = Math.round((hold.endsAt.getTime() - hold.startsAt.getTime()) / 60_000);
        let packageId: string | null = null;
        if (payWith === "package") {
          // Bloquea los paquetes del alumno: dos reservas a la vez no gastan el mismo crédito.
          await tx.$queryRaw`SELECT id FROM packages WHERE student_id = ${hold.studentId}::uuid FOR UPDATE`;
          const pkg = pickPackage(await loadPackages(tx, hold.studentId), {
            teacherId: hold.teacherId,
            localDate: localDateKey(hold.startsAt),
            minutes,
          });
          if (!pkg) throw new SchedulingError("no_credits");
          packageId = pkg.id;
        }

        // La retención se cierra antes de crear la clase: si no, la clase
        // chocaría con su propia retención en la restricción EXCLUDE.
        await tx.slotHold.update({ where: { id: hold.id }, data: { status: "confirmed" } });
        const lesson = await tx.lesson.create({
          data: {
            organizationId: member.organizationId,
            teacherId: hold.teacherId,
            subjectId: subject.id,
            packageId,
            startsAt: hold.startsAt,
            endsAt: hold.endsAt,
            modality: input.modality,
            source: "booking",
          },
        });
        await tx.lessonAttendee.create({
          data: {
            organizationId: member.organizationId,
            lessonId: lesson.id,
            studentId: hold.studentId,
          },
        });
        await tx.lessonEvent.create({
          data: {
            organizationId: member.organizationId,
            lessonId: lesson.id,
            type: "created",
            actorId: member.actor.userId,
            data: { source: "booking", holdId: hold.id, packageId, payWith },
          },
        });
        const charge =
          payWith === "single"
            ? await recordSingleClassCharge(tx, {
                organizationId: member.organizationId,
                studentId: hold.studentId,
                lessonId: lesson.id,
                startsAt: hold.startsAt,
                durationMinutes: minutes,
                now,
              })
            : null;
        await emitEvent(tx, member.organizationId, "lesson.booked", {
          lessonId: lesson.id,
          studentId: hold.studentId,
          teacherId: hold.teacherId,
          packageId,
          chargeId: charge?.chargeId ?? null,
        });
        return { lessonId: lesson.id, packageId, chargeId: charge?.chargeId ?? null };
      },
      client,
    );
  } catch (error) {
    if (isExclusionViolation(error)) throw new SchedulingError("slot_taken");
    throw error;
  }
}
