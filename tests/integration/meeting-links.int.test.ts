import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg } from "@/lib/db";
import { loadMember } from "@/modules/identity/application/membership";
import {
  CALENDAR_SCOPE,
  googleAccessToken,
} from "@/modules/integrations/infrastructure/google-calendar";
import type { SchedulingMember } from "@/modules/scheduling/application/common";
import {
  cancelLesson,
  getLesson,
  rescheduleLesson,
} from "@/modules/scheduling/application/lessons";
import {
  ensureMeetingLinks,
  type GoogleProviderFactory,
  initialMeeting,
  saveFixedMeetingUrl,
  setGoogleMeet,
  teacherMeetingSettings,
} from "@/modules/scheduling/application/meeting-links";
import type { VideoProvider } from "@/modules/scheduling/application/video";

import { CUMBRE, connectAndSeed, expectPgError, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const cumbre = seed.memberships.filter((m) => m.organization_id === CUMBRE);
const ownerId = cumbre.find((m) => m.role === "owner")!.user_id;
const subject = seed.subjects.find((s) => s.organization_id === CUMBRE)!;
const link = seed.student_guardians.find((sg) =>
  seed.students.some((s) => s.id === sg.student_id && s.organization_id === CUMBRE),
)!;
const guardianUserId = seed.guardians.find((g) => g.id === link.guardian_id)!.user_id;

// Julio de 2029: ningún otro archivo usa ese mes. Las clases están dentro de 30 días.
const NOW = new Date("2029-07-01T12:00:00Z");
const FIXED = "https://zoom.us/j/111222333";

/** Doble de Google Meet: guarda lo que se le pide. */
function fakeGoogle(options: { failCreate?: boolean } = {}) {
  const calls = { created: [] as string[], moved: [] as string[], cancelled: [] as string[] };
  const provider: VideoProvider = {
    kind: "google_meet",
    async createMeeting(r) {
      if (options.failCreate) throw new Error("Google caído");
      calls.created.push(r.lessonId);
      return {
        url: `https://meet.google.com/${r.lessonId.slice(0, 8)}`,
        eventId: `evt-${r.lessonId}`,
      };
    },
    async moveMeeting(eventId) {
      calls.moved.push(eventId);
    },
    async cancelMeeting(eventId) {
      calls.cancelled.push(eventId);
    },
  };
  const factory: GoogleProviderFactory = async () => provider;
  return { factory, calls };
}

describe("Enlaces de clases online", () => {
  let app: PrismaClient;
  let admin: PrismaClient;

  /** Un profe propio de este archivo (sus ajustes no afectan a otros tests). */
  const newTeacher = async (data: { googleMeetConnected?: boolean; fixedMeetingUrl?: string }) => {
    const user = await admin.user.create({
      data: { name: "Profe online", email: `${randomUUID()}@test.cl` },
    });
    await admin.membership.create({
      data: { organizationId: CUMBRE, userId: user.id, role: "teacher" },
    });
    const teacher = await admin.teacher.create({
      data: {
        organizationId: CUMBRE,
        userId: user.id,
        displayName: "Profe online",
        defaultHourlyRate: 15000,
        ...data,
      },
    });
    return { teacherId: teacher.id, userId: user.id };
  };

  let day = 2;
  const lesson = (
    teacherId: string,
    extra: {
      modality?: "online" | "in_person";
      status?: "scheduled" | "cancelled_by_teacher";
    } = {},
  ) => {
    const startsAt = new Date(`2029-07-${String(day++).padStart(2, "0")}T20:00:00Z`);
    return admin.lesson.create({
      data: {
        organizationId: CUMBRE,
        teacherId,
        subjectId: subject.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 60 * 60_000),
        modality: extra.modality ?? "online",
        status: extra.status ?? "scheduled",
        source: "booking",
        attendees: { create: [{ organizationId: CUMBRE, studentId: link.student_id }] },
      },
    });
  };
  const reload = (id: string) => admin.lesson.findUniqueOrThrow({ where: { id } });
  const as = async (userId: string): Promise<SchedulingMember> => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("al crear la clase, el enlace fijo queda puesto; con Google Meet se completa después", async () => {
    const fixed = await newTeacher({ fixedMeetingUrl: FIXED });
    const google = await newTeacher({ googleMeetConnected: true, fixedMeetingUrl: FIXED });
    const none = await newTeacher({});
    const initial = (teacherId: string, modality: "online" | "in_person" = "online") =>
      withOrg(CUMBRE, (tx) => initialMeeting(tx, teacherId, modality), { client: app });

    expect(await initial(fixed.teacherId)).toEqual({
      meetingUrl: FIXED,
      meetingProvider: "fixed_link",
    });
    expect(await initial(fixed.teacherId, "in_person")).toEqual({});
    expect(await initial(google.teacherId)).toEqual({});
    expect(await initial(none.teacherId)).toEqual({});
  });

  it("pone Google Meet o el enlace fijo, deja sin enlace a quien no tiene, y es idempotente", async () => {
    const google = await newTeacher({ googleMeetConnected: true });
    const fallback = await newTeacher({ googleMeetConnected: true, fixedMeetingUrl: FIXED });
    const none = await newTeacher({});
    const meet = await lesson(google.teacherId);
    const viaFixed = await lesson(fallback.teacherId);
    const missing = await lesson(none.teacherId);
    const inPerson = await lesson(google.teacherId, { modality: "in_person" });
    const cancelled = await lesson(google.teacherId, { status: "cancelled_by_teacher" });

    const ok = fakeGoogle();
    const broken = fakeGoogle({ failCreate: true });
    const factory: GoogleProviderFactory = async (client, userId) =>
      userId === fallback.userId ? broken.factory(client, userId) : ok.factory(client, userId);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});

    const run = () => ensureMeetingLinks(CUMBRE, { client: app, now: NOW, google: factory });
    const first = await run();
    expect(first.google).toBeGreaterThanOrEqual(1);
    expect(first.fixed).toBeGreaterThanOrEqual(1);
    expect(first.missing).toBeGreaterThanOrEqual(1);

    expect(await reload(meet.id)).toMatchObject({
      meetingProvider: "google_meet",
      meetingUrl: `https://meet.google.com/${meet.id.slice(0, 8)}`,
      meetingEventId: `evt-${meet.id}`,
    });
    // Google falló: queda su enlace fijo.
    expect(await reload(viaFixed.id)).toMatchObject({
      meetingProvider: "fixed_link",
      meetingUrl: FIXED,
      meetingEventId: null,
    });
    for (const id of [missing.id, inPerson.id, cancelled.id]) {
      expect(await reload(id)).toMatchObject({ meetingUrl: null, meetingProvider: null });
    }
    expect(
      await admin.outboxEvent.count({
        where: {
          type: "lesson.meeting_link_set",
          payload: { path: ["lessonId"], equals: meet.id },
        },
      }),
    ).toBe(1);

    // Segunda pasada: no crea otra sala para las que ya tienen.
    ok.calls.created.length = 0;
    await run();
    expect(ok.calls.created).not.toContain(meet.id);
    errors.mockRestore();
  });

  it("al reagendar o cancelar, mueve o borra el evento de Google", async () => {
    const google = await newTeacher({ googleMeetConnected: true });
    const fake = fakeGoogle();
    const l = await lesson(google.teacherId);
    await ensureMeetingLinks(CUMBRE, {
      client: app,
      now: NOW,
      google: fake.factory,
      teacherId: google.teacherId,
    });

    const owner = await as(ownerId);
    const later = new Date(l.startsAt.getTime() + 2 * 3_600_000);
    await rescheduleLesson(
      owner,
      { lessonId: l.id, startsAt: later },
      {
        client: app,
        now: NOW,
        google: fake.factory,
      },
    );
    expect(fake.calls.moved).toEqual([`evt-${l.id}`]);

    await cancelLesson(
      await as(google.userId),
      { lessonId: l.id, by: "teacher" },
      {
        client: app,
        now: NOW,
        google: fake.factory,
      },
    );
    expect(fake.calls.cancelled).toEqual([`evt-${l.id}`]);
  });

  it("la familia ve el enlace de la clase, destacado desde 15 min antes", async () => {
    const t = await newTeacher({ fixedMeetingUrl: FIXED });
    const l = await lesson(t.teacherId);
    await ensureMeetingLinks(CUMBRE, { client: app, now: NOW, teacherId: t.teacherId });
    const guardian = await as(guardianUserId);

    const early = await getLesson(guardian, l.id, { client: app, now: NOW });
    expect(early.meeting).toEqual({ kind: "link", url: FIXED, state: "upcoming" });
    const soon = new Date(l.startsAt.getTime() - 10 * 60_000);
    expect((await getLesson(guardian, l.id, { client: app, now: soon })).meeting).toMatchObject({
      state: "open",
    });
  });

  it("el profe guarda, cambia o quita su enlace fijo y sus próximas clases lo siguen", async () => {
    const t = await newTeacher({});
    const member = await as(t.userId);
    const a = await lesson(t.teacherId);
    const opts = { client: app, now: NOW };

    for (const bad of ["http://zoom.us/j/1", "zoom.us/j/1", "javascript:alert(1)", 42]) {
      await expect(saveFixedMeetingUrl(member, bad, opts)).rejects.toMatchObject({
        code: "invalid_meeting_url",
      });
    }

    expect(await saveFixedMeetingUrl(member, `  ${FIXED} `, opts)).toMatchObject({ fixed: 1 });
    expect(await reload(a.id)).toMatchObject({ meetingUrl: FIXED, meetingProvider: "fixed_link" });

    const other = "https://teams.microsoft.com/l/meetup-join/sala";
    await saveFixedMeetingUrl(member, other, opts);
    expect(await reload(a.id)).toMatchObject({ meetingUrl: other });

    await saveFixedMeetingUrl(member, "", opts);
    expect(await reload(a.id)).toMatchObject({ meetingUrl: null, meetingProvider: null });
    expect((await teacherMeetingSettings(member, opts)).lessonsWithoutLink).toBe(1);

    // Otro rol no cambia el enlace de un profe.
    await expect(saveFixedMeetingUrl(await as(ownerId), FIXED, opts)).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("Google Meet se activa solo con permiso de calendario", async () => {
    const t = await newTeacher({});
    const member = await as(t.userId);
    const fake = fakeGoogle();
    const opts = { client: app, now: NOW, google: fake.factory };
    await expect(setGoogleMeet(member, true, opts)).rejects.toMatchObject({
      code: "google_not_connected",
    });

    await admin.account.create({
      data: {
        userId: t.userId,
        providerId: "google",
        accountId: randomUUID(),
        scope: `openid email ${CALENDAR_SCOPE}`,
      },
    });
    const l = await lesson(t.teacherId);
    expect(await setGoogleMeet(member, true, opts)).toMatchObject({ google: 1 });
    expect(await reload(l.id)).toMatchObject({ meetingProvider: "google_meet" });
    const settings = await teacherMeetingSettings(member, opts);
    expect(settings).toMatchObject({ googleMeetEnabled: true, calendarPermission: true });

    await setGoogleMeet(member, false, opts);
    expect((await teacherMeetingSettings(member, opts)).googleMeetEnabled).toBe(false);
  });

  it("renueva el token de Google vencido y lo guarda", async () => {
    const t = await newTeacher({});
    const account = await admin.account.create({
      data: {
        userId: t.userId,
        providerId: "google",
        accountId: randomUUID(),
        scope: CALENDAR_SCOPE,
        accessToken: "viejo",
        refreshToken: "refresh-1",
        accessTokenExpiresAt: new Date(NOW.getTime() - 1000),
      },
    });
    const credentials = { clientId: "cid", clientSecret: "secret" };
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ access_token: "nuevo", expires_in: 3600 }), { status: 200 }),
    );
    expect(await googleAccessToken(app, t.userId, { credentials, fetch, now: NOW })).toBe("nuevo");
    const body = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1]
      .body as URLSearchParams;
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("refresh-1");
    expect(await admin.account.findUniqueOrThrow({ where: { id: account.id } })).toMatchObject({
      accessToken: "nuevo",
      accessTokenExpiresAt: new Date(NOW.getTime() + 3600_000),
    });

    // Vigente: no llama a Google.
    fetch.mockClear();
    expect(await googleAccessToken(app, t.userId, { credentials, fetch, now: NOW })).toBe("nuevo");
    expect(fetch).not.toHaveBeenCalled();

    // Sin credenciales de la app, o si Google rechaza el refresh: no conectado.
    expect(await googleAccessToken(app, t.userId, { credentials: null, now: NOW })).toBeNull();
    const later = new Date(NOW.getTime() + 2 * 3600_000);
    const rejected = vi.fn(async () => new Response("{}", { status: 400 }));
    expect(
      await googleAccessToken(app, t.userId, { credentials, fetch: rejected, now: later }),
    ).toBeNull();
  });

  it("la base exige https y que enlace y proveedor vayan juntos", async () => {
    const t = await newTeacher({});
    const l = await lesson(t.teacherId);
    for (const data of [
      { meetingUrl: "http://zoom.us/j/1", meetingProvider: "fixed_link" },
      { meetingUrl: FIXED },
      { meetingUrl: FIXED, meetingProvider: "fixed_link", meetingEventId: "evt" },
      { meetingUrl: FIXED, meetingProvider: "skype" },
    ]) {
      expect(await expectPgError(() => admin.lesson.update({ where: { id: l.id }, data }))).toBe(
        "23514",
      );
    }
    expect(
      await expectPgError(() =>
        admin.teacher.update({
          where: { id: t.teacherId },
          data: { fixedMeetingUrl: "http://zoom.us" },
        }),
      ),
    ).toBe("23514");
  });
});
