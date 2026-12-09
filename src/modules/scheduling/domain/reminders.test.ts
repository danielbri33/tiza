import { describe, expect, it } from "vitest";

import { missingLinkAlertDue, reminderDue, reminderKey } from "./reminders";

const starts = new Date("2027-03-10T20:00:00Z");
const before = (minutes: number) => new Date(starts.getTime() - minutes * 60_000);

describe("reminderDue", () => {
  it("24 h antes manda el de 24 h; en la última hora, el de 1 h", () => {
    expect(reminderDue(starts, before(24 * 60 + 1))).toBeNull();
    expect(reminderDue(starts, before(24 * 60))).toBe("24h");
    expect(reminderDue(starts, before(61))).toBe("24h");
    expect(reminderDue(starts, before(60))).toBe("1h");
    expect(reminderDue(starts, before(1))).toBe("1h");
  });

  it("una vez empezada, ninguno", () => {
    expect(reminderDue(starts, starts)).toBeNull();
    expect(reminderDue(starts, before(-5))).toBeNull();
  });
});

describe("missingLinkAlertDue", () => {
  const lesson = {
    modality: "online" as const,
    status: "scheduled",
    meetingUrl: null,
    startsAt: starts,
  };

  it("alerta desde 24 h antes si la clase online sigue sin enlace", () => {
    expect(missingLinkAlertDue(lesson, before(24 * 60 + 1))).toBe(false);
    expect(missingLinkAlertDue(lesson, before(24 * 60))).toBe(true);
    expect(missingLinkAlertDue(lesson, before(5))).toBe(true);
    expect(missingLinkAlertDue(lesson, starts)).toBe(false);
  });

  it("no alerta si tiene enlace, es presencial o no está agendada", () => {
    const now = before(60);
    expect(missingLinkAlertDue({ ...lesson, meetingUrl: "https://zoom.us/j/1" }, now)).toBe(false);
    expect(missingLinkAlertDue({ ...lesson, modality: "in_person" }, now)).toBe(false);
    expect(missingLinkAlertDue({ ...lesson, status: "cancelled_by_teacher" }, now)).toBe(false);
  });
});

describe("reminderKey", () => {
  it("cambia con el horario: una clase reagendada vuelve a recordarse", () => {
    const a = reminderKey("24h", "l1", starts, "u1");
    expect(a).toBe("lesson-reminder:24h:l1:2027-03-10T20:00:00.000Z:u1");
    expect(reminderKey("24h", "l1", before(-60), "u1")).not.toBe(a);
  });
});
