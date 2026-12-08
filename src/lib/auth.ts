import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { nextCookies } from "better-auth/next-js";
import { magicLink, twoFactor } from "better-auth/plugins";

import { demoSignIn } from "@/lib/auth-demo";
import { getDb } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { googleEnabled, serverEnv } from "@/lib/env";

/**
 * Configuración de Better Auth (sección 2 de la SPEC).
 *
 * - Personal: Google o correo + contraseña. 2FA (TOTP) obligatorio para
 *   dueño y admin: lo exige el layout de esos roles (ver requireMember).
 * - Familias: enlace mágico por correo.
 * - Altas solo por invitación: nadie puede registrarse solo. Los usuarios
 *   se crean al aceptar una invitación (identity/application/invitations).
 */
function createAuth() {
  const env = serverEnv();

  return betterAuth({
    appName: "Tiza",
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    database: prismaAdapter(getDb(), { provider: "postgresql" }),
    advanced: {
      // IDs UUID generados por Postgres (gen_random_uuid), como el resto.
      database: { generateId: "uuid" },
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 10,
      sendResetPassword: async ({ user, url }) => {
        await sendEmail({
          to: user.email,
          subject: "Restablece tu contraseña de Tiza",
          text: `Hola ${user.name}:\n\nPara crear una contraseña nueva entra aquí:\n${url}\n\nSi no lo pediste, ignora este correo.`,
        });
      },
    },
    socialProviders:
      googleEnabled() && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? {
            google: {
              clientId: env.GOOGLE_CLIENT_ID,
              clientSecret: env.GOOGLE_CLIENT_SECRET,
              // Solo personas ya invitadas: Google no crea cuentas nuevas.
              disableImplicitSignUp: true,
            },
          }
        : {},
    account: {
      // Quien entró con contraseña puede después entrar con Google (mismo correo).
      accountLinking: { enabled: true, trustedProviders: ["google"] },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 días
      updateAge: 60 * 60 * 24, // se renueva una vez al día
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 100,
      // Límites más estrictos en login, enlace mágico y 2FA.
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-in/magic-link": { window: 60, max: 3 },
        "/two-factor/verify-totp": { window: 60, max: 5 },
      },
    },
    plugins: [
      twoFactor({ issuer: "Tiza" }),
      magicLink({
        expiresIn: 60 * 15, // 15 minutos
        disableSignUp: true,
        sendMagicLink: async ({ email, url }) => {
          await sendEmail({
            to: email,
            subject: "Tu enlace para entrar a Tiza",
            text: `Entra a Tiza con este enlace (vence en 15 minutos y sirve una sola vez):\n${url}`,
          });
        },
      }),
      // "Entrar como…" de la demo (no hace nada fuera de DEMO_MODE).
      demoSignIn(),
      // Debe ir al final: guarda las cookies en Server Actions.
      nextCookies(),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

const globalForAuth = globalThis as unknown as { auth?: Auth };

/** Instancia única de Better Auth (se crea al primer uso). */
export function getAuth(): Auth {
  globalForAuth.auth ??= createAuth();
  return globalForAuth.auth;
}
