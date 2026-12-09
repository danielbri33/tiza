import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import { s3Env } from "@/lib/env";

import { contentDisposition } from "../domain/upload";

/** Las URLs firmadas vencen en 10 minutos (SPEC §7). */
export const SIGNED_URL_SECONDS = 600;

export type StoredObject = { sizeBytes: number; contentType: string };

/** Lo que la app necesita del almacenamiento. Los tests usan el mismo contrato. */
export interface FileStorage {
  /** URL para que el navegador suba el objeto con PUT (tamaño y tipo firmados). */
  presignUpload(key: string, contentType: string, sizeBytes: number): Promise<string>;
  /** URL para descargar el objeto con su nombre original. */
  presignDownload(key: string, filename: string): Promise<string>;
  /** Tamaño y tipo del objeto subido, o null si no existe. */
  head(key: string): Promise<StoredObject | null>;
  /** Sube desde el servidor (por ejemplo, el PDF del reporte mensual). */
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  remove(key: string): Promise<void>;
  /** Crea el bucket si no existe (solo local y tests; en R2 se crea en el panel). */
  ensureBucket(): Promise<void>;
}

export type S3Config = {
  endpoint?: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};

function isNotFound(error: unknown): boolean {
  return (
    error instanceof S3ServiceException &&
    (error.name === "NotFound" ||
      error.name === "NoSuchKey" ||
      error.$metadata.httpStatusCode === 404)
  );
}

export function s3Storage(config: S3Config): FileStorage {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    // R2 y SeaweedFS usan rutas (endpoint/bucket/clave), no subdominios.
    forcePathStyle: true,
    // El SDK agrega checksums CRC32 por defecto; R2 y SeaweedFS no los aceptan
    // en URLs firmadas, así que solo se calculan cuando la operación los exige.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  const Bucket = config.bucket;

  return {
    presignUpload(key, contentType, sizeBytes) {
      const command = new PutObjectCommand({
        Bucket,
        Key: key,
        ContentType: contentType,
        ContentLength: sizeBytes,
      });
      return getSignedUrl(client, command, {
        expiresIn: SIGNED_URL_SECONDS,
        // Firmar el tipo obliga al navegador a mandar el mismo Content-Type.
        signableHeaders: new Set(["content-type"]),
      });
    },

    presignDownload(key, filename) {
      const command = new GetObjectCommand({
        Bucket,
        Key: key,
        ResponseContentDisposition: contentDisposition(filename),
      });
      return getSignedUrl(client, command, { expiresIn: SIGNED_URL_SECONDS });
    },

    async head(key) {
      try {
        const out = await client.send(new HeadObjectCommand({ Bucket, Key: key }));
        return {
          sizeBytes: out.ContentLength ?? 0,
          contentType: out.ContentType ?? "application/octet-stream",
        };
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },

    async put(key, body, contentType) {
      await client.send(
        new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType }),
      );
    },

    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },

    async ensureBucket() {
      try {
        await client.send(new HeadBucketCommand({ Bucket }));
      } catch (error) {
        if (!isNotFound(error)) throw error;
        await client.send(new CreateBucketCommand({ Bucket }));
      }
    },
  };
}

let cached: FileStorage | undefined;

/** Almacenamiento configurado con las variables S3_* (se crea al primer uso). */
export function defaultStorage(): FileStorage {
  if (!cached) {
    const env = s3Env();
    cached = s3Storage({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      bucket: env.S3_BUCKET,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    });
  }
  return cached;
}
