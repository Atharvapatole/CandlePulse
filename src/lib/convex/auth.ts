import { NextResponse } from "next/server";
import { convexAuthNextjsToken } from "@convex-dev/auth/nextjs/server";
import { api } from "@convex/_generated/api";
import { fetchQuery } from "./server";

export interface AuthenticatedContext {
  userId: string;
  email: string;
  name: string;
  role: "admin" | "viewer";
  token: string;
}

export async function getAuthenticatedContext(): Promise<AuthenticatedContext | null> {
  try {
    if (!process.env.NEXT_PUBLIC_CONVEX_URL?.trim()) {
      return null;
    }

    const token = await convexAuthNextjsToken();
    if (!token) return null;

    const viewer = await fetchQuery(api.users.viewer, {}, { token });
    if (!viewer || !viewer.userId) return null;

    return {
      userId: viewer.userId,
      email: viewer.email,
      name: viewer.name,
      role: viewer.role,
      token,
    };
  } catch {
    return null;
  }
}

export async function requireUser(): Promise<
  { ok: true; ctx: AuthenticatedContext } | { ok: false; response: NextResponse }
> {
  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Authentication required" },
        { status: 401 }
      ),
    };
  }
  return { ok: true, ctx };
}

export async function requireAdmin(): Promise<
  { ok: true; ctx: AuthenticatedContext } | { ok: false; response: NextResponse }
> {
  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Authentication required" },
        { status: 401 }
      ),
    };
  }
  if (ctx.role !== "admin") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Administrator privileges required" },
        { status: 403 }
      ),
    };
  }
  return { ok: true, ctx };
}
