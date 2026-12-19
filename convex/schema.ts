import { authTables } from "@convex-dev/auth/server";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  ...authTables,

  users: defineTable({
    authUserId: v.optional(v.string()),
    email: v.optional(v.string()),
    name: v.optional(v.string()),
    role: v.optional(v.union(v.literal("admin"), v.literal("viewer"))),
    image: v.optional(v.string()),
    emailVerificationTime: v.optional(v.number()),
    phone: v.optional(v.string()),
    phoneVerificationTime: v.optional(v.number()),
    isAnonymous: v.optional(v.boolean()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("email", ["email"])
    .index("by_authUserId", ["authUserId"])
    .index("by_role", ["role"]),

  agentSettings: defineTable({
    userId: v.id("users"),
    symbol: v.string(),
    exchange: v.string(),
    marketType: v.string(),
    timeframe: v.string(),
    timezone: v.string(),
    startTime: v.string(),
    endTime: v.string(),
    tradingDays: v.array(v.number()),
    monitoringEnabled: v.boolean(),
    telegramEnabled: v.boolean(),
    whatsappEnabled: v.boolean(),
    alwaysSendTelegram: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_userId", ["userId"]),

  integrationCredentials: defineTable({
    userId: v.id("users"),
    provider: v.union(v.literal("whatsapp"), v.literal("telegram")),
    encryptedCredentials: v.string(),
    encryptionVersion: v.number(),
    connected: v.boolean(),
    lastVerifiedAt: v.optional(v.number()),
    lastSuccessDeliveryAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId_provider", ["userId", "provider"])
    .index("by_provider", ["provider"]),

  alerts: defineTable({
    userId: v.id("users"),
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
    createdAt: v.number(),
  })
    .index("by_eventKey", ["eventKey"])
    .index("by_userId_eventTime", ["userId", "eventTime"])
    .index("by_userId_signal_eventTime", ["userId", "signal", "eventTime"])
    .index("by_candleOpenTime", ["candleOpenTime"]),

  notificationDeliveries: defineTable({
    userId: v.id("users"),
    alertId: v.id("alerts"),
    channel: v.union(v.literal("whatsapp"), v.literal("telegram")),
    providerMessageId: v.optional(v.string()),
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
    maxAttempts: v.number(),
    nextRetryAt: v.optional(v.number()),
    isFallback: v.boolean(),
    fallbackReason: v.optional(v.string()),
    errorCode: v.optional(v.string()),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_alertId_channel", ["alertId", "channel"])
    .index("by_userId_createdAt", ["userId", "createdAt"])
    .index("by_status_nextRetryAt", ["status", "nextRetryAt"])
    .index("by_providerMessageId", ["providerMessageId"]),

  webhookEvents: defineTable({
    provider: v.string(),
    externalEventId: v.string(),
    payloadHash: v.string(),
    processed: v.boolean(),
    receivedAt: v.number(),
  })
    .index("by_provider_externalEventId", ["provider", "externalEventId"])
    .index("by_receivedAt", ["receivedAt"]),

  systemHealth: defineTable({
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
    metadata: v.optional(v.any()),
    updatedAt: v.number(),
  }).index("by_component", ["component"]),

  auditLogs: defineTable({
    userId: v.optional(v.string()),
    action: v.string(),
    resource: v.string(),
    metadata: v.optional(v.any()),
    createdAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_createdAt", ["createdAt"]),
});
