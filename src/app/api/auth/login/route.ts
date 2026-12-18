import { NextResponse } from "next/server";
import { z } from "zod";
import { SESSION_COOKIE_NAME } from "@/lib/appwrite/config";
import { ensureUserProfile } from "@/lib/appwrite/auth";
import {
  createAppwritePublicServerAccount,
  getAppwriteAdminServices,
} from "@/lib/appwrite/server";

export const dynamic = "force-dynamic";

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8),
});

export async function POST(request: Request): Promise<Response> {
  const body = await request.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Valid email and password (min 8 chars) are required" },
      { status: 400 }
    );
  }

  let sessionSecret = "";
  let userId = "";
  let userEmail = parsed.data.email;
  let userName = "";
  let userLabels: string[] = [];

  try {
    const publicAccount = createAppwritePublicServerAccount();
    let session = await publicAccount.createEmailPasswordSession(
      parsed.data.email,
      parsed.data.password
    );
    userId = session.userId;

    const { users } = getAppwriteAdminServices();
    const user = await users.get(session.userId);
    userEmail = user.email;
    userName = user.name;
    userLabels = Array.isArray(user.labels) ? user.labels : [];

    // Ensure session secret is available for SSR session cookie validation
    if (!session.secret) {
      session = await users.createSession(session.userId);
    }
    sessionSecret = session.secret;
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Invalid email or password";
    return NextResponse.json({ error: msg }, { status: 401 });
  }

  // Sync user profile in Appwrite DB without blocking valid Appwrite Auth login
  const profile = await ensureUserProfile({
    userId,
    email: userEmail,
    name: userName,
    labels: userLabels,
  });

  const response = NextResponse.json({
    ok: true,
    user: {
      userId,
      email: profile.email,
      name: profile.name,
      role: profile.role,
    },
    ...(profile.dbWarning ? { databaseWarning: profile.dbWarning } : {}),
  });

  response.cookies.set(SESSION_COOKIE_NAME, sessionSecret, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });

  return response;
}
