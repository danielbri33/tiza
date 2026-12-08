"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireMember } from "@/lib/current-member";
import { grantConsent } from "@/modules/identity/application/invitations";

const consentSchema = z.object({ studentId: z.uuid() });

/** El apoderado da el consentimiento de datos de un pupilo menor. */
export async function grantConsentAction(formData: FormData): Promise<void> {
  const member = await requireMember(["guardian"]);
  const { studentId } = consentSchema.parse({ studentId: formData.get("studentId") });
  await grantConsent({ organizationId: member.organization.id, actor: member.actor }, studentId);
  revalidatePath("/familia");
}
