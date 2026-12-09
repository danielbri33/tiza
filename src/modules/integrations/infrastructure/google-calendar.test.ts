import { describe, expect, it, vi } from "vitest";

import { GoogleCalendarError, googleMeetProvider } from "./google-calendar";

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const request = {
  lessonId: "11111111-1111-4111-8111-111111111111",
  title: "Matemáticas · Tiza",
  description: "Clase con Diego.",
  startsAt: new Date("2027-03-10T20:00:00Z"),
  endsAt: new Date("2027-03-10T21:30:00Z"),
};

describe("googleMeetProvider", () => {
  it("crea el evento con sala de Meet en el calendario del profe", async () => {
    const fetch = vi.fn(async () =>
      json(200, { id: "evt1", hangoutLink: "https://meet.google.com/abc-defg-hij" }),
    );
    const meeting = await googleMeetProvider("token-1", { fetch }).createMeeting(request);
    expect(meeting).toEqual({ url: "https://meet.google.com/abc-defg-hij", eventId: "evt1" });

    const [url, init] = fetch.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).toContain("/calendars/primary/events?conferenceDataVersion=1&sendUpdates=none");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ authorization: "Bearer token-1" });
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      summary: "Matemáticas · Tiza",
      start: { dateTime: "2027-03-10T20:00:00.000Z" },
      end: { dateTime: "2027-03-10T21:30:00.000Z" },
      conferenceData: {
        createRequest: {
          requestId: request.lessonId,
          conferenceSolutionKey: { type: "hangoutsMeet" },
        },
      },
    });
  });

  it("toma el enlace de entryPoints si no viene hangoutLink", async () => {
    const fetch = vi.fn(async () =>
      json(200, {
        id: "evt2",
        conferenceData: {
          entryPoints: [
            { entryPointType: "phone", uri: "tel:+56-2-1234" },
            { entryPointType: "video", uri: "https://meet.google.com/xyz" },
          ],
        },
      }),
    );
    const meeting = await googleMeetProvider("t", { fetch }).createMeeting(request);
    expect(meeting.url).toBe("https://meet.google.com/xyz");
  });

  it("falla si Google responde con error o sin sala", async () => {
    const failing = googleMeetProvider("t", { fetch: vi.fn(async () => json(403)) });
    await expect(failing.createMeeting(request)).rejects.toBeInstanceOf(GoogleCalendarError);
    const noLink = googleMeetProvider("t", { fetch: vi.fn(async () => json(200, { id: "e" })) });
    await expect(noLink.createMeeting(request)).rejects.toThrow(/sin enlace/);
  });

  it("mueve el evento con PATCH y lo borra con DELETE (si ya no existe, está bien)", async () => {
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) =>
      json(init?.method === "DELETE" ? 410 : 200),
    );
    const provider = googleMeetProvider("t", { fetch });
    await provider.moveMeeting("evt 1", request);
    await provider.cancelMeeting("evt 1");
    const [moveUrl, moveInit] = fetch.mock.calls[0]!;
    expect(moveUrl).toContain("/events/evt%201?sendUpdates=none");
    expect(moveInit?.method).toBe("PATCH");
    expect(JSON.parse(moveInit?.body as string)).toEqual({
      start: { dateTime: "2027-03-10T20:00:00.000Z" },
      end: { dateTime: "2027-03-10T21:30:00.000Z" },
    });
    expect(fetch.mock.calls[1]![1]?.method).toBe("DELETE");

    const broken = googleMeetProvider("t", { fetch: vi.fn(async () => json(500)) });
    await expect(broken.cancelMeeting("e")).rejects.toBeInstanceOf(GoogleCalendarError);
    await expect(broken.moveMeeting("e", request)).rejects.toBeInstanceOf(GoogleCalendarError);
  });
});
