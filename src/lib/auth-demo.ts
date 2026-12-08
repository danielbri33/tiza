import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";

import { DEMO_PERSONA_KEYS, DEMO_PERSONAS } from "@/lib/demo-personas";
import { demoMode } from "@/lib/env";

/**
 * Plugin de Better Auth para la demo: abre sesión como una persona del seed
 * sin contraseña ni 2FA. Es un endpoint "solo servidor": no tiene ruta HTTP,
 * se llama desde una Server Action con auth.api.demoSignIn(...). Además,
 * fuera de DEMO_MODE no hace nada.
 */
export function demoSignIn() {
  return {
    id: "tiza-demo",
    endpoints: {
      demoSignIn: createAuthEndpoint.serverOnly(
        { method: "POST", body: z.object({ persona: z.enum(DEMO_PERSONA_KEYS) }) },
        async (ctx) => {
          if (!demoMode()) throw new APIError("NOT_FOUND");
          const { email } = DEMO_PERSONAS[ctx.body.persona];
          const found = await ctx.context.internalAdapter.findUserByEmail(email);
          if (!found) throw new APIError("NOT_FOUND", { message: "Falta cargar el seed de demo." });

          const session = await ctx.context.internalAdapter.createSession(found.user.id);
          await setSessionCookie(ctx, { session, user: found.user });
          return ctx.json({ sessionId: session.id });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}
