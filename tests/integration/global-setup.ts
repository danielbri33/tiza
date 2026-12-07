import { execSync } from "node:child_process";

import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { Client } from "pg";
import type { TestProject } from "vitest/node";

let container: StartedPostgreSqlContainer | undefined;

const APP_PASSWORD = "tiza_app";

/**
 * Levanta Postgres 17, aplica las migraciones como dueño y habilita el login
 * de `tiza_app` (la migración lo crea sin login). Comparte dos URLs:
 * - adminUrl: dueño/superusuario (no le aplica RLS). Para preparar datos.
 * - appUrl: tiza_app, igual que la app real (RLS activo).
 */
export async function setup(project: TestProject): Promise<void> {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const adminUrl = container.getConnectionUri();

  execSync("pnpm exec prisma migrate deploy", {
    env: { ...process.env, MIGRATION_DATABASE_URL: adminUrl },
    stdio: "inherit",
  });

  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`ALTER ROLE tiza_app LOGIN PASSWORD '${APP_PASSWORD}'`);
  await admin.end();

  const appUrl = new URL(adminUrl);
  appUrl.username = "tiza_app";
  appUrl.password = APP_PASSWORD;

  project.provide("adminUrl", adminUrl);
  project.provide("appUrl", appUrl.toString());
}

export async function teardown(): Promise<void> {
  await container?.stop();
}

declare module "vitest" {
  export interface ProvidedContext {
    adminUrl: string;
    appUrl: string;
  }
}
