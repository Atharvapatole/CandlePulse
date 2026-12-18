import { NextResponse } from "next/server";
import { requireUser } from "@/lib/appwrite/auth";
import { listUserAlertsWithDeliveries } from "@/lib/appwrite/database";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit") || 50)));

  const items = await listUserAlertsWithDeliveries({
    userId: auth.ctx.userId,
    role: auth.ctx.role,
    limit,
  });

  const alerts = items.map((a) => ({
    id: a.$id,
    event_key: a.eventKey,
    symbol: a.symbol,
    exchange: a.exchange,
    timeframe: a.timeframe,
    signal: a.signal,
    price: a.price,
    previous_high: a.previousHigh,
    previous_low: a.previousLow,
    candle_open_time: a.candleOpenTime,
    event_time: a.eventTime,
    created_at: a.createdAt,
    deliveries: a.deliveries.map((d) => ({
      id: d.$id,
      alert_id: d.alertId,
      channel: d.channel,
      provider_message_id: d.providerMessageId,
      status: d.status,
      attempt_count: d.attemptCount,
      max_attempts: d.maxAttempts,
      is_fallback: d.isFallback,
      fallback_reason: d.fallbackReason,
      error_code: d.errorCode,
      last_error: d.lastError,
      created_at: d.createdAt,
      updated_at: d.updatedAt,
    })),
  }));

  return NextResponse.json({ alerts });
}
