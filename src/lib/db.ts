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
 * uso y en desarrollo se guarda en globalThis para no abrir una conexión
 * nueva cada vez que Next.js recarga un módulo.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export function getDb(): PrismaClient {
  if (globalForPrisma.prisma) return globalForPrisma.prisma;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("Falta la variable DATABASE_URL (ver .env.example).");
  }
  const client = createDbClient(connectionString);
  if (process.env.NODE_ENV !== "production") {
    globalForPrisma.prisma = client;
  }
  return client;
}

const orgIdSchema = z.uuid({ error: "organizationId debe ser un UUID" });

export type WithOrgOptions = {
  /** Cliente a usar. Por defecto, el de la app (getDb()). */
  client?: PrismaClient;
};

/**
 * Ejecuta `fn` dentro de una transacción "atada" a un espacio.
 *
 * Antes de correr `fn` hace el equivalente a `SET LOCAL app.org_id = orgId`.
 * Las políticas RLS usan ese valor, así que dentro de `fn` solo se ven y se
 * escriben filas de ese espacio, aunque una consulta olvide el WHERE.
 * Al terminar la transacción el valor desaparece (LOCAL), así que no se
 * filtra a otra petición que reutilice la misma conexión.
 *
 * Si `fn` lanza un error, se hace ROLLBACK de todo.
 */
export async function withOrg<T>(
  orgId: string,
  fn: (tx: Tx) => Promise<T>,
  { client = getDb() }: WithOrgOptions = {},
): Promise<T> {
  const parsedOrgId = orgIdSchema.parse(orgId);

  return client.$transaction(async (tx) => {
    // SET LOCAL no acepta parámetros; set_config(..., true) es lo mismo y sí.
    await tx.$executeRaw`SELECT set_config('app.org_id', ${parsedOrgId}, true)`;
    return fn(tx);
  });
}
