import { toNextJsHandler } from "better-auth/next-js";

import { getAuth } from "@/lib/auth";

// Endpoints de Better Auth: /api/auth/sign-in/email, /api/auth/two-factor/..., etc.
export async function GET(request: Request): Promise<Response> {
  return toNextJsHandler(getAuth()).GET(request);
}

export async function POST(request: Request): Promise<Response> {
  return toNextJsHandler(getAuth()).POST(request);
}
