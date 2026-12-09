/**
 * Crea el bucket de archivos si no existe (local: SeaweedFS del docker compose).
 * En producción el bucket de R2 se crea en el panel de Cloudflare.
 *
 *   pnpm storage:init
 */
import "dotenv/config";

import { s3Env } from "@/lib/env";
import { defaultStorage } from "@/modules/files/infrastructure/storage";

async function main(): Promise<void> {
  await defaultStorage().ensureBucket();
  console.log(`Bucket "${s3Env().S3_BUCKET}" listo.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
