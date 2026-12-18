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

  try {
    const publicAccount = createAppwritePublicServerAccount();
    let session = await publicAccount.createEmailPasswordSession(
      parsed.data.email,
      parsed.data.password
    );

    const { users } = getAppwriteAdminServices();
    const user = await users.get(session.userId);

    // Ensure session secret is available for SSR session cookie validation
    if (!session.secret) {
      session = await users.createSession(session.userId);
    }

    const profile = await ensureUserProfile({
      userId: user.$id,
      email: user.email,
      name: user.name,
      labels: user.labels,
    });

    const response = NextResponse.json({
      ok: true,
      user: {
        userId: user.$id,
        email: profile.email,
        name: profile.name,
        role: profile.role,
      },
    });

    response.cookies.set(SESSION_COOKIE_NAME, session.secret, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });

    return response;
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Invalid email or password";
    return NextResponse.json({ error: msg }, { status: 401 });
  }
}
