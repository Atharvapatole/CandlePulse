import { DEFAULT_AGENT_SETTINGS } from "@candlepulse/core";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { assertWorkerSecret } from "./lib/security";

async function resolveOwnerUserId(
  ctx: QueryCtx | MutationCtx
): Promise<Id<"users"> | null> {
  const admin = await ctx.db
    .query("users")
    .withIndex("by_role", (q) => q.eq("role", "admin"))
    .first();
  if (admin) return admin._id as Id<"users">;

  const anySettings = await ctx.db.query("agentSettings").first();
  if (anySettings) return anySettings.userId as Id<"users">;

  const anyUser = await ctx.db.query("users").first();
  return anyUser ? (anyUser._id as Id<"users">) : null;
}

export const loadAgentSettings = query({
  args: { workerSecret: v.string() },
  handler: async (ctx, args) => {
    assertWorkerSecret(args.workerSecret);
    const doc = await ctx.db.query("agentSettings").first();
    if (!doc) {
      return { ...DEFAULT_AGENT_SETTINGS };
    }
    return {
      id: String(doc._id),
      symbol: doc.symbol,
      exchange: doc.exchange,
      marketType: doc.marketType,
      timeframe: doc.timeframe,
      timezone: doc.timezone,
      startTime: doc.startTime,
      endTime: doc.endTime,
      tradingDays: doc.tradingDays,
      monitoringEnabled: doc.monitoringEnabled,
      whatsappEnabled: doc.whatsappEnabled,
      telegramEnabled: doc.telegramEnabled,
      alwaysSendTelegram: doc.alwaysSendTelegram ?? false,
    };
  },
});

export const getTriggeredSignalsForCandle = query({
  args: {
    workerSecret: v.string(),
    candleOpenTimeMs: v.number(),
  },
  handler: async (ctx, args) => {
    assertWorkerSecret(args.workerSecret);
    const docs = await ctx.db
      .query("alerts")
      .withIndex("by_candleOpenTime", (q) =>
        q.eq("candleOpenTime", args.candleOpenTimeMs)
      )
      .take(10);

    return docs.map((d) => d.signal);
  },
});

/**
 * Atomic, serializable Convex mutation for breakout persistence + delivery queueing.
 * Checks `by_eventKey` index inside the transaction so duplicate signals are impossible.
 */
export const recordBreakoutAlert = mutation({
  args: {
    workerSecret: v.string(),
    eventKey: v.string(),
    symbol: v.string(),
    exchange: v.string(),
    timeframe: v.string(),
    signal: v.union(v.literal("BUY"), v.literal("SELL")),
    price: v.number(),
    previousHigh: v.number(),
    previousLow: v.number(),
    candleOpenTime: v.number(),
    eventTime: v.number(),
    queueWhatsapp: v.boolean(),
    queueTelegram: v.boolean(),
  },
  handler: async (ctx, args) => {
    assertWorkerSecret(args.workerSecret);

    const existing = await ctx.db
      .query("alerts")
      .withIndex("by_eventKey", (q) => q.eq("eventKey", args.eventKey))
      .first();

    if (existing) {
      return { inserted: false, alertId: null };
    }

    const ownerUserId = await resolveOwnerUserId(ctx);
    if (!ownerUserId) {
      throw new Error(
        "No registered user exists in Convex `users` table to own breakout alerts"
      );
    }

    const now = Date.now();
    const alertId = await ctx.db.insert("alerts", {
      userId: ownerUserId,
      eventKey: args.eventKey,
      symbol: args.symbol,
      exchange: args.exchange,
      timeframe: args.timeframe,
      signal: args.signal,
      price: args.price,
      previousHigh: args.previousHigh,
      previousLow: args.previousLow,
      candleOpenTime: args.candleOpenTime,
      eventTime: args.eventTime,
      createdAt: now,
    });

    if (args.queueWhatsapp) {
      await ctx.db.insert("notificationDeliveries", {
        userId: ownerUserId,
        alertId,
        channel: "whatsapp",
        status: "pending",
        attemptCount: 0,
        maxAttempts: 5,
        nextRetryAt: now,
        isFallback: false,
        createdAt: now,
        updatedAt: now,
      });
    }

    if (args.queueTelegram) {
      await ctx.db.insert("notificationDeliveries", {
        userId: ownerUserId,
        alertId,
        channel: "telegram",
        status: "pending",
        attemptCount: 0,
        maxAttempts: 5,
        nextRetryAt: now,
        isFallback: false,
        createdAt: now,
        updatedAt: now,
      });
    }

    return { inserted: true, alertId: String(alertId) };
  },
});

export const fetchDueDeliveries = query({
  args: {
    workerSecret: v.string(),
    nowMs: v.number(),
  },
  handler: async (ctx, args) => {
    assertWorkerSecret(args.workerSecret);
    const pending = await ctx.db
      .query("notificationDeliveries")
      .withIndex("by_status_nextRetryAt", (q) =>
        q.eq("status", "pending").lte("nextRetryAt", args.nowMs)
      )
      .take(25);

    const results = [];
    for (const d of pending) {
      const alert = await ctx.db.get(d.alertId);
      if (!alert) continue;

      results.push({
        id: String(d._id),
        userId: String(d.userId),
        alert_id: String(d.alertId),
        channel: d.channel,
        provider_message_id: d.providerMessageId ?? null,
        status: d.status,
        attempt_count: d.attemptCount,
        max_attempts: d.maxAttempts,
        is_fallback: d.isFallback,
        fallback_reason: d.fallbackReason ?? null,
        alert: {
          id: String(alert._id),
          event_key: alert.eventKey,
          symbol: alert.symbol,
          exchange: alert.exchange,
          timeframe: alert.timeframe,
          signal: alert.signal,
          price: alert.price,
          previous_high: alert.previousHigh,
          previous_low: alert.previousLow,
          candle_open_time: new Date(alert.candleOpenTime).toISOString(),
          event_time: new Date(alert.eventTime).toISOString(),
        },
      });
    }

    return results;
  },
});

export const updateDeliveryStatus = mutation({
  args: {
    workerSecret: v.string(),
    id: v.id("notificationDeliveries"),
    status: v.union(
      v.literal("pending"),
      v.literal("api_accepted"),
      v.literal("sent"),
      v.literal("delivered"),
      v.literal("read"),
      v.literal("failed"),
      v.literal("unknown")
    ),
    attemptCount: v.number(),
    providerMessageId: v.optional(v.string()),
    nextRetryAt: v.optional(v.number()),
    errorCode: v.optional(v.string()),
    lastError: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    assertWorkerSecret(args.workerSecret);
    await ctx.db.patch(args.id, {
      status: args.status,
      attemptCount: args.attemptCount,
      ...(args.providerMessageId !== undefined
        ? { providerMessageId: args.providerMessageId }
        : {}),
      nextRetryAt: args.nextRetryAt,
      errorCode: args.errorCode,
      lastError: args.lastError ? args.lastError.slice(0, 500) : undefined,
      updatedAt: Date.now(),
    });
    return { ok: true };
  },
});

export const queueTelegramFallback = mutation({
  args: {
    workerSecret: v.string(),
    alertId: v.id("alerts"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    assertWorkerSecret(args.workerSecret);

    const existing = await ctx.db
      .query("notificationDeliveries")
      .withIndex("by_alertId_channel", (q) =>
        q.eq("alertId", args.alertId).eq("channel", "telegram")
      )
      .first();

    if (existing) return false;

    const alert = await ctx.db.get(args.alertId);
    if (!alert) return false;

    const now = Date.now();
    await ctx.db.insert("notificationDeliveries", {
      userId: alert.userId,
      alertId: args.alertId,
      channel: "telegram",
      status: "pending",
      attemptCount: 0,
      maxAttempts: 5,
      nextRetryAt: now,
      isFallback: true,
      fallbackReason: args.reason.slice(0, 500),
      createdAt: now,
      updatedAt: now,
    });

    return true;
  },
});

export const markProviderDeliverySuccess = mutation({
  args: {
    workerSecret: v.string(),
    provider: v.union(v.literal("whatsapp"), v.literal("telegram")),
  },
  handler: async (ctx, args) => {
    assertWorkerSecret(args.workerSecret);
    const cred = await ctx.db
      .query("integrationCredentials")
      .withIndex("by_provider", (q) => q.eq("provider", args.provider))
      .first();
    if (!cred) return { ok: false };

    const now = Date.now();
    await ctx.db.patch(cred._id, {
      connected: true,
      lastSuccessDeliveryAt: now,
      lastError: undefined,
      updatedAt: now,
    });
    return { ok: true };
  },
});

export const upsertSystemHealth = mutation({
  args: {
    workerSecret: v.string(),
    component: v.union(
      v.literal("binance_ws"),
      v.literal("market_worker"),
      v.literal("convex_db"),
      v.literal("whatsapp_api"),
      v.literal("telegram_api"),
      v.literal("dashboard_backend")
    ),
    status: v.union(
      v.literal("healthy"),
      v.literal("degraded"),
      v.literal("offline"),
      v.literal("not_configured")
    ),
    lastHeartbeat: v.optional(v.number()),
    lastSuccessAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    clearLastError: v.optional(v.boolean()),
    metadata: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    assertWorkerSecret(args.workerSecret);
    const now = Date.now();

    const existing = await ctx.db
      .query("systemHealth")
      .withIndex("by_component", (q) => q.eq("component", args.component))
      .first();

    const patch: Record<string, unknown> = {
      component: args.component,
      status: args.status,
      updatedAt: now,
    };
    if (args.lastHeartbeat !== undefined)
      patch.lastHeartbeat = args.lastHeartbeat;
    if (args.lastSuccessAt !== undefined)
      patch.lastSuccessAt = args.lastSuccessAt;
    if (args.clearLastError) {
      patch.lastError = undefined;
    } else if (args.lastError !== undefined) {
      patch.lastError = args.lastError.slice(0, 500);
    }
    if (args.metadata !== undefined) patch.metadata = args.metadata;

    if (existing) {
      await ctx.db.patch(existing._id, patch);
    } else {
      await ctx.db.insert("systemHealth", {
        component: args.component,
        status: args.status,
        lastHeartbeat: args.lastHeartbeat,
        lastSuccessAt: args.lastSuccessAt,
        lastError: args.clearLastError ? undefined : args.lastError,
        metadata: args.metadata,
        updatedAt: now,
      });
    }

    return { ok: true };
  },
});

export const processWebhookStatuses = mutation({
  args: {
    workerSecret: v.string(),
    provider: v.string(),
    externalEventId: v.string(),
    payloadHash: v.string(),
    statuses: v.array(
      v.object({
        providerMessageId: v.string(),
        mappedStatus: v.union(
          v.literal("sent"),
          v.literal("delivered"),
          v.literal("read"),
          v.literal("failed"),
          v.literal("unknown")
        ),
        errorCode: v.optional(v.string()),
        errorMsg: v.optional(v.string()),
      })
    ),
  },
  handler: async (ctx, args) => {
    assertWorkerSecret(args.workerSecret);

    const existingEvent = await ctx.db
      .query("webhookEvents")
      .withIndex("by_provider_externalEventId", (q) =>
        q
          .eq("provider", args.provider)
          .eq("externalEventId", args.externalEventId)
      )
      .first();

    if (existingEvent) {
      return { deduplicated: true, updatedCount: 0, fallbackAlertIds: [] };
    }

    const now = Date.now();
    const eventId = await ctx.db.insert("webhookEvents", {
      provider: args.provider,
      externalEventId: args.externalEventId,
      payloadHash: args.payloadHash,
      processed: false,
      receivedAt: now,
    });

    let updatedCount = 0;
    const fallbackAlertIds: Array<{ alertId: string; ownerUserId: string; reason: string }> = [];

    for (const st of args.statuses) {
      const delivery = await ctx.db
        .query("notificationDeliveries")
        .withIndex("by_providerMessageId", (q) =>
          q.eq("providerMessageId", st.providerMessageId)
        )
        .first();

      if (!delivery || delivery.channel !== "whatsapp") continue;

      await ctx.db.patch(delivery._id, {
        status: st.mappedStatus,
        errorCode: st.errorCode,
        lastError: st.errorMsg,
        updatedAt: now,
      });
      updatedCount += 1;

      if (st.mappedStatus === "delivered" || st.mappedStatus === "read") {
        const cred = await ctx.db
          .query("integrationCredentials")
          .withIndex("by_userId_provider", (q) =>
            q.eq("userId", delivery.userId).eq("provider", "whatsapp")
          )
          .first();
        if (cred) {
          await ctx.db.patch(cred._id, {
            connected: true,
            lastSuccessDeliveryAt: now,
            lastError: undefined,
            updatedAt: now,
          });
        }
      }

      if (st.mappedStatus === "failed") {
        const settings = await ctx.db
          .query("agentSettings")
          .withIndex("by_userId", (q) => q.eq("userId", delivery.userId))
          .first();
        if (!settings || settings.telegramEnabled) {
          const existingTg = await ctx.db
            .query("notificationDeliveries")
            .withIndex("by_alertId_channel", (q) =>
              q.eq("alertId", delivery.alertId).eq("channel", "telegram")
            )
            .first();
          if (!existingTg) {
            const reason =
              st.errorMsg || "Meta webhook reported WhatsApp delivery failure";
            const tgDelId = await ctx.db.insert("notificationDeliveries", {
              userId: delivery.userId,
              alertId: delivery.alertId,
              channel: "telegram",
              status: "pending",
              attemptCount: 0,
              maxAttempts: 5,
              nextRetryAt: now,
              isFallback: true,
              fallbackReason: reason,
              createdAt: now,
              updatedAt: now,
            });

            const alert = await ctx.db.get(delivery.alertId);
            if (alert) {
              fallbackAlertIds.push({
                alertId: String(delivery.alertId),
                ownerUserId: String(delivery.userId),
                reason: `${tgDelId}|${reason}`,
              });
            }
          }
        }
      }
    }

    await ctx.db.patch(eventId, { processed: true });

    return { deduplicated: false, updatedCount, fallbackAlertIds };
  },
});

export const getAlertForFallbackWebhook = query({
  args: {
    workerSecret: v.string(),
    alertId: v.id("alerts"),
  },
  handler: async (ctx, args) => {
    assertWorkerSecret(args.workerSecret);
    const alert = await ctx.db.get(args.alertId);
    if (!alert) return null;
    return {
      eventKey: alert.eventKey,
      symbol: alert.symbol,
      exchange: alert.exchange,
      timeframe: alert.timeframe,
      signal: alert.signal,
      price: alert.price,
      previousHigh: alert.previousHigh,
      previousLow: alert.previousLow,
      candleOpenTime: alert.candleOpenTime,
      eventTime: alert.eventTime,
    };
  },
});
