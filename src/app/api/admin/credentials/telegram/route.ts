import { NextResponse } from "next/server";
import { telegramCredentialsSchema } from "@candlepulse/core";
import { requireAdmin, writeAuditLog } from "@/lib/firebase/auth";
import { upsertSystemHealthDoc } from "@/lib/firebase/firestore";
import {
  buildMaskedTelegramSummary,
  deleteEncryptedConfig,
  getDecryptedTelegramConfig,
  saveEncryptedTelegramConfig,
} from "@/lib/credentials";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const { credentials, connected, row } = await getDecryptedTelegramConfig(
    auth.ctx.userId
  );
  return NextResponse.json(buildMaskedTelegramSummary(credentials, connected, row));
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const rl = checkRateLimit(
    `admin:tg-creds:${auth.ctx.userId}:${getClientIp(request)}`,
    20,
    60_000
  );
  if (!rl.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const existing = await getDecryptedTelegramConfig(auth.ctx.userId);
  const merged = {
    botToken:
      typeof body.botToken === "string" && body.botToken.trim().length > 0
        ? body.botToken.trim()
        : (existing.credentials?.botToken ?? ""),
    chatId: body.chatId ?? existing.credentials?.chatId ?? "",
  };

  const parsed = telegramCredentialsSchema.safeParse(merged);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  try {
    await saveEncryptedTelegramConfig(auth.ctx.userId, parsed.data);
    await writeAuditLog({
      userId: auth.ctx.userId,
      action: "UPDATE_CREDENTIALS",
      resource: "telegram",
      metadata: { chatId: parsed.data.chatId },
    });

    const updated = await getDecryptedTelegramConfig(auth.ctx.userId);
    return NextResponse.json(
      buildMaskedTelegramSummary(updated.credentials, updated.connected, updated.row)
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to encrypt and save credentials",
      },
      { status: 500 }
    );
  }
}

export async function DELETE(): Promise<Response> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  await deleteEncryptedConfig(auth.ctx.userId, "telegram");
  await upsertSystemHealthDoc({
    component: "telegram_api",
    status: "not_configured",
    lastError: null,
  });

  await writeAuditLog({
    userId: auth.ctx.userId,
    action: "DISCONNECT_INTEGRATION",
    resource: "telegram",
  });

  return NextResponse.json(buildMaskedTelegramSummary(null, false, null));
}
