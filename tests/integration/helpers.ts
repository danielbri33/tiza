import { readFileSync } from "node:fs";
import { join } from "node:path";

import { inject } from "vitest";

import { demoSeedSchema, type DemoSeed } from "../../prisma/seed/demo-schema";
import { loadDemoSeed } from "../../prisma/seed/load-demo";
import type { PrismaClient } from "@/generated/prisma/client";
import { createDbClient } from "@/lib/db";

/** IDs del seed de demo usados en los tests. */
export const CUMBRE = "d304444f-f351-5bae-96e0-bac28e1cb8c6";
export const IGNACIO = "00e4fb40-994e-5f0d-8785-e79c290b9f5b";

export function readDemoSeed(): DemoSeed {
  const raw: unknown = JSON.parse(
    readFileSync(join(process.cwd(), "prisma/seed/seed-demo.json"), "utf8"),
  );
  return demoSeedSchema.parse(raw);
}

/**
 * Dos clientes contra el Postgres del contenedor:
 * - admin: dueño/superusuario, sin RLS. Solo para preparar datos.
 * - app: tiza_app, igual que la app real (RLS activo).
 * Carga el seed (idempotente: si ya está, no hace nada).
 */
export async function connectAndSeed(): Promise<{ admin: PrismaClient; app: PrismaClient }> {
  const admin = createDbClient(inject("adminUrl"));
  const app = createDbClient(inject("appUrl"));
  await loadDemoSeed(admin, readDemoSeed());
  return { admin, app };
}

/**
 * Código SQLSTATE de Postgres dentro de un error de Prisma (driver adapter).
 * Ej.: 23P01 = viola EXCLUDE, 23514 = viola CHECK, 42501 = sin permiso.
 */
export function pgCode(error: unknown): string | undefined {
  // Prisma envuelve el error de Postgres en uno propio (code "P2xxx"); el
  // SQLSTATE real viaja anidado como `originalCode`.
  const seen = new Set<unknown>();
  const visit = (value: unknown): string | undefined => {
    if (value === null || typeof value !== "object" || seen.has(value)) return undefined;
    seen.add(value);
    const record = value as Record<string, unknown>;
    if (typeof record.originalCode === "string") return record.originalCode;
    for (const key of [...Object.keys(record), "cause"]) {
      const found = visit(record[key]);
      if (found) return found;
    }
    return undefined;
  };
  return visit(error);
}

/** Ejecuta `fn` y devuelve el SQLSTATE del error que lanza (falla si no lanza). */
export async function expectPgError(fn: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await fn();
  } catch (error) {
    return pgCode(error) ?? `sin código: ${String(error)}`;
  }
  throw new Error("Se esperaba un error de Postgres y no hubo ninguno");
}
