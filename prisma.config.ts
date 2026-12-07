import "dotenv/config";
import { defineConfig, env } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed/seed.ts",
  },
  datasource: {
    // Las migraciones corren como dueño de las tablas; la app usa DATABASE_URL (tiza_app).
    url: env("MIGRATION_DATABASE_URL"),
  },
});
