import { redirect } from "next/navigation";

import { getCurrentMember } from "@/lib/current-member";
import { roleHome } from "@/modules/identity/domain/role-home";

/** Después de entrar: al panel del rol principal en el espacio activo. */
export default async function HomePage() {
  const { actor } = await getCurrentMember();
  redirect(roleHome(actor.roles));
}
