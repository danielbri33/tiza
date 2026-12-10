import { PrismaPg } from "@prisma/adapter-pg";
import { z } from "zod";

import { type Prisma, PrismaClient } from "@/generated/prisma/client";

/** Cliente dentro de una transacción: lo que recibe la función de withOrg. */
export type Tx = Prisma.TransactionClient;

/** Crea un cliente de Prisma para una URL de Postgres. */
export function createDbClient(connectionString: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

/**
 * Cliente compartido de la app (usuario tiza_app, con RLS). Se crea al primer
 * uso y se guarda en globalThis: así hay UN pool de conexiones por proceso
 * (en desarrollo, además, sobrevive a las recargas de módulos de Next.js).
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export function getDb(): PrismaClient {
  if (globalForPrisma.prisma) return globalForPrisma.prisma;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("Falta la variable DATABASE_URL (ver .env.example).");
  }
  globalForPrisma.prisma = createDbClient(connectionString);
  return globalForPrisma.prisma;
}

const uuid = z.uuid();

/** Valores que leen las políticas RLS (ver migraciones rls y auth_tables). */
export type DbContext = {
  /** Espacio actual: app.org_id. */
  orgId?: string;
  /** Usuario de la sesión: app.user_id (ve sus membresías y espacios). */
  userId?: string;
  /** Hash del token de una invitación: app.invitation_token_hash. */
  invitationTokenHash?: string;
};

export type WithOrgOptions = {
  /** Cliente a usar. Por defecto, el de la app (getDb()). */
  client?: PrismaClient;
  /** Usuario de la sesión, si se conoce. */
  userId?: string;
  /** Duración máxima de la transacción. Por defecto, la de Prisma (5 s). */
  timeoutMs?: number;
};

/**
 * Ejecuta `fn` en una transacción con el contexto que usan las políticas RLS.
 * Cada valor se fija con set_config(..., true), que equivale a SET LOCAL:
 * desaparece al terminar la transacción y no se filtra a otra petición que
 * reutilice la misma conexión. Si `fn` lanza un error, se hace ROLLBACK.
 */
export async function withDbContext<T>(
  context: DbContext,
  fn: (tx: Tx) => Promise<T>,
  client: PrismaClient = getDb(),
  timeoutMs?: number,
): Promise<T> {
  const orgId = context.orgId === undefined ? undefined : uuid.parse(context.orgId);
  const userId = context.userId === undefined ? undefined : uuid.parse(context.userId);
  const tokenHash = context.invitationTokenHash;

  return client.$transaction(
    async (tx) => {
      // SET LOCAL no acepta parámetros; set_config(..., true) es lo mismo y sí.
      if (orgId) await setOrgContext(tx, orgId);
      if (userId) await tx.$executeRaw`SELECT set_config('app.user_id', ${userId}, true)`;
      if (tokenHash) {
        await tx.$executeRaw`SELECT set_config('app.invitation_token_hash', ${tokenHash}, true)`;
      }
      return fn(tx);
    },
    timeoutMs === undefined ? undefined : { timeout: timeoutMs },
  );
}

/**
 * Ejecuta `fn` dentro de una transacción "atada" a un espacio.
 *
 * Fija app.org_id: las políticas RLS solo dejan ver y escribir filas de ese
 * espacio, aunque una consulta olvide el WHERE.
 */
export function withOrg<T>(
  orgId: string,
  fn: (tx: Tx) => Promise<T>,
  { client = getDb(), userId, timeoutMs }: WithOrgOptions = {},
): Promise<T> {
  return withDbContext({ orgId, userId }, fn, client, timeoutMs);
}

/**
 * Transacción sin espacio, solo con el usuario: sirve para leer sus
 * membresías y los espacios donde está (login, selector de espacio).
 */
export function withUser<T>(
  userId: string,
  fn: (tx: Tx) => Promise<T>,
  client: PrismaClient = getDb(),
): Promise<T> {
  return withDbContext({ userId }, fn, client);
}

/**
 * Fija el espacio en medio de una transacción ya abierta. Sirve cuando el
 * espacio se descubre adentro (ej. al leer una invitación por su token).
 */
export async function setOrgContext(tx: Tx, orgId: string): Promise<void> {
  const id = uuid.parse(orgId);
  await tx.$executeRaw`SELECT set_config('app.org_id', ${id}, true)`;
}
