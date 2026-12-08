import { describe, expect, it } from "vitest";

import { invitationExpiresAt, invitationStatus, isStaffRole, normalizeEmail } from "./invitation";

const NOW = new Date("2026-12-07T15:00:00Z");

describe("invitationExpiresAt", () => {
  it("vence exactamente 7 días después", () => {
    expect(invitationExpiresAt(NOW).toISOString()).toBe("2026-12-14T15:00:00.000Z");
  });
});

describe("invitationStatus", () => {
  const expiresAt = invitationExpiresAt(NOW);

  it("pendiente antes de vencer", () => {
    expect(invitationStatus({ acceptedAt: null, expiresAt }, NOW)).toBe("pending");
  });

  it("vencida justo en el instante de vencimiento", () => {
    expect(invitationStatus({ acceptedAt: null, expiresAt }, expiresAt)).toBe("expired");
  });

  it("un milisegundo antes todavía sirve", () => {
    const before = new Date(expiresAt.getTime() - 1);
    expect(invitationStatus({ acceptedAt: null, expiresAt }, before)).toBe("pending");
  });

  it("aceptada aunque ya haya pasado la fecha", () => {
    const later = new Date("2027-01-01T00:00:00Z");
    expect(invitationStatus({ acceptedAt: NOW, expiresAt }, later)).toBe("accepted");
  });
});

describe("normalizeEmail", () => {
  it("quita espacios y pasa a minúsculas", () => {
    expect(normalizeEmail("  Ana.Perez@Example.COM ")).toBe("ana.perez@example.com");
  });
});

describe("isStaffRole", () => {
  it.each([
    ["owner", true],
    ["admin", true],
    ["teacher", true],
    ["guardian", false],
    ["student", false],
  ] as const)("%s → %s", (role, expected) => {
    expect(isStaffRole(role)).toBe(expected);
  });
});
