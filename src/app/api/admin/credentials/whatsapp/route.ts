import { NextResponse } from "next/server";
import {
  DEFAULT_WHATSAPP_TEMPLATE_PARAMS,
  whatsappCredentialsSchema,
} from "@candlepulse/core";
import { requireAdmin, writeAuditLog } from "@/lib/firebase/auth";
import { upsertSystemHealthDoc } from "@/lib/firebase/firestore";
import {
  buildMaskedWhatsAppSummary,
  deleteEncryptedConfig,
  getDecryptedWhatsAppConfig,
  saveEncryptedWhatsAppConfig,
} from "@/lib/credentials";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const { credentials, connected, row } = await getDecryptedWhatsAppConfig(
    auth.ctx.userId
  );
  return NextResponse.json(buildMaskedWhatsAppSummary(credentials, connected, row));
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const rl = checkRateLimit(
    `admin:wa-creds:${auth.ctx.userId}:${getClientIp(request)}`,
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

  const existing = await getDecryptedWhatsAppConfig(auth.ctx.userId);
  const merged = {
    phoneNumberId: body.phoneNumberId ?? existing.credentials?.phoneNumberId ?? "",
    wabaId: body.wabaId ?? existing.credentials?.wabaId ?? "",
    accessToken:
      typeof body.accessToken === "string" && body.accessToken.trim().length > 0
        ? body.accessToken.trim()
        : (existing.credentials?.accessToken ?? ""),
    webhookVerifyToken:
      typeof body.webhookVerifyToken === "string" &&
      body.webhookVerifyToken.trim().length > 0
        ? body.webhookVerifyToken.trim()
        : (existing.credentials?.webhookVerifyToken ?? ""),
    appSecret:
      typeof body.appSecret === "string" && body.appSecret.trim().length > 0
        ? body.appSecret.trim()
        : (existing.credentials?.appSecret ?? ""),
    recipientNumber:
      body.recipientNumber ?? existing.credentials?.recipientNumber ?? "",
    graphApiVersion:
      body.graphApiVersion ?? existing.credentials?.graphApiVersion ?? "v22.0",
    templateName: body.templateName ?? existing.credentials?.templateName ?? "",
    templateLanguage:
      body.templateLanguage ?? existing.credentials?.templateLanguage ?? "en_US",
    templateCategory:
      body.templateCategory ?? existing.credentials?.templateCategory,
    templateParams:
      Array.isArray(body.templateParams) && body.templateParams.length > 0
        ? body.templateParams
        : (existing.credentials?.templateParams ??
          DEFAULT_WHATSAPP_TEMPLATE_PARAMS),
  };

  const parsed = whatsappCredentialsSchema.safeParse(merged);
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
    await saveEncryptedWhatsAppConfig(auth.ctx.userId, parsed.data);
    await writeAuditLog({
      userId: auth.ctx.userId,
      action: "UPDATE_CREDENTIALS",
      resource: "whatsapp",
      metadata: {
        phoneNumberId: parsed.data.phoneNumberId,
        templateName: parsed.data.templateName,
      },
    });

    const updated = await getDecryptedWhatsAppConfig(auth.ctx.userId);
    return NextResponse.json(
      buildMaskedWhatsAppSummary(updated.credentials, updated.connected, updated.row)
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

  await deleteEncryptedConfig(auth.ctx.userId, "whatsapp");
  await upsertSystemHealthDoc({
    component: "whatsapp_api",
    status: "not_configured",
    lastError: null,
  });

  await writeAuditLog({
    userId: auth.ctx.userId,
    action: "DISCONNECT_INTEGRATION",
    resource: "whatsapp",
  });

  return NextResponse.json(buildMaskedWhatsAppSummary(null, false, null));
}
