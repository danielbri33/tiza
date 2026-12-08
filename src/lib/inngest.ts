import { Inngest } from "inngest";

/**
 * Cliente de Inngest (tareas programadas y en segundo plano). En local corre
 * con `pnpm dlx inngest-cli@latest dev`, que descubre las funciones en
 * http://localhost:3000/api/inngest.
 */
export const inngest = new Inngest({ id: "tiza" });
