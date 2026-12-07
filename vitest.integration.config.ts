import tsconfigPaths from "vite-tsconfig-paths";
import { defineConfig } from "vitest/config";

/**
 * Tests de integración contra un Postgres 17 real levantado con Testcontainers.
 * Requiere Docker encendido.
 */
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    include: ["tests/integration/**/*.int.test.ts"],
    environment: "node",
    globalSetup: ["tests/integration/global-setup.ts"],
    // Un solo proceso: todos los tests comparten el mismo contenedor.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
