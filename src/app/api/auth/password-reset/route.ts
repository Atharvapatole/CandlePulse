import { NextResponse } from "next/server";
import { z } from "zod";
import { getAppwritePublicConfig } from "@/lib/appwrite/config";
import { createAppwritePublicServerAccount } from "@/lib/appwrite/server";

export const dynamic = "force-dynamic";

const requestResetSchema = z.object({
  email: z.string().trim().email(),
});

const confirmResetSchema = z.object({
  userId: z.string().trim().min(1),
  secret: z.string().trim().min(1),
  password: z.string().min(8),
});

export async function POST(request: Request): Promise<Response> {
  const body = await request.json().catch(() => null);
  const parsed = requestResetSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Valid email is required" }, { status: 400 });
  }

  try {
    const cfg = getAppwritePublicConfig();
    const account = createAppwritePublicServerAccount();
    await account.createRecovery(
      parsed.data.email,
      `${cfg.appUrl}/reset-password`
    );
    return NextResponse.json({
      ok: true,
      message: "If an account exists for that email, a password reset link was sent.",
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to initiate password recovery",
      },
      { status: 400 }
    );
  }
}

export async function PUT(request: Request): Promise<Response> {
  const body = await request.json().catch(() => null);
  const parsed = confirmResetSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "userId, secret, and password (min 8 chars) are required" },
      { status: 400 }
    );
  }

  try {
    const account = createAppwritePublicServerAccount();
    await account.updateRecovery(
      parsed.data.userId,
      parsed.data.secret,
      parsed.data.password
    );
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to complete password reset",
      },
      { status: 400 }
    );
  }
}
