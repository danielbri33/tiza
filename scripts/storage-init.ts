/**
 * Prepara el almacenamiento de archivos en local:
 * 1. Crea el bucket si no existe (SeaweedFS del docker compose).
 * 2. Sube los PDFs de ejemplo de los materiales de la demo que falten.
 * 3. Genera el PDF de los reportes mensuales de la demo que no lo tienen.
 * En producción el bucket de R2 se crea en el panel de Cloudflare.
 *
 *   pnpm storage:init
 */
import "dotenv/config";

import { demoPdf } from "../prisma/seed/demo-files";
import { createDbClient } from "@/lib/db";
import { s3Env } from "@/lib/env";
import { defaultStorage } from "@/modules/files/infrastructure/storage";
import { backfillReportPdfs } from "@/modules/tracking/application/monthly-reports";

async function main(): Promise<void> {
  const storage = defaultStorage();
  await storage.ensureBucket();
  console.log(`Bucket "${s3Env().S3_BUCKET}" listo.`);

  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("Falta MIGRATION_DATABASE_URL en .env (ver .env.example).");
  // Dueño de las tablas (sin RLS): recorre la demo de todos los espacios.
  const db = createDbClient(url);
  try {
    const files = await db.file.findMany({
      where: { storageKey: { startsWith: "demo/" }, material: { isNot: null } },
      select: {
        id: true,
        storageKey: true,
        sizeBytes: true,
        material: { select: { title: true } },
      },
    });
    let uploaded = 0;
    for (const file of files) {
      const pdf = demoPdf(file.material?.title ?? file.storageKey);
      const stored = await storage.head(file.storageKey);
      if (stored?.sizeBytes !== pdf.byteLength) {
        await storage.put(file.storageKey, pdf, "application/pdf");
        uploaded += 1;
      }
      if (file.sizeBytes !== pdf.byteLength) {
        await db.file.update({ where: { id: file.id }, data: { sizeBytes: pdf.byteLength } });
      }
    }
    console.log(`Archivos de la demo: ${files.length} (${uploaded} subidos ahora).`);

    const reports = await backfillReportPdfs(db, storage);
    console.log(`Reportes mensuales: ${reports} PDFs generados ahora.`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
