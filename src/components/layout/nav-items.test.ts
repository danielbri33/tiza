import { describe, expect, it } from "vitest";

import { isActive, navSections } from "./nav-items";

const hrefs = (roles: Parameters<typeof navSections>[0]) =>
  navSections(roles).flatMap((s) => s.items.map((i) => i.href));

describe("navSections", () => {
  it("el dueño ve su panel y Administración", () => {
    expect(hrefs(["owner"])).toEqual(
      expect.arrayContaining(["/dueno", "/admin", "/admin/invitaciones"]),
    );
  });

  it("el profe no ve Administración", () => {
    expect(hrefs(["teacher"])).not.toContain("/admin");
  });

  it("apoderado y alumno comparten Familia sin repetirla", () => {
    expect(hrefs(["guardian", "student"]).filter((h) => h === "/familia")).toHaveLength(1);
  });

  it("los reportes mensuales son del apoderado, no del alumno", () => {
    expect(hrefs(["guardian"])).toContain("/familia/reportes");
    expect(hrefs(["student"])).not.toContain("/familia/reportes");
  });

  it("todos ven Seguridad", () => {
    expect(hrefs(["student"])).toContain("/cuenta/seguridad");
  });
});

describe("isActive", () => {
  it("la raíz de un área solo se marca en la página exacta", () => {
    expect(isActive("/admin", "/admin")).toBe(true);
    expect(isActive("/admin", "/admin/invitaciones")).toBe(false);
  });

  it("una sección se marca también en sus subpáginas", () => {
    expect(isActive("/admin/invitaciones", "/admin/invitaciones/nueva")).toBe(true);
    expect(isActive("/admin/grupos", "/admin/grupos-x")).toBe(false);
  });
});
