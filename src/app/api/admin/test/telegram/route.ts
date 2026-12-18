import { NextResponse } from "next/server";
import { z } from "zod";
import {
  formatTelegramAlertMessage,
  sendTelegramMessage,
  testTelegramConnection,
  type BreakoutSignal,
} from "@candlepulse/core";
import { requireAdmin, writeAuditLog } from "@/lib/appwrite/auth";
import { getAppwritePublicConfig } from "@/lib/appwrite/config";
import { upsertSystemHealthDoc } from "@/lib/appwrite/database";
import {
  getDecryptedTelegramConfig,
  updateCredentialVerificationState,
} from "@/lib/credentials";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const testRequestSchema = z.object({
  action: z.enum(["connection", "send_test"]).default("connection"),
});

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const rl = checkRateLimit(
    `admin:tg-test:${auth.ctx.userId}:${getClientIp(request)}`,
    10,
    60_000
  );
  if (!rl.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const body = await request.json().catch(() => ({}));
  const parsed = testRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const { credentials } = await getDecryptedTelegramConfig(auth.ctx.userId);
  if (!credentials) {
    return NextResponse.json(
      { error: "Telegram credentials are not configured yet" },
      { status: 400 }
    );
  }

  const nowIso = new Date().toISOString();

  if (parsed.data.action === "connection") {
    const result = await testTelegramConnection({ credentials });

    await updateCredentialVerificationState({
      userId: auth.ctx.userId,
      provider: "telegram",
      connected: result.ok,
      lastVerifiedAt: result.ok ? nowIso : undefined,
      lastError: result.ok ? null : (result.error ?? "Connection test failed"),
    });

    await upsertSystemHealthDoc({
      component: "telegram_api",
      status: result.ok ? "healthy" : "degraded",
      lastSuccessAt: result.ok ? nowIso : undefined,
      lastError: result.ok ? null : (result.error ?? "Connection test failed"),
    });

    await writeAuditLog({
      userId: auth.ctx.userId,
      action: "TEST_TELEGRAM_CONNECTION",
      resource: "telegram",
      metadata: { ok: result.ok, botUsername: result.botUsername },
    });

    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  }

  const nowMs = Date.now();
  const candleOpen = Math.floor(nowMs / 3_600_000) * 3_600_000;
  const sampleSignal: BreakoutSignal = {
    eventKey: `TEST:BTCUSDT:1h:${new Date(candleOpen).toISOString()}:BUY`,
    symbol: "BTCUSDT",
    exchange: "BINANCE_SPOT",
    timeframe: "1h",
    signal: "BUY",
    price: 90500.5,
    previousHigh: 90500.0,
    previousLow: 89800.0,
    candleOpenTime: candleOpen,
    referenceCandleOpenTime: candleOpen - 3_600_000,
    eventTime: nowMs,
  };

  const dashboardUrl = getAppwritePublicConfig().appUrl;
  const text = `${formatTelegramAlertMessage(sampleSignal, dashboardUrl)}\n\n<i>[TEST ALERT from CandlePulse Settings]</i>`;
  const sendRes = await sendTelegramMessage({ credentials, text });

  await updateCredentialVerificationState({
    userId: auth.ctx.userId,
    provider: "telegram",
    connected: sendRes.ok,
    lastVerifiedAt: sendRes.ok ? nowIso : undefined,
    lastSuccessDeliveryAt: sendRes.ok ? nowIso : undefined,
    lastError: sendRes.ok ? null : (sendRes.errorMessage ?? "Test send failed"),
  });

  await upsertSystemHealthDoc({
    component: "telegram_api",
    status: sendRes.ok ? "healthy" : "degraded",
    lastSuccessAt: sendRes.ok ? nowIso : undefined,
    lastError: sendRes.ok ? null : (sendRes.errorMessage ?? "Test send failed"),
  });

  await writeAuditLog({
    userId: auth.ctx.userId,
    action: "SEND_TEST_TELEGRAM",
    resource: "telegram",
    metadata: { ok: sendRes.ok, messageId: sendRes.providerMessageId },
  });

  return NextResponse.json(sendRes, { status: sendRes.ok ? 200 : 400 });
}
