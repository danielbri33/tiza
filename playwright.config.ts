import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;

/** Tests end-to-end en un navegador real contra la app compilada. */
export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: "es-CL",
    timezoneId: "America/Santiago",
    trace: "on-first-retry",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: `pnpm build && pnpm start --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    // Better Auth solo acepta peticiones de su propio origen (anti-CSRF).
    env: { BETTER_AUTH_URL: `http://localhost:${PORT}` },
    timeout: 180_000,
  },
});
