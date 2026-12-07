/**
 * pnpm db:seed → carga prisma/seed/seed-demo.json en la base.
 * Corre como dueño de las tablas (MIGRATION_DATABASE_URL), pero cada espacio
 * se carga dentro de withOrg, así que RLS igual se respeta.
 */
import "dotenv/config";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createDbClient } from "@/lib/db";

import { demoSeedSchema } from "./demo-schema";
import { loadDemoSeed } from "./load-demo";

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("Falta MIGRATION_DATABASE_URL (ver .env.example).");

  const raw: unknown = JSON.parse(
    readFileSync(join(import.meta.dirname, "seed-demo.json"), "utf8"),
  );
  const data = demoSeedSchema.parse(raw);

  const client = createDbClient(url);
  try {
    const { loaded, skipped } = await loadDemoSeed(client, data);
    console.log(`Seed listo. Cargados: ${loaded.join(", ") || "ninguno"}.`);
    if (skipped.length) console.log(`Ya existían (sin cambios): ${skipped.join(", ")}.`);
  } finally {
    await client.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
