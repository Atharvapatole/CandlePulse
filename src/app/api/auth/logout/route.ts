import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { SESSION_COOKIE_NAME } from "@/lib/appwrite/config";
import { createAppwriteSessionClient } from "@/lib/appwrite/server";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  try {
    const cookieStore = await cookies();
    const secret = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (secret) {
      const { account } = createAppwriteSessionClient(secret);
      await account.deleteSession("current").catch(() => {});
    }
  } catch {
    // ignore errors deleting an already-expired session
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
