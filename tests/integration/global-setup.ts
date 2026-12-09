import { execSync } from "node:child_process";

import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { Client } from "pg";
import { GenericContainer, type StartedTestContainer, Wait } from "testcontainers";
import type { TestProject } from "vitest/node";

let container: StartedPostgreSqlContainer | undefined;
let s3: StartedTestContainer | undefined;

/** Credenciales del S3 de prueba (SeaweedFS en un contenedor desechable). */
const S3_ACCESS_KEY = "tiza-test";
const S3_SECRET_KEY = "tiza-test-secret";

const APP_PASSWORD = "tiza_app";

/**
 * Levanta Postgres 17, aplica las migraciones como dueño y habilita el login
 * de `tiza_app` (la migración lo crea sin login). Comparte dos URLs:
 * - adminUrl: dueño/superusuario (no le aplica RLS). Para preparar datos.
 * - appUrl: tiza_app, igual que la app real (RLS activo).
 */
export async function setup(project: TestProject): Promise<void> {
  [container, s3] = await Promise.all([
    new PostgreSqlContainer("postgres:17-alpine").start(),
    new GenericContainer("chrislusf/seaweedfs:latest")
      .withCommand(["server", "-s3", "-dir=/data"])
      .withEnvironment({ AWS_ACCESS_KEY_ID: S3_ACCESS_KEY, AWS_SECRET_ACCESS_KEY: S3_SECRET_KEY })
      .withExposedPorts(8333)
      // Sin credenciales responde 403: señal de que la API S3 ya atiende.
      .withWaitStrategy(Wait.forHttp("/", 8333).forStatusCode(403))
      .start(),
  ]);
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
  project.provide("s3", {
    endpoint: `http://${s3.getHost()}:${s3.getMappedPort(8333)}`,
    accessKeyId: S3_ACCESS_KEY,
    secretAccessKey: S3_SECRET_KEY,
  });
}

export async function teardown(): Promise<void> {
  await Promise.all([container?.stop(), s3?.stop()]);
}

declare module "vitest" {
  export interface ProvidedContext {
    adminUrl: string;
    appUrl: string;
    s3: { endpoint: string; accessKeyId: string; secretAccessKey: string };
  }
}
