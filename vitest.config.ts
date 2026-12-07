import tsconfigPaths from "vite-tsconfig-paths";
import { defineConfig } from "vitest/config";

/** Tests unitarios: rápidos, sin base de datos ni red. */
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["src/modules/**/domain/**", "src/lib/**"],
      exclude: ["src/generated/**", "**/*.test.ts"],
    },
  },
});
