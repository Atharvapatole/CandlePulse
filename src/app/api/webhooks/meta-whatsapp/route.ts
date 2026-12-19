import { NextResponse } from "next/server";
import { getDecryptedWhatsAppConfig } from "@/lib/credentials";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import {
  processMetaWebhookPost,
  verifyMetaChallenge,
} from "@/lib/webhook-processor";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("hub.mode");
  const verifyToken = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  try {
    const { credentials } = await getDecryptedWhatsAppConfig();
    const expectedToken =
      credentials?.webhookVerifyToken ||
      process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() ||
      "";
    if (!expectedToken) {
      return new Response("Webhook verify token not configured", { status: 403 });
    }

    const result = verifyMetaChallenge({
      mode,
      verifyToken,
      challenge,
      expectedVerifyToken: expectedToken,
    });

    if (!result.ok || !result.challenge) {
      return new Response("Forbidden", { status: 403 });
    }

    return new Response(result.challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  } catch {
    return new Response("Webhook verification failed", { status: 500 });
  }
}

export async function POST(request: Request): Promise<Response> {
  const ip = getClientIp(request);
  const rl = checkRateLimit(`webhook:meta:${ip}`, 120, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const rawBody = await request.text();
  const signatureHeader = request.headers.get("x-hub-signature-256");

  try {
    const { credentials } = await getDecryptedWhatsAppConfig();
    const appSecret =
      credentials?.appSecret || process.env.WHATSAPP_APP_SECRET?.trim() || "";
    if (!appSecret) {
      return NextResponse.json(
        { error: "Meta App Secret is not configured" },
        { status: 401 }
      );
    }

    const result = await processMetaWebhookPost({
      rawBody,
      signatureHeader,
      appSecret,
    });

    return NextResponse.json(result.body, { status: result.status });
  } catch {
    return NextResponse.json(
      { error: "Failed to process webhook payload" },
      { status: 500 }
    );
  }
}
