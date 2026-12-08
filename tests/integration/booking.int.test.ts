import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { loadMember } from "@/modules/identity/application/membership";
import { listFreeSlots } from "@/modules/scheduling/application/availability";
import {
  confirmBooking,
  holdSlot,
  packageBalances,
  releaseHold,
} from "@/modules/scheduling/application/booking";
import type { SchedulingMember } from "@/modules/scheduling/application/common";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbre = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);
const ownerId = inCumbre(seed.memberships).find((m) => m.role === "owner")!.user_id;
const teacher = inCumbre(seed.teachers).find((t) => t.id.startsWith("1558db6b"))!;
const packagePlan = inCumbre(seed.plans).find((p) => p.kind === "package")!;

// Apoderada con un pupilo; otro alumno que no es suyo.
const link = seed.student_guardians.find((sg) =>
  inCumbre(seed.students).some((s) => s.id === sg.student_id),
)!;
const guardianUserId = seed.guardians.find((g) => g.id === link.guardian_id)!.user_id;
const pupilId = link.student_id;

const [studentB, studentC, studentD] = inCumbre(seed.students).filter((s) => s.id !== pupilId);

// "Ahora" fijo: lunes 11 de enero de 2027. Las clases se reservan la semana del 18
// (el 11 lo usa constraints.int.test.ts).
const NOW = new Date("2027-01-11T15:00:00Z");
const WEEK = { from: new Date("2027-01-18T03:00:00Z"), to: new Date("2027-01-24T03:00:00Z") };
const minutes = (n: number) => n * 60_000;

describe("Reserva puntual", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let owner: SchedulingMember;
  let guardian: SchedulingMember;

  /** Paquete de prueba para el profe del test. */
  const givePackage = (studentId: string, creditsMinutesTotal: number) =>
    admin.package.create({
      data: {
        organizationId: CUMBRE,
        studentId,
        planId: packagePlan.id,
        teacherId: teacher.id,
        purchasedOn: new Date("2027-01-01T00:00:00Z"),
        creditsMinutesTotal,
        expiresOn: new Date("2027-03-31T00:00:00Z"),
      },
    });

  /** Horarios libres de la semana (antes de reservar nada); cada test usa los suyos. */
  let slots: Date[] = [];
  const freeAt = (index: number) => slots[index]!;
  const isFree = async (startsAt: Date) => {
    const free = await listFreeSlots(
      owner,
      { teacherId: teacher.id, ...WEEK, durationMinutes: 60, stepMinutes: 60 },
      { client: app, now: NOW },
    );
    return free.some((s) => s.startsAt.getTime() === startsAt.getTime());
  };

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    owner = { organizationId: CUMBRE, actor: (await loadMember(ownerId, CUMBRE, app))!.actor };
    guardian = {
      organizationId: CUMBRE,
      actor: (await loadMember(guardianUserId, CUMBRE, app))!.actor,
    };
    await givePackage(pupilId, 120);
    const free = await listFreeSlots(
      owner,
      { teacherId: teacher.id, ...WEEK, durationMinutes: 60, stepMinutes: 60 },
      { client: app, now: NOW },
    );
    slots = free.map((s) => s.startsAt);
    expect(slots.length).toBeGreaterThanOrEqual(8);
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("retener y confirmar crea la clase y descuenta del paquete", async () => {
    const startsAt = freeAt(0);
    const hold = await holdSlot(
      guardian,
      { teacherId: teacher.id, studentId: pupilId, startsAt, durationMinutes: 60 },
      { client: app, now: NOW },
    );
    expect(hold.expiresAt).toEqual(new Date(NOW.getTime() + minutes(10)));

    // Mientras está retenido, el horario no aparece libre.
    expect(await isFree(startsAt)).toBe(false);

    const before = await packageBalances(guardian, pupilId, { client: app, now: NOW });
    const { lessonId } = await confirmBooking(
      guardian,
      { holdId: hold.id, subjectId: inCumbre(seed.subjects)[0]!.id, modality: "online" },
      { client: app, now: new Date(NOW.getTime() + minutes(5)) },
    );
    const after = await packageBalances(guardian, pupilId, { client: app, now: NOW });
    const total = (list: typeof before) => list.reduce((sum, p) => sum + p.remainingMinutes, 0);
    expect(total(before) - total(after)).toBe(60);

    const lesson = await admin.lesson.findUniqueOrThrow({
      where: { id: lessonId },
      include: { attendees: true, events: true },
    });
    expect(lesson).toMatchObject({ source: "booking", status: "scheduled", startsAt });
    expect(lesson.attendees.map((a) => a.studentId)).toEqual([pupilId]);
    expect(lesson.events.map((e) => e.type)).toEqual(["created"]);
    expect(await admin.slotHold.findUnique({ where: { id: hold.id } })).toMatchObject({
      status: "confirmed",
    });
    const outbox = await admin.outboxEvent.findMany({ where: { type: "lesson.booked" } });
    expect(outbox.some((e) => (e.payload as { lessonId?: string }).lessonId === lessonId)).toBe(
      true,
    );
  });

  it("dos reservas simultáneas del mismo horario: solo una gana", async () => {
    const startsAt = freeAt(1);
    const results = await Promise.allSettled(
      [studentB!, studentC!].map((s) =>
        holdSlot(
          owner,
          { teacherId: teacher.id, studentId: s.id, startsAt, durationMinutes: 60 },
          { client: app, now: NOW },
        ),
      ),
    );
    const won = results.filter((r) => r.status === "fulfilled");
    const lost = results.filter((r) => r.status === "rejected");
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(1);
    // Si llegan a la vez la frena la restricción EXCLUDE; si una ya terminó, la revisión de disponibilidad.
    expect(["slot_taken", "slot_unavailable"]).toContain(
      (lost[0] as PromiseRejectedResult).reason.code,
    );
    const active = await admin.slotHold.count({
      where: { teacherId: teacher.id, startsAt, status: "active" },
    });
    expect(active).toBe(1);
  });

  it("pasados los 10 minutos el horario se libera y la retención ya no se confirma", async () => {
    const startsAt = freeAt(2);
    const first = await holdSlot(
      owner,
      { teacherId: teacher.id, studentId: studentD!.id, startsAt, durationMinutes: 60 },
      { client: app, now: NOW },
    );
    const later = new Date(NOW.getTime() + minutes(11));
    const second = await holdSlot(
      owner,
      { teacherId: teacher.id, studentId: studentB!.id, startsAt, durationMinutes: 60 },
      { client: app, now: later },
    );
    expect(second.id).not.toBe(first.id);
    expect(await admin.slotHold.findUnique({ where: { id: first.id } })).toMatchObject({
      status: "expired",
    });
    await expect(
      confirmBooking(
        owner,
        { holdId: first.id, subjectId: inCumbre(seed.subjects)[0]!.id, modality: "in_person" },
        { client: app, now: later },
      ),
    ).rejects.toMatchObject({ code: "hold_expired" });
  });

  it("sin paquete vigente no se confirma", async () => {
    const startsAt = freeAt(3);
    const hold = await holdSlot(
      owner,
      { teacherId: teacher.id, studentId: studentC!.id, startsAt, durationMinutes: 60 },
      { client: app, now: NOW },
    );
    await expect(
      confirmBooking(
        owner,
        { holdId: hold.id, subjectId: inCumbre(seed.subjects)[0]!.id, modality: "in_person" },
        { client: app, now: NOW },
      ),
    ).rejects.toMatchObject({ code: "no_credits" });
  });

  it("dos confirmaciones a la vez no gastan el mismo crédito", async () => {
    await givePackage(studentD!.id, 60);
    // Dos horarios distintos (sin la retención activa de D, que se suelta al pedir otra).
    const [a, b] = [freeAt(4), freeAt(5)];
    const holdA = await holdSlot(
      owner,
      { teacherId: teacher.id, studentId: studentD!.id, startsAt: a, durationMinutes: 60 },
      { client: app, now: NOW },
    );
    // Otra retención para el mismo alumno se crea directo (simula dos pestañas).
    const holdB = await admin.slotHold.create({
      data: {
        organizationId: CUMBRE,
        teacherId: teacher.id,
        studentId: studentD!.id,
        startsAt: b,
        endsAt: new Date(b.getTime() + minutes(60)),
        expiresAt: new Date(NOW.getTime() + minutes(10)),
      },
    });
    const subjectId = inCumbre(seed.subjects)[0]!.id;
    const results = await Promise.allSettled(
      [holdA.id, holdB.id].map((holdId) =>
        confirmBooking(owner, { holdId, subjectId, modality: "online" }, { client: app, now: NOW }),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason.code).toBe("no_credits");
  });

  it("un horario fuera de la disponibilidad no se retiene", async () => {
    await expect(
      holdSlot(
        owner,
        {
          teacherId: teacher.id,
          studentId: studentB!.id,
          startsAt: new Date("2027-01-19T06:00:00Z"),
          durationMinutes: 60,
        },
        { client: app, now: NOW },
      ),
    ).rejects.toMatchObject({ code: "slot_unavailable" });
  });

  it("la apoderada no reserva para un alumno que no es suyo", async () => {
    const startsAt = freeAt(6);
    await expect(
      holdSlot(
        guardian,
        { teacherId: teacher.id, studentId: studentB!.id, startsAt, durationMinutes: 60 },
        { client: app, now: NOW },
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("soltar la retención deja el horario libre otra vez", async () => {
    const startsAt = freeAt(7);
    const hold = await holdSlot(
      guardian,
      { teacherId: teacher.id, studentId: pupilId, startsAt, durationMinutes: 60 },
      { client: app, now: NOW },
    );
    await releaseHold(guardian, hold.id, { client: app });
    await releaseHold(guardian, hold.id, { client: app }); // idempotente
    expect(await isFree(startsAt)).toBe(true);
  });
});
