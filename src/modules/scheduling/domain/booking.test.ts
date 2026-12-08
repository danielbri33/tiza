import { describe, expect, it } from "vitest";

import {
  holdExpiresAt,
  minutesUsed,
  type PackageCandidate,
  pickPackage,
  remainingMinutes,
} from "./booking";

const at = (iso: string) => new Date(iso);
const lesson = (status: string, minutes = 60) => ({
  status,
  startsAt: at("2026-12-10T20:00:00Z"),
  endsAt: new Date(at("2026-12-10T20:00:00Z").getTime() + minutes * 60_000),
});

const pkg = (overrides: Partial<PackageCandidate> = {}): PackageCandidate => ({
  id: "p1",
  teacherId: "t1",
  creditsMinutesTotal: 480,
  expiresOn: "2027-02-01",
  lessons: [],
  ...overrides,
});

const want = { teacherId: "t1", localDate: "2026-12-15", minutes: 60 };

describe("holdExpiresAt", () => {
  it("retiene 10 minutos", () => {
    expect(holdExpiresAt(at("2026-12-07T20:00:00Z"))).toEqual(at("2026-12-07T20:10:00Z"));
  });

  it("usa los minutos configurados del espacio", () => {
    expect(holdExpiresAt(at("2026-12-07T20:00:00Z"), 15)).toEqual(at("2026-12-07T20:15:00Z"));
  });
});

describe("minutesUsed", () => {
  it("cuenta programadas, dictadas y canceladas tarde", () => {
    expect(
      minutesUsed([lesson("scheduled"), lesson("completed", 90), lesson("cancelled_late")]),
    ).toBe(210);
  });

  it("no cuenta la cancelación a tiempo ni la del profe", () => {
    expect(minutesUsed([lesson("cancelled_in_time"), lesson("cancelled_by_teacher")])).toBe(0);
  });
});

describe("pickPackage", () => {
  it("usa el paquete del mismo profe con minutos suficientes", () => {
    expect(pickPackage([pkg()], want)?.id).toBe("p1");
  });

  it("un paquete sin profe sirve para cualquiera", () => {
    expect(pickPackage([pkg({ teacherId: null })], want)?.id).toBe("p1");
  });

  it("no usa el paquete de otro profe", () => {
    expect(pickPackage([pkg({ teacherId: "t2" })], want)).toBeNull();
  });

  it("no alcanza si quedan menos minutos que la clase", () => {
    const used = Array.from({ length: 8 }, () => lesson("completed"));
    expect(remainingMinutes(pkg({ lessons: used.slice(0, 7) }))).toBe(60);
    expect(pickPackage([pkg({ lessons: used.slice(0, 7) })], want)?.id).toBe("p1");
    expect(pickPackage([pkg({ lessons: used })], want)).toBeNull();
    expect(pickPackage([pkg({ lessons: used.slice(0, 7) })], { ...want, minutes: 90 })).toBeNull();
  });

  it("sirve hasta el día en que vence, inclusive", () => {
    expect(pickPackage([pkg({ expiresOn: "2026-12-15" })], want)?.id).toBe("p1");
    expect(pickPackage([pkg({ expiresOn: "2026-12-14" })], want)).toBeNull();
  });

  it("con varios, usa el que vence primero", () => {
    const later = pkg({ id: "later", expiresOn: "2027-03-01" });
    const sooner = pkg({ id: "sooner", expiresOn: "2027-01-01" });
    expect(pickPackage([later, sooner], want)?.id).toBe("sooner");
  });

  it("sin paquetes no hay de dónde descontar", () => {
    expect(pickPackage([], want)).toBeNull();
  });
});
