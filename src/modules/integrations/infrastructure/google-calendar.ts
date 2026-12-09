import { z } from "zod";

import type { PrismaClient } from "@/generated/prisma/client";
import type { MeetingRequest, VideoProvider } from "@/modules/scheduling/application/video";

import { CALENDAR_SCOPE } from "../domain/google";

export { CALENDAR_SCOPE };

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

type Fetch = typeof globalThis.fetch;

/** Error de Google (sin permiso, token vencido, API caída…). */
export class GoogleCalendarError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleCalendarError";
  }
}

export type GoogleCredentials = { clientId: string; clientSecret: string };

/** Las credenciales de la app en Google, o null si Google no está configurado. */
export function googleCredentials(): GoogleCredentials | null {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** ¿La cuenta de Google de esta persona dio permiso de calendario? */
export async function hasCalendarPermission(
  client: PrismaClient,
  userId: string,
): Promise<boolean> {
  const account = await client.account.findFirst({
    where: { userId, providerId: "google" },
    select: { scope: true },
  });
  return hasScope(account?.scope ?? null);
}

const hasScope = (scope: string | null) => (scope ?? "").split(/[\s,]+/).includes(CALENDAR_SCOPE);

const tokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
});

export type TokenOptions = {
  credentials?: GoogleCredentials | null;
  fetch?: Fetch;
  now?: Date;
};

/**
 * Token de acceso vigente para el calendario de la persona, o null si no
 * conectó Google con permiso de calendario. Si venció, lo renueva con el
 * refresh token y lo guarda.
 */
export async function googleAccessToken(
  client: PrismaClient,
  userId: string,
  {
    credentials = googleCredentials(),
    fetch = globalThis.fetch,
    now = new Date(),
  }: TokenOptions = {},
): Promise<string | null> {
  if (!credentials) return null;
  const account = await client.account.findFirst({
    where: { userId, providerId: "google" },
    select: {
      id: true,
      accessToken: true,
      refreshToken: true,
      accessTokenExpiresAt: true,
      scope: true,
    },
  });
  if (!account || !hasScope(account.scope)) return null;

  // Un minuto de margen para que no venza a medio camino.
  const fresh =
    account.accessToken &&
    account.accessTokenExpiresAt &&
    account.accessTokenExpiresAt.getTime() > now.getTime() + 60_000;
  if (fresh) return account.accessToken;
  if (!account.refreshToken) return null;

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      refresh_token: account.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!response.ok) {
    // 400 invalid_grant: la persona quitó el permiso. Se trata como no conectado.
    if (response.status === 400 || response.status === 401) return null;
    throw new GoogleCalendarError(`Google no renovó el token (HTTP ${response.status}).`);
  }
  const token = tokenResponse.parse(await response.json());
  await client.account.update({
    where: { id: account.id },
    data: {
      accessToken: token.access_token,
      accessTokenExpiresAt: new Date(now.getTime() + token.expires_in * 1000),
    },
  });
  return token.access_token;
}

const eventResponse = z.object({
  id: z.string().min(1),
  hangoutLink: z.url().optional(),
  conferenceData: z
    .object({
      entryPoints: z.array(z.object({ entryPointType: z.string(), uri: z.string() })).optional(),
    })
    .optional(),
});

/**
 * Google Meet: crea un evento en el calendario del profe con `conferenceData`
 * y devuelve el enlace de Meet. Las invitaciones no se envían desde Google
 * (Tiza manda sus propios recordatorios).
 */
export function googleMeetProvider(
  accessToken: string,
  { fetch = globalThis.fetch }: { fetch?: Fetch } = {},
): VideoProvider {
  const call = async (url: string, init: RequestInit) => {
    const response = await fetch(url, {
      ...init,
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
      },
    });
    return response;
  };
  const times = (r: Pick<MeetingRequest, "startsAt" | "endsAt">) => ({
    start: { dateTime: r.startsAt.toISOString() },
    end: { dateTime: r.endsAt.toISOString() },
  });

  return {
    kind: "google_meet",

    async createMeeting(request) {
      const response = await call(`${EVENTS_URL}?conferenceDataVersion=1&sendUpdates=none`, {
        method: "POST",
        body: JSON.stringify({
          summary: request.title,
          description: request.description,
          ...times(request),
          conferenceData: {
            // Mismo requestId al reintentar: Google no crea otra sala.
            createRequest: {
              requestId: request.lessonId,
              conferenceSolutionKey: { type: "hangoutsMeet" },
            },
          },
        }),
      });
      if (!response.ok) {
        throw new GoogleCalendarError(`Google no creó el evento (HTTP ${response.status}).`);
      }
      const event = eventResponse.parse(await response.json());
      const url =
        event.hangoutLink ??
        event.conferenceData?.entryPoints?.find((e) => e.entryPointType === "video")?.uri;
      if (!url?.startsWith("https://")) {
        throw new GoogleCalendarError("Google creó el evento, pero sin enlace de Meet.");
      }
      return { url, eventId: event.id };
    },

    async moveMeeting(eventId, request) {
      const response = await call(`${EVENTS_URL}/${encodeURIComponent(eventId)}?sendUpdates=none`, {
        method: "PATCH",
        body: JSON.stringify(times(request)),
      });
      if (!response.ok) {
        throw new GoogleCalendarError(`Google no movió el evento (HTTP ${response.status}).`);
      }
    },

    async cancelMeeting(eventId) {
      const response = await call(`${EVENTS_URL}/${encodeURIComponent(eventId)}?sendUpdates=none`, {
        method: "DELETE",
      });
      // 404/410: ya no existe (lo borró el profe). Está bien.
      if (!response.ok && response.status !== 404 && response.status !== 410) {
        throw new GoogleCalendarError(`Google no borró el evento (HTTP ${response.status}).`);
      }
    },
  };
}
