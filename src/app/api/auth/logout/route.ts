import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getFirebaseAdminAuth } from "@/lib/firebase/admin";
import { SESSION_COOKIE_NAME } from "@/lib/firebase/auth";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  try {
    const cookieStore = await cookies();
    const sessionCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (sessionCookie) {
      const adminAuth = getFirebaseAdminAuth();
      const decoded = await adminAuth
        .verifySessionCookie(sessionCookie)
        .catch(() => null);
      if (decoded?.uid) {
        await adminAuth.revokeRefreshTokens(decoded.uid).catch(() => {});
      }
    }
  } catch {
    // Non-fatal session cleanup
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return response;
}
