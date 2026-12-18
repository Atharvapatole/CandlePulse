import { NextResponse } from "next/server";
import { z } from "zod";
import { getFirebaseAdminAuth } from "@/lib/firebase/admin";
import {
  ensureUserProfile,
  SESSION_COOKIE_MAX_AGE_MS,
  SESSION_COOKIE_NAME,
} from "@/lib/firebase/auth";

export const dynamic = "force-dynamic";

const sessionSchema = z.object({
  idToken: z.string().min(20),
  name: z.string().trim().min(1).max(120).optional(),
});

/**
 * Verifies a Firebase ID token from client-side Firebase Authentication,
 * provisions/syncs the Firestore user profile, and issues an httpOnly Firebase
 * session cookie for SSR pages and server API routes.
 */
export async function POST(request: Request): Promise<Response> {
  const body = await request.json().catch(() => null);
  const parsed = sessionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Valid Firebase ID token is required" },
      { status: 400 }
    );
  }

  try {
    const adminAuth = getFirebaseAdminAuth();
    const decoded = await adminAuth.verifyIdToken(parsed.data.idToken, true);

    const userRecord = await adminAuth.getUser(decoded.uid);
    const email = userRecord.email || decoded.email || "";
    const displayName =
      parsed.data.name || userRecord.displayName || decoded.name;

    if (parsed.data.name && userRecord.displayName !== parsed.data.name) {
      await adminAuth
        .updateUser(decoded.uid, { displayName: parsed.data.name })
        .catch(() => {});
    }

    const profile = await ensureUserProfile({
      uid: decoded.uid,
      email,
      name: displayName,
      customClaimsRole:
        typeof decoded.role === "string" ? decoded.role : undefined,
    });

    const sessionCookie = await adminAuth.createSessionCookie(
      parsed.data.idToken,
      { expiresIn: SESSION_COOKIE_MAX_AGE_MS }
    );

    const response = NextResponse.json({
      ok: true,
      user: {
        userId: decoded.uid,
        email: profile.email,
        name: profile.name,
        role: profile.role,
      },
    });

    response.cookies.set(SESSION_COOKIE_NAME, sessionCookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: Math.floor(SESSION_COOKIE_MAX_AGE_MS / 1000),
    });

    return response;
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Invalid Firebase authentication";
    return NextResponse.json({ error: msg }, { status: 401 });
  }
}
