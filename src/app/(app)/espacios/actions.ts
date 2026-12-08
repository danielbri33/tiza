"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import { ACTIVE_ORG_COOKIE } from "@/lib/current-member";
import { listMyOrganizations } from "@/modules/identity/application/membership";
import { requireSessionUser } from "@/lib/session";

const chooseSchema = z.object({ organizationId: z.uuid() });

/** Elige el espacio activo. Solo acepta espacios donde la persona es miembro. */
export async function chooseOrganization(formData: FormData): Promise<void> {
  const user = await requireSessionUser();
  const { organizationId } = chooseSchema.parse({
    organizationId: formData.get("organizationId"),
  });

  const organizations = await listMyOrganizations(user.id);
  if (!organizations.some((org) => org.id === organizationId)) {
    redirect("/espacios");
  }

  (await cookies()).set(ACTIVE_ORG_COOKIE, organizationId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  redirect("/inicio");
}
