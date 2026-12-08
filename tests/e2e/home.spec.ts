import { expect, test } from "@playwright/test";

test("la portada carga en español y lleva a la demo", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveTitle("Tiza");
  await expect(page.locator("html")).toHaveAttribute("lang", "es-CL");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("academia");

  await page.getByRole("link", { name: "Probar la demo" }).click();
  await expect(page).toHaveURL("/ingresar");
});
