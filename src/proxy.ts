import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";

/**
 * Revisión optimista: si no hay cookie de sesión, manda a /ingresar sin
 * renderizar la página. NO es la barrera de seguridad: cada layout valida
 * la sesión en la base y los permisos con can().
 */
export function proxy(request: NextRequest): NextResponse {
  if (!getSessionCookie(request)) {
    const login = new URL("/ingresar", request.url);
    login.searchParams.set("desde", request.nextUrl.pathname);
    return NextResponse.redirect(login);
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/inicio",
    "/cuenta/:path*",
    "/espacios",
    "/dueno/:path*",
    "/admin/:path*",
    "/profe/:path*",
    "/familia/:path*",
    "/notificaciones",
  ],
};
