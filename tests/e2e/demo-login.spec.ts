import { expect, test } from "@playwright/test";

/**
 * Botones "Entrar como…" (requiere DEMO_MODE=true y el seed de demo cargado:
 * `pnpm db:seed`). Cada persona llega al panel de su rol, sin contraseña ni 2FA.
 */
const PERSONAS = [
  { button: "Entrar como dueña", path: "/dueno", heading: "Panel de Academia Cumbre" },
  { button: "Entrar como admin", path: "/admin", heading: "Administración" },
  { button: "Entrar como profe", path: "/profe", heading: /^Hola, / },
  { button: "Entrar como apoderada", path: "/familia", heading: /^Hola, / },
  { button: "Entrar como alumno", path: "/familia", heading: /^Hola, / },
] as const;

for (const persona of PERSONAS) {
  test(`${persona.button} lleva a ${persona.path}`, async ({ page }) => {
    await page.goto("/ingresar");
    await page.getByRole("button", { name: persona.button }).click();

    await expect(page).toHaveURL(persona.path);
    await expect(page.getByRole("heading", { level: 1, name: persona.heading })).toBeVisible();
  });
}

test("la dueña de la demo puede ir a Administración y a las invitaciones", async ({ page }) => {
  await page.goto("/ingresar");
  await page.getByRole("button", { name: "Entrar como dueña" }).click();
  await expect(page).toHaveURL("/dueno");

  await page.getByRole("link", { name: "Administración" }).click();
  await page.getByRole("link", { name: "Invitar personas" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Invitaciones" })).toBeVisible();
});

test("después de cerrar sesión, el área privada vuelve a pedir ingreso", async ({ page }) => {
  await page.goto("/ingresar");
  await page.getByRole("button", { name: "Entrar como apoderada" }).click();
  await expect(page).toHaveURL("/familia");

  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(page).toHaveURL("/ingresar");
  await page.goto("/familia");
  await expect(page).toHaveURL(/\/ingresar/);
});
