import { z } from "zod";

/**
 * Variables de entorno del servidor, validadas con Zod. Se leen al primer
 * uso (no al importar), así `next build` no exige secretos que no usa.
 */
const serverEnvSchema = z.object({
  DATABASE_URL: z.url(),
  BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET debe tener al menos 32 caracteres"),
  BETTER_AUTH_URL: z.url().default("http://localhost:3000"),
  // Google es opcional: si falta cualquiera de las dos, el botón no aparece.
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  DEMO_MODE: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cached: ServerEnv | undefined;

export function serverEnv(): ServerEnv {
  cached ??= serverEnvSchema.parse(process.env);
  return cached;
}

/**
 * ¿Está configurado Google? Lee process.env directo (sin validar el resto),
 * así se puede usar al renderizar páginas públicas.
 */
export function googleEnabled(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

const emailEnvSchema = z.object({
  RESEND_API_KEY: z.string().min(1).optional(),
  EMAIL_FROM: z.string().min(3).default("Tiza <onboarding@resend.dev>"),
});

/**
 * Correo: con RESEND_API_KEY se envía con Resend; sin ella, a la terminal.
 * Lee process.env cada vez (barato) para que los tests puedan cambiarlo.
 */
export function emailEnv(): { apiKey?: string; from: string } {
  const env = emailEnvSchema.parse({
    RESEND_API_KEY: process.env.RESEND_API_KEY || undefined,
    EMAIL_FROM: process.env.EMAIL_FROM || undefined,
  });
  return { apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM };
}

/** ¿Están activos los botones "Entrar como..." de la demo? */
export function demoMode(): boolean {
  return process.env.DEMO_MODE === "true";
}

/**
 * Clave para cifrar credenciales guardadas en la base (32 bytes en base64).
 * Genera una con:
 *   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
 */
export function credentialsKey(): string {
  const key = process.env.CREDENTIALS_KEY;
  if (!key) throw new Error("Falta la variable CREDENTIALS_KEY (ver .env.example).");
  return key;
}

/** URL pública de la app, para enlaces de retorno y webhooks. */
export function appUrl(): string {
  return (process.env.APP_URL ?? process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(
    /\/$/,
    "",
  );
}

const s3EnvSchema = z.object({
  S3_ENDPOINT: z.url().optional(),
  S3_REGION: z.string().min(1).default("auto"),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
});

export type S3Env = z.infer<typeof s3EnvSchema>;

/** Almacenamiento de archivos (R2 en producción, SeaweedFS en local). */
export function s3Env(): S3Env {
  const parsed = s3EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error("Faltan las variables S3_* del almacenamiento de archivos (ver .env.example).");
  }
  return parsed.data;
}
