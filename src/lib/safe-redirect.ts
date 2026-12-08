/**
 * Valida un destino de redirección que viene de la URL (?desde=...).
 * Solo acepta rutas internas: evita que un enlace malicioso mande al usuario
 * a otro sitio después de iniciar sesión (open redirect).
 */
export function safeRedirect(value: unknown, fallback = "/inicio"): string {
  if (typeof value !== "string") return fallback;
  // Debe empezar con una sola "/" (no "//otro-sitio.com" ni "/\\otro").
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) {
    return fallback;
  }
  return value;
}
