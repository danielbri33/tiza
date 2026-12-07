import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { PrismaClient } from "@/generated/prisma/client";

describe("base de datos (Postgres real)", () => {
  let db: PrismaClient;

  beforeAll(() => {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: inject("databaseUrl") }) });
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it("usa PostgreSQL 17", async () => {
    const [row] = await db.$queryRaw<{ server_version: string }[]>`SHOW server_version`;
    expect(row?.server_version).toMatch(/^17\./);
  });

  it("tiene la extensión btree_gist (la crea una migración)", async () => {
    const rows = await db.$queryRaw<{ extname: string }[]>`
      SELECT extname FROM pg_extension WHERE extname = 'btree_gist'`;
    expect(rows).toHaveLength(1);
  });

  it("guarda y lee un espacio con Prisma", async () => {
    const created = await db.organization.create({
      data: { slug: "prueba", name: "Academia de Prueba", kind: "academy" },
    });
    const found = await db.organization.findUnique({ where: { id: created.id } });
    expect(found?.name).toBe("Academia de Prueba");
  });
});
