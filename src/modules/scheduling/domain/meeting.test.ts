import { describe, expect, it } from "vitest";

import {
  chooseMeetingProvider,
  isMeetingUrl,
  meetingInfo,
  meetingLinkState,
  needsMeetingLink,
} from "./meeting";

describe("isMeetingUrl", () => {
  it("acepta salas https de Zoom, Meet o Teams", () => {
    expect(isMeetingUrl("https://meet.google.com/abc-defg-hij")).toBe(true);
    expect(isMeetingUrl("https://us02web.zoom.us/j/123456789?pwd=abc")).toBe(true);
    expect(isMeetingUrl("https://teams.microsoft.com/l/meetup-join/x")).toBe(true);
  });

  it("rechaza http, otros esquemas, texto suelto y enlaces muy largos", () => {
    expect(isMeetingUrl("http://meet.google.com/abc")).toBe(false);
    expect(isMeetingUrl("javascript:alert(1)")).toBe(false);
    expect(isMeetingUrl("meet.google.com/abc")).toBe(false);
    expect(isMeetingUrl("https://localhost/sala")).toBe(false);
    expect(isMeetingUrl(`https://zoom.us/${"a".repeat(500)}`)).toBe(false);
    expect(isMeetingUrl("")).toBe(false);
  });
});

describe("chooseMeetingProvider", () => {
  it("prefiere Google Meet, luego el enlace fijo, si no ninguno", () => {
    const fixed = "https://zoom.us/j/1";
    expect(chooseMeetingProvider({ googleReady: true, fixedMeetingUrl: fixed })).toBe(
      "google_meet",
    );
    expect(chooseMeetingProvider({ googleReady: false, fixedMeetingUrl: fixed })).toBe(
      "fixed_link",
    );
    expect(chooseMeetingProvider({ googleReady: false, fixedMeetingUrl: null })).toBeNull();
  });
});

describe("meetingLinkState", () => {
  const lesson = {
    startsAt: new Date("2027-03-10T20:00:00Z"),
    endsAt: new Date("2027-03-10T21:30:00Z"),
  };
  const at = (iso: string) => meetingLinkState(lesson, new Date(iso));

  it("discreto hasta 15 min antes, destacado hasta que termina, oculto después", () => {
    expect(at("2027-03-10T19:44:59Z")).toBe("upcoming");
    expect(at("2027-03-10T19:45:00Z")).toBe("open");
    expect(at("2027-03-10T21:29:59Z")).toBe("open");
    expect(at("2027-03-10T21:30:00Z")).toBe("ended");
  });
});

describe("needsMeetingLink", () => {
  it("solo clases online, agendadas y sin enlace", () => {
    const base = { modality: "online" as const, status: "scheduled", meetingUrl: null };
    expect(needsMeetingLink(base)).toBe(true);
    expect(needsMeetingLink({ ...base, meetingUrl: "https://zoom.us/j/1" })).toBe(false);
    expect(needsMeetingLink({ ...base, modality: "in_person" })).toBe(false);
    expect(needsMeetingLink({ ...base, status: "cancelled_by_teacher" })).toBe(false);
  });
});

describe("meetingInfo", () => {
  const lesson = {
    modality: "online" as const,
    status: "scheduled",
    meetingUrl: "https://zoom.us/j/1",
    startsAt: new Date("2027-03-10T20:00:00Z"),
    endsAt: new Date("2027-03-10T21:30:00Z"),
  };
  const early = new Date("2027-03-10T12:00:00Z");

  it("muestra el enlace, destacado desde 15 min antes", () => {
    expect(meetingInfo(lesson, early)).toEqual({
      kind: "link",
      url: "https://zoom.us/j/1",
      state: "upcoming",
    });
    expect(meetingInfo(lesson, new Date("2027-03-10T19:50:00Z"))).toMatchObject({
      state: "open",
    });
  });

  it("avisa si falta el enlace; nada si es presencial, cancelada o terminó", () => {
    expect(meetingInfo({ ...lesson, meetingUrl: null }, early)).toEqual({ kind: "missing" });
    expect(meetingInfo({ ...lesson, modality: "in_person" }, early)).toEqual({ kind: "none" });
    expect(meetingInfo({ ...lesson, status: "cancelled_in_time" }, early)).toEqual({
      kind: "none",
    });
    expect(meetingInfo(lesson, new Date("2027-03-10T21:30:00Z"))).toEqual({ kind: "none" });
  });
});
