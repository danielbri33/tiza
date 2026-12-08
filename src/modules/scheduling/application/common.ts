import type { Actor } from "@/modules/identity/domain/permissions";

/** Quién usa un caso de uso de agenda: su espacio y su Actor para can(). */
export type SchedulingMember = { organizationId: string; actor: Actor };

const MESSAGES = {
  forbidden: "No tienes permiso para hacer esto.",
  teacher_not_found: "Ese profe no existe en este espacio.",
  overlap: "Hay dos bloques del mismo día que se pisan.",
  invalid_range: "El término debe ser después del inicio.",
  not_found: "No encontramos lo que buscas en este espacio.",
  group_full: "El grupo ya está lleno.",
  already_enrolled: "Ese alumno ya está inscrito en el grupo.",
  plan_not_monthly: "Los grupos se inscriben con un plan mensual.",
  name_taken: "Ya existe un grupo con ese nombre.",
} as const;

export type SchedulingErrorCode = keyof typeof MESSAGES;

/** Error esperado de agenda (se muestra a la persona). */
export class SchedulingError extends Error {
  constructor(readonly code: SchedulingErrorCode) {
    super(MESSAGES[code]);
    this.name = "SchedulingError";
  }
}
