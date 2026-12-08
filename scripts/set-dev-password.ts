/**
 * Solo desarrollo: le pone a un usuario existente la contraseña de prueba
 * DEV_TEST_PASSWORD (de .env), para probar el login con contraseña y 2FA.
 *
 *   pnpm dev:password andrea.vidal@example.com
 */
import "dotenv/config";

import { getAuth } from "@/lib/auth";
import { getDb } from "@/lib/db";

async function main(): Promise<void> {
  const email = process.argv[2];
  const password = process.env.DEV_TEST_PASSWORD;
  if (!email) throw new Error("Uso: pnpm dev:password <correo>");
  if (!password) throw new Error("Falta DEV_TEST_PASSWORD en .env (ver .env.example).");
  if (process.env.NODE_ENV === "production") throw new Error("Solo para desarrollo.");

  const ctx = await getAuth().$context;
  const user = await ctx.internalAdapter.findUserByEmail(email);
  if (!user) throw new Error(`No existe un usuario con el correo ${email}.`);

  const hash = await ctx.password.hash(password);
  const credential = user.accounts.find((a) => a.providerId === "credential");
  if (credential) {
    await ctx.internalAdapter.updatePassword(user.user.id, hash);
  } else {
    await ctx.internalAdapter.linkAccount({
      userId: user.user.id,
      providerId: "credential",
      accountId: user.user.id,
      password: hash,
    });
  }
  console.log(`Contraseña de prueba asignada a ${email}.`);
  await getDb().$disconnect();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
