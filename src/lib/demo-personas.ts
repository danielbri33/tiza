/**
 * Personas de la demo (Academia Cumbre, del seed). Los botones "Entrar
 * como…" de /ingresar abren sesión con ellas, solo si DEMO_MODE=true.
 */
export const DEMO_PERSONAS = {
  owner: { label: "Entrar como dueña", email: "andrea.vidal@example.com" },
  admin: { label: "Entrar como admin", email: "pablo.contreras@example.com" },
  teacher: { label: "Entrar como profe", email: "diego.fuentes@example.com" },
  guardian: { label: "Entrar como apoderada", email: "carolina.gonzalez.ap0@example.com" },
  student: { label: "Entrar como alumno", email: "vicente.rojas.3@example.com" },
} as const;

export type DemoPersona = keyof typeof DEMO_PERSONAS;

export const DEMO_PERSONA_KEYS = Object.keys(DEMO_PERSONAS) as [DemoPersona, ...DemoPersona[]];

/** Espacio donde entran las personas de la demo. */
export const DEMO_ORGANIZATION_ID = "d304444f-f351-5bae-96e0-bac28e1cb8c6";
