"use client";

import { magicLinkClient, twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/**
 * Cliente de Better Auth para componentes del navegador. Si el login pide 2FA,
 * la respuesta trae `twoFactorRedirect` y el formulario lleva a /ingresar/2fa.
 */
export const authClient = createAuthClient({
  plugins: [twoFactorClient(), magicLinkClient()],
});
