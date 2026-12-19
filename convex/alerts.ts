import { DateTime } from "luxon";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { requireAdminUser, requireAuthUser, writeAuditLog } from "./lib/security";

export const listAlerts = query({
  args: {
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { userId } = await requireAuthUser(ctx);
    const maxItems = Math.min(100, Math.max(1, args.limit ?? 50));

    const alerts = await ctx.db
      .query("alerts")
      .withIndex("by_userId_eventTime", (q) => q.eq("userId", userId))
      .order("desc")
      .take(maxItems);

    const deliveries = await ctx.db
      .query("notificationDeliveries")
      .withIndex("by_userId_createdAt", (q) => q.eq("userId", userId))
      .order("desc")
      .take(Math.max(100, maxItems * 2));

    const byAlert = new Map<string, typeof deliveries>();
    for (const d of deliveries) {
      const key = String(d.alertId);
      const list = byAlert.get(key) ?? [];
      list.push(d);
      byAlert.set(key, list);
    }

    return alerts.map((a) => ({
      id: String(a._id),
      event_key: a.eventKey,
      symbol: a.symbol,
      exchange: a.exchange,
      timeframe: a.timeframe,
      signal: a.signal,
      price: a.price,
      previous_high: a.previousHigh,
      previous_low: a.previousLow,
      candle_open_time: new Date(a.candleOpenTime).toISOString(),
      event_time: new Date(a.eventTime).toISOString(),
      created_at: new Date(a.createdAt).toISOString(),
      deliveries: (byAlert.get(String(a._id)) ?? []).map((d) => ({
        id: String(d._id),
        alert_id: String(d.alertId),
        channel: d.channel,
        provider_message_id: d.providerMessageId ?? null,
        status: d.status,
        attempt_count: d.attemptCount,
        max_attempts: d.maxAttempts,
        is_fallback: d.isFallback,
        fallback_reason: d.fallbackReason ?? null,
        error_code: d.errorCode ?? null,
        last_error: d.lastError ?? null,
        created_at: new Date(d.createdAt).toISOString(),
        updated_at: new Date(d.updatedAt).toISOString(),
      })),
    }));
  },
});

export const getStatistics = query({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireAuthUser(ctx);
    const istStartMs = DateTime.now()
      .setZone("Asia/Kolkata")
      .startOf("day")
      .toMillis();

    const [allAlerts, todayBuy, todaySell, allDeliveries] = await Promise.all([
      ctx.db
        .query("alerts")
        .withIndex("by_userId_eventTime", (q) => q.eq("userId", userId))
        .collect(),
      ctx.db
        .query("alerts")
        .withIndex("by_userId_signal_eventTime", (q) =>
          q.eq("userId", userId).eq("signal", "BUY").gte("eventTime", istStartMs)
        )
        .collect(),
      ctx.db
        .query("alerts")
        .withIndex("by_userId_signal_eventTime", (q) =>
          q.eq("userId", userId).eq("signal", "SELL").gte("eventTime", istStartMs)
        )
        .collect(),
      ctx.db
        .query("notificationDeliveries")
        .withIndex("by_userId_createdAt", (q) => q.eq("userId", userId))
        .collect(),
    ]);

    const deliveredStatuses = new Set([
      "api_accepted",
      "sent",
      "delivered",
      "read",
    ]);

    return {
      todayBuySignals: todayBuy.length,
      todaySellSignals: todaySell.length,
      totalAlerts: allAlerts.length,
      whatsappDelivered: allDeliveries.filter(
        (d) => d.channel === "whatsapp" && deliveredStatuses.has(d.status)
      ).length,
      telegramFallbackCount: allDeliveries.filter(
        (d) => d.channel === "telegram" && d.isFallback
      ).length,
      failedDeliveriesCount: allDeliveries.filter(
        (d) => d.status === "failed" || d.status === "unknown"
      ).length,
    };
  },
});

export const retryDelivery = mutation({
  args: {
    deliveryId: v.string(),
  },
  handler: async (ctx, args) => {
    const { userId } = await requireAdminUser(ctx);
    const id = args.deliveryId as Id<"notificationDeliveries">;
    const existing = await ctx.db.get(id);
    if (!existing) {
      throw new Error("Delivery record not found");
    }
    if (existing.userId !== userId) {
      throw new Error("Forbidden: cannot retry another user's delivery");
    }

    const now = Date.now();
    await ctx.db.patch(id, {
      status: "pending",
      maxAttempts: Math.max(existing.maxAttempts, existing.attemptCount + 1),
      nextRetryAt: now,
      lastError: undefined,
      errorCode: undefined,
      updatedAt: now,
    });

    await writeAuditLog(ctx, {
      userId: String(userId),
      action: "MANUAL_RETRY_DELIVERY",
      resource: "notificationDeliveries",
      metadata: { deliveryId: String(id), channel: existing.channel },
    });

    return { ok: true, queued: true };
  },
});
