import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { loadMember } from "@/modules/identity/application/membership";
import {
  lessonNoteFor,
  recentNotesForFamily,
  saveLessonNote,
} from "@/modules/tracking/application/notes";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inCumbreSeed = <T extends { organization_id: string }>(rows: T[]) =>
  rows.filter((r) => r.organization_id === CUMBRE);
const memberships = inCumbreSeed(seed.memberships);
const ownerId = memberships.find((m) => m.role === "owner")!.user_id;
const adminId = memberships.find(
  (m) => m.role === "admin" && memberships.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;
const teachers = inCumbreSeed(seed.teachers);
const diego = teachers.find((t) => t.id.startsWith("1558db6b"))!;
const valentina = teachers.find((t) => t.id.startsWith("5082ec35"))!;
const diegoGroup = seed.groups.find((g) => g.teacher_id === diego.id)!;
const cumbreStudents = new Set(inCumbreSeed(seed.students).map((s) => s.id));
const link = seed.student_guardians.find((sg) => cumbreStudents.has(sg.student_id))!;
const guardianUserId = seed.guardians.find((g) => g.id === link.guardian_id)!.user_id;
const otherLink = seed.student_guardians.find(
  (sg) =>
    cumbreStudents.has(sg.student_id) &&
    sg.guardian_id !== link.guardian_id &&
    sg.student_id !== link.student_id,
)!;
const otherGuardianUserId = seed.guardians.find((g) => g.id === otherLink.guardian_id)!.user_id;

// Octubre de 2028: ningún otro archivo usa ese mes.
const NOW = new Date("2028-10-20T15:00:00Z");
const at = (day: number) => new Date(Date.UTC(2028, 9, day, 20));

describe("Notas por clase", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  const ids: Record<string, string> = {};
  const as = async (userId: string) => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });
  const note = (lessonId: string, over: Record<string, unknown> = {}) => ({
    lessonId,
    topic: "Comprensión lectora: inferencias",
    summary: "Leímos dos textos y practicamos inferencias.",
    publicNotes: "Repasar el texto 2 en casa.",
    privateNotes: "Le costó concentrarse; conversar con el apoderado.",
    visibleToFamily: true,
    ...over,
  });

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    const lesson = (day: number, status: "completed" | "scheduled" | "cancelled_by_teacher") =>
      admin.lesson.create({
        data: {
          organizationId: CUMBRE,
          teacherId: diego.id,
          subjectId: diegoGroup.subject_id,
          groupId: diegoGroup.id,
          startsAt: at(day),
          endsAt: new Date(at(day).getTime() + 90 * 60_000),
          modality: "in_person",
          source: "recurring",
          status,
          attendees: { create: [{ organizationId: CUMBRE, studentId: link.student_id }] },
        },
      });
    ids.past = (await lesson(10, "completed")).id;
    ids.hidden = (await lesson(12, "completed")).id;
    ids.future = (await lesson(27, "scheduled")).id;
    ids.cancelled = (await lesson(17, "cancelled_by_teacher")).id;
  });

  afterAll(async () => {
    await app.$disconnect();
    await admin.$disconnect();
  });

  it("el profe de la clase guarda la nota y al editarla no se duplica", async () => {
    const member = await as(diego.user_id);
    await saveLessonNote(member, note(ids.past!), { client: app, now: NOW });
    const later = new Date(NOW.getTime() + 60_000);
    await saveLessonNote(member, note(ids.past!, { summary: "Resumen corregido." }), {
      client: app,
      now: later,
    });
    const rows = await admin.lessonNote.findMany({ where: { lessonId: ids.past } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      summary: "Resumen corregido.",
      authorId: diego.user_id,
      visibility: "guardians_and_students",
      updatedAt: later,
    });
  });

  it("no hay nota para clases futuras ni canceladas", async () => {
    const member = await as(diego.user_id);
    await expect(
      saveLessonNote(member, note(ids.future!), { client: app, now: NOW }),
    ).rejects.toMatchObject({ code: "lesson_not_started" });
    await expect(
      saveLessonNote(member, note(ids.cancelled!), { client: app, now: NOW }),
    ).rejects.toMatchObject({ code: "lesson_cancelled" });
  });

  it("valida tema y resumen", async () => {
    const member = await as(diego.user_id);
    await expect(
      saveLessonNote(member, note(ids.past!, { topic: " a " }), { client: app, now: NOW }),
    ).rejects.toMatchObject({ code: "invalid_note" });
    await expect(
      saveLessonNote(member, note(ids.past!, { summary: "" }), { client: app, now: NOW }),
    ).rejects.toMatchObject({ code: "invalid_note" });
  });

  it("otro profe no la ve ni la escribe; el admin la ve pero no escribe; la dueña sí", async () => {
    const other = await as(valentina.user_id);
    await expect(
      saveLessonNote(other, note(ids.past!), { client: app, now: NOW }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(lessonNoteFor(other, ids.past!, { client: app })).rejects.toMatchObject({
      code: "not_found",
    });

    const adminMember = await as(adminId);
    await expect(
      saveLessonNote(adminMember, note(ids.past!), { client: app, now: NOW }),
    ).rejects.toMatchObject({ code: "forbidden" });
    const seen = await lessonNoteFor(adminMember, ids.past!, { client: app });
    expect(seen.canEdit).toBe(false);
    expect(seen.note?.privateNotes).toContain("concentrarse");

    await saveLessonNote(
      await as(ownerId),
      note(ids.hidden!, { visibleToFamily: false, topic: "Solo personal" }),
      { client: app, now: NOW },
    );
  });

  it("la familia ve lo público, nunca las observaciones privadas", async () => {
    const family = await as(guardianUserId);
    const view = await lessonNoteFor(family, ids.past!, { client: app });
    expect(view.canEdit).toBe(false);
    expect(view.note).toMatchObject({
      topic: "Comprensión lectora: inferencias",
      summary: "Resumen corregido.",
      publicNotes: "Repasar el texto 2 en casa.",
      privateNotes: null,
    });
  });

  it("una nota solo para el personal no le llega a la familia", async () => {
    const family = await as(guardianUserId);
    expect((await lessonNoteFor(family, ids.hidden!, { client: app })).note).toBeNull();
    const staff = await lessonNoteFor(await as(diego.user_id), ids.hidden!, { client: app });
    expect(staff.note?.topic).toBe("Solo personal");
  });

  it("otra familia no ve la clase", async () => {
    await expect(
      lessonNoteFor(await as(otherGuardianUserId), ids.past!, { client: app }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("las notas recientes de la familia traen solo las visibles", async () => {
    const notes = await recentNotesForFamily(await as(guardianUserId), {
      client: app,
      now: NOW,
    });
    const lessonIds = notes.map((n) => n.lessonId);
    expect(lessonIds).toContain(ids.past);
    expect(lessonIds).not.toContain(ids.hidden);
    expect(notes.every((n) => !("privateNotes" in n))).toBe(true);
  });
});
