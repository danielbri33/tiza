"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getAuth } from "@/lib/auth";
import { setActiveOrganization } from "@/lib/current-member";
import { DEMO_ORGANIZATION_ID, DEMO_PERSONA_KEYS } from "@/lib/demo-personas";
import { markDemoSession } from "@/lib/demo-session";
import { demoMode } from "@/lib/env";

const demoSchema = z.object({ persona: z.enum(DEMO_PERSONA_KEYS) });

/** "Entrar como…": abre sesión como una persona del seed (solo DEMO_MODE). */
export async function demoSignInAction(formData: FormData): Promise<void> {
  if (!demoMode()) redirect("/ingresar");
  const { persona } = demoSchema.parse({ persona: formData.get("persona") });

  const { sessionId } = await getAuth().api.demoSignIn({
    body: { persona },
    headers: await headers(),
  });
  await markDemoSession(sessionId);
  await setActiveOrganization(DEMO_ORGANIZATION_ID);
  redirect("/inicio");
}
