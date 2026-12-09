import { z } from "zod";

import type { PrismaClient } from "@/generated/prisma/client";
import { getDb, type Tx, withOrg } from "@/lib/db";
import { emitEvent } from "@/lib/outbox";
import {
  googleAccessToken,
  googleCredentials,
  googleMeetProvider,
  hasCalendarPermission,
} from "@/modules/integrations/infrastructure/google-calendar";

import { can } from "@/modules/identity/domain/permissions";

import { chooseMeetingProvider, isMeetingUrl } from "../domain/meeting";
import { SchedulingError, type SchedulingMember } from "./common";
import { fixedLinkProvider, type VideoProvider } from "./video";

/** Cuántos días hacia adelante se preparan los enlaces. */
export const MEETING_LOOKAHEAD_DAYS = 30;

/** Cómo obtener el proveedor de Google de un profe (en tests, un doble). */
export type GoogleProviderFactory = (
  client: PrismaClient,
  teacherUserId: string,
) => Promise<VideoProvider | null>;

const defaultGoogle: GoogleProviderFactory = async (client, userId) => {
  const token = await googleAccessToken(client, userId);
  return token ? googleMeetProvider(token) : null;
};

export type MeetingOptions = {
  client?: PrismaClient;
  now?: Date;
  google?: GoogleProviderFactory;
};

/**
 * Enlace al crear una clase dentro de una transacción: si el profe usa su
 * enlace fijo (y no Google Meet), queda listo de inmediato. Las de Google
 * Meet las completa `ensureMeetingLinks` (red fuera de la transacción).
 */
export async function initialMeeting(
  tx: Tx,
  teacherId: string,
  modality: "in_person" | "online",
): Promise<{ meetingUrl?: string; meetingProvider?: "fixed_link" }> {
  if (modality !== "online") return {};
  const teacher = await tx.teacher.findUnique({
    where: { id: teacherId },
    select: { googleMeetConnected: true, fixedMeetingUrl: true },
  });
  if (!teacher || teacher.googleMeetConnected || !teacher.fixedMeetingUrl) return {};
  return { meetingUrl: teacher.fixedMeetingUrl, meetingProvider: "fixed_link" };
}

export type LinksResult = { google: number; fixed: number; missing: number };

/**
 * Pone enlace a las clases online agendadas de los próximos 30 días que no lo
 * tienen: Google Meet si el profe lo conectó (si Google falla, su enlace
 * fijo), si no su enlace fijo. Las que quedan sin enlace se alertan 24 h antes.
 * Idempotente: solo toca clases sin enlace.
 */
export async function ensureMeetingLinks(
  organizationId: string,
  {
    client = getDb(),
    now = new Date(),
    google = defaultGoogle,
    teacherId,
  }: MeetingOptions & { teacherId?: string } = {},
): Promise<LinksResult> {
  const until = new Date(now.getTime() + MEETING_LOOKAHEAD_DAYS * 24 * 3_600_000);
  const lessons = await withOrg(
    organizationId,
    (tx) =>
      tx.lesson.findMany({
        where: {
          modality: "online",
          status: "scheduled",
          meetingUrl: null,
          startsAt: { gt: now, lt: until },
          ...(teacherId ? { teacherId } : {}),
        },
        select: {
          id: true,
          startsAt: true,
          endsAt: true,
          subject: { select: { name: true } },
          group: { select: { name: true } },
          teacher: {
            select: {
              id: true,
              userId: true,
              displayName: true,
              googleMeetConnected: true,
              fixedMeetingUrl: true,
            },
          },
        },
        orderBy: { startsAt: "asc" },
      }),
    { client },
  );

  const result: LinksResult = { google: 0, fixed: 0, missing: 0 };
  const googleByTeacher = new Map<string, VideoProvider | null>();

  for (const lesson of lessons) {
    const { teacher } = lesson;
    if (!googleByTeacher.has(teacher.id)) {
      let provider: VideoProvider | null = null;
      if (teacher.googleMeetConnected) {
        try {
          provider = await google(client, teacher.userId);
        } catch (error) {
          console.error(`No se pudo obtener el token de Google del profe ${teacher.id}`, error);
        }
      }
      googleByTeacher.set(teacher.id, provider);
    }
    const googleProvider = googleByTeacher.get(teacher.id) ?? null;
    const choice = chooseMeetingProvider({
      googleReady: googleProvider !== null,
      fixedMeetingUrl: teacher.fixedMeetingUrl,
    });

    let meeting: {
      url: string;
      eventId: string | null;
      provider: "google_meet" | "fixed_link";
    } | null = null;
    if (choice === "google_meet" && googleProvider) {
      try {
        const created = await googleProvider.createMeeting({
          lessonId: lesson.id,
          title: `${lesson.group?.name ?? lesson.subject.name} · Tiza`,
          description: `Clase con ${teacher.displayName}.`,
          startsAt: lesson.startsAt,
          endsAt: lesson.endsAt,
        });
        meeting = { ...created, provider: "google_meet" };
      } catch (error) {
        console.error(`Google Meet falló para la clase ${lesson.id}`, error);
      }
    }
    if (!meeting && teacher.fixedMeetingUrl) {
      const created = await fixedLinkProvider(teacher.fixedMeetingUrl).createMeeting({
        lessonId: lesson.id,
        title: "",
        startsAt: lesson.startsAt,
        endsAt: lesson.endsAt,
      });
      meeting = { ...created, provider: "fixed_link" };
    }
    if (!meeting) {
      result.missing++;
      continue;
    }

    const saved = await withOrg(
      organizationId,
      async (tx) => {
        // Solo si sigue sin enlace (otro proceso pudo ponérselo recién).
        const { count } = await tx.lesson.updateMany({
          where: { id: lesson.id, meetingUrl: null, status: "scheduled" },
          data: {
            meetingUrl: meeting.url,
            meetingProvider: meeting.provider,
            meetingEventId: meeting.eventId,
          },
        });
        if (count === 1) {
          await emitEvent(tx, organizationId, "lesson.meeting_link_set", {
            lessonId: lesson.id,
            provider: meeting.provider,
          });
        }
        return count === 1;
      },
      { client },
    );
    if (!saved) {
      // Se creó un evento que no se usará: se borra para no dejar basura.
      if (meeting.eventId && googleProvider) {
        await googleProvider.cancelMeeting(meeting.eventId).catch(() => {});
      }
      continue;
    }
    if (meeting.provider === "google_meet") result.google++;
    else result.fixed++;
  }
  return result;
}

/** Tarea cada 10 minutos: enlaces de las clases online de todos los espacios. */
export async function runMeetingLinksJob(
  client: PrismaClient,
  options: Omit<MeetingOptions, "client"> = {},
): Promise<(LinksResult & { organizationId: string })[]> {
  const orgs = await client.$queryRaw<{ id: string }[]>`
    SELECT scheduled_job_organization_ids() AS id`;
  const results = [];
  for (const { id } of orgs) {
    results.push({ organizationId: id, ...(await ensureMeetingLinks(id, { ...options, client })) });
  }
  return results;
}

/**
 * Después de reagendar o cancelar una clase con Google Meet: mueve o borra el
 * evento del calendario del profe. Si Google falla, el enlace sigue sirviendo
 * (Meet no depende del horario), así que solo se registra el error.
 */
export async function syncMeetingEvent(
  organizationId: string,
  lessonId: string,
  change: "moved" | "cancelled",
  { client = getDb(), google = defaultGoogle }: MeetingOptions = {},
): Promise<void> {
  const lesson = await withOrg(
    organizationId,
    (tx) =>
      tx.lesson.findUnique({
        where: { id: lessonId },
        select: {
          status: true,
          startsAt: true,
          endsAt: true,
          meetingProvider: true,
          meetingEventId: true,
          teacher: { select: { userId: true } },
        },
      }),
    { client },
  );
  if (!lesson?.meetingEventId || lesson.meetingProvider !== "google_meet") return;
  try {
    const provider = await google(client, lesson.teacher.userId);
    if (!provider) return;
    if (change === "moved" && lesson.status === "scheduled") {
      await provider.moveMeeting(lesson.meetingEventId, lesson);
    } else if (change === "cancelled" && lesson.status.startsWith("cancelled")) {
      // Si solo canceló un alumno de un grupo, la clase sigue y el evento queda.
      await provider.cancelMeeting(lesson.meetingEventId);
    }
  } catch (error) {
    console.error(`No se pudo actualizar el evento de Google de la clase ${lessonId}`, error);
  }
}

// ── Ajustes del profe ───────────────────────────────────────────────

export type MeetingSettings = {
  fixedMeetingUrl: string | null;
  googleMeetEnabled: boolean;
  /** Google está configurado en la app (si no, no se puede conectar). */
  googleAvailable: boolean;
  /** La cuenta de Google del profe dio permiso de calendario. */
  calendarPermission: boolean;
  /** Clases online de los próximos 30 días que siguen sin enlace. */
  lessonsWithoutLink: number;
};

/** El profe configura sus propias clases online (parte de su agenda). */
function ownTeacherId(member: SchedulingMember): string {
  const id = member.actor.teacherId;
  if (!id || !can(member.actor, "availability.edit", { teacherId: id })) {
    throw new SchedulingError("forbidden");
  }
  return id;
}

/** Cómo consigue el profe el enlace de sus clases online. */
export async function teacherMeetingSettings(
  member: SchedulingMember,
  { client = getDb(), now = new Date() }: MeetingOptions = {},
): Promise<MeetingSettings> {
  const teacherId = ownTeacherId(member);
  const until = new Date(now.getTime() + MEETING_LOOKAHEAD_DAYS * 24 * 3_600_000);
  const { teacher, missing } = await withOrg(
    member.organizationId,
    async (tx) => ({
      teacher: await tx.teacher.findUniqueOrThrow({
        where: { id: teacherId },
        select: { fixedMeetingUrl: true, googleMeetConnected: true },
      }),
      missing: await tx.lesson.count({
        where: {
          teacherId,
          modality: "online",
          status: "scheduled",
          meetingUrl: null,
          startsAt: { gt: now, lt: until },
        },
      }),
    }),
    { client, userId: member.actor.userId },
  );
  return {
    fixedMeetingUrl: teacher.fixedMeetingUrl,
    googleMeetEnabled: teacher.googleMeetConnected,
    googleAvailable: googleCredentials() !== null,
    calendarPermission: await hasCalendarPermission(client, member.actor.userId),
    lessonsWithoutLink: missing,
  };
}

const fixedUrlSchema = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .refine((v) => v === null || isMeetingUrl(v));

/**
 * El profe guarda (o borra) su enlace fijo. Sus próximas clases con el enlace
 * fijo anterior pasan al nuevo (o quedan sin enlace si lo borró), y las que no
 * tenían enlace lo reciben.
 */
export async function saveFixedMeetingUrl(
  member: SchedulingMember,
  input: unknown,
  options: MeetingOptions = {},
): Promise<LinksResult> {
  const teacherId = ownTeacherId(member);
  const parsed = fixedUrlSchema.safeParse(input);
  if (!parsed.success) throw new SchedulingError("invalid_meeting_url");
  const url = parsed.data;
  const { client = getDb(), now = new Date() } = options;

  await withOrg(
    member.organizationId,
    async (tx) => {
      await tx.teacher.update({ where: { id: teacherId }, data: { fixedMeetingUrl: url } });
      await tx.lesson.updateMany({
        where: {
          teacherId,
          meetingProvider: "fixed_link",
          status: "scheduled",
          startsAt: { gt: now },
        },
        data: url
          ? { meetingUrl: url }
          : { meetingUrl: null, meetingProvider: null, meetingEventId: null },
      });
      await emitEvent(tx, member.organizationId, "teacher.meeting_link_changed", {
        teacherId,
        hasLink: url !== null,
      });
    },
    { client, userId: member.actor.userId },
  );
  return ensureMeetingLinks(member.organizationId, { ...options, client, now, teacherId });
}

/**
 * El profe activa o desactiva Google Meet. Para activarlo debe haber conectado
 * Google con permiso de calendario. Al activarlo, sus clases sin enlace lo reciben.
 */
export async function setGoogleMeet(
  member: SchedulingMember,
  enabled: boolean,
  options: MeetingOptions = {},
): Promise<LinksResult> {
  const teacherId = ownTeacherId(member);
  const { client = getDb() } = options;
  if (enabled && !(await hasCalendarPermission(client, member.actor.userId))) {
    throw new SchedulingError("google_not_connected");
  }
  await withOrg(
    member.organizationId,
    (tx) => tx.teacher.update({ where: { id: teacherId }, data: { googleMeetConnected: enabled } }),
    { client, userId: member.actor.userId },
  );
  return ensureMeetingLinks(member.organizationId, { ...options, client, teacherId });
}
