import { NextResponse } from "next/server";
import { ID } from "node-appwrite";
import { z } from "zod";
import { SESSION_COOKIE_NAME } from "@/lib/appwrite/config";
import { ensureUserProfile } from "@/lib/appwrite/auth";
import { getAppwriteAdminServices } from "@/lib/appwrite/server";

export const dynamic = "force-dynamic";

const registerSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8, "Password must be at least 8 characters"),
  name: z.string().trim().min(1).max(120).optional(),
});

export async function POST(request: Request): Promise<Response> {
  const body = await request.json().catch(() => null);
  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid registration input", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  let userId = "";
  let userEmail = parsed.data.email;
  let userName = "";
  let userLabels: string[] = [];
  let sessionSecret = "";

  try {
    const { users } = getAppwriteAdminServices();
    const displayName =
      parsed.data.name || parsed.data.email.split("@")[0] || "Operator";

    const user = await users.create(
      ID.unique(),
      parsed.data.email,
      undefined,
      parsed.data.password,
      displayName
    );
    userId = user.$id;
    userEmail = user.email;
    userName = user.name;
    userLabels = Array.isArray(user.labels) ? user.labels : [];

    const session = await users.createSession(user.$id);
    sessionSecret = session.secret;
  } catch (err) {
    const code = (err as { code?: number })?.code;
    const msg =
      err instanceof Error ? err.message : "Failed to register account";
    return NextResponse.json(
      { error: msg },
      { status: code === 409 ? 409 : 400 }
    );
  }

  // Provision profile doc safely without rolling back valid Appwrite Auth session
  const profile = await ensureUserProfile({
    userId,
    email: userEmail,
    name: userName,
    labels: userLabels,
  });

  const response = NextResponse.json(
    {
      ok: true,
      user: {
        userId,
        email: profile.email,
        name: profile.name,
        role: profile.role,
      },
      ...(profile.dbWarning ? { databaseWarning: profile.dbWarning } : {}),
    },
    { status: 201 }
  );

  response.cookies.set(SESSION_COOKIE_NAME, sessionSecret, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });

  return response;
}
