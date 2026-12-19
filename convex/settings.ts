import { DEFAULT_AGENT_SETTINGS } from "@candlepulse/core";
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireAdminUser, requireAuthUser, writeAuditLog } from "./lib/security";

export const getAgentSettings = query({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireAuthUser(ctx);
    const own = await ctx.db
      .query("agentSettings")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .first();

    const doc = own ?? (await ctx.db.query("agentSettings").first());
    if (!doc) {
      return {
        id: undefined,
        ...DEFAULT_AGENT_SETTINGS,
      };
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

export const updateAgentSettings = mutation({
  args: {
    symbol: v.optional(v.string()),
    exchange: v.optional(v.string()),
    timeframe: v.optional(v.string()),
    timezone: v.optional(v.string()),
    startTime: v.optional(v.string()),
    endTime: v.optional(v.string()),
    tradingDays: v.optional(v.array(v.number())),
    monitoringEnabled: v.optional(v.boolean()),
    whatsappEnabled: v.optional(v.boolean()),
    telegramEnabled: v.optional(v.boolean()),
    alwaysSendTelegram: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { userId } = await requireAdminUser(ctx);
    const now = Date.now();

    const existing = await ctx.db
      .query("agentSettings")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .first();

    if (existing) {
      const patch: Record<string, unknown> = { updatedAt: now };
      if (args.symbol !== undefined) patch.symbol = args.symbol.toUpperCase();
      if (args.exchange !== undefined) patch.exchange = args.exchange.toUpperCase();
      if (args.timeframe !== undefined) patch.timeframe = args.timeframe;
      if (args.timezone !== undefined) patch.timezone = args.timezone;
      if (args.startTime !== undefined) patch.startTime = args.startTime;
      if (args.endTime !== undefined) patch.endTime = args.endTime;
      if (args.tradingDays !== undefined) patch.tradingDays = args.tradingDays;
      if (args.monitoringEnabled !== undefined)
        patch.monitoringEnabled = args.monitoringEnabled;
      if (args.whatsappEnabled !== undefined)
        patch.whatsappEnabled = args.whatsappEnabled;
      if (args.telegramEnabled !== undefined)
        patch.telegramEnabled = args.telegramEnabled;
      if (args.alwaysSendTelegram !== undefined)
        patch.alwaysSendTelegram = args.alwaysSendTelegram;

      await ctx.db.patch(existing._id, patch);
    } else {
      await ctx.db.insert("agentSettings", {
        userId,
        symbol: (args.symbol ?? DEFAULT_AGENT_SETTINGS.symbol).toUpperCase(),
        exchange: (args.exchange ?? DEFAULT_AGENT_SETTINGS.exchange).toUpperCase(),
        marketType: DEFAULT_AGENT_SETTINGS.marketType,
        timeframe: args.timeframe ?? DEFAULT_AGENT_SETTINGS.timeframe,
        timezone: args.timezone ?? DEFAULT_AGENT_SETTINGS.timezone,
        startTime: args.startTime ?? DEFAULT_AGENT_SETTINGS.startTime,
        endTime: args.endTime ?? DEFAULT_AGENT_SETTINGS.endTime,
        tradingDays: args.tradingDays ?? DEFAULT_AGENT_SETTINGS.tradingDays,
        monitoringEnabled:
          args.monitoringEnabled ?? DEFAULT_AGENT_SETTINGS.monitoringEnabled,
        whatsappEnabled:
          args.whatsappEnabled ?? DEFAULT_AGENT_SETTINGS.whatsappEnabled,
        telegramEnabled:
          args.telegramEnabled ?? DEFAULT_AGENT_SETTINGS.telegramEnabled,
        alwaysSendTelegram:
          args.alwaysSendTelegram ?? DEFAULT_AGENT_SETTINGS.alwaysSendTelegram,
        createdAt: now,
        updatedAt: now,
      });
    }

    await writeAuditLog(ctx, {
      userId: String(userId),
      action: "UPDATE_AGENT_SETTINGS",
      resource: "agentSettings",
      metadata: args,
    });

    return { ok: true };
  },
});

export const setMonitoringEnabled = mutation({
  args: {
    enabled: v.boolean(),
  },
  handler: async (ctx, args) => {
    const { userId } = await requireAdminUser(ctx);
    const now = Date.now();

    const existing = await ctx.db
      .query("agentSettings")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        monitoringEnabled: args.enabled,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("agentSettings", {
        userId,
        symbol: DEFAULT_AGENT_SETTINGS.symbol,
        exchange: DEFAULT_AGENT_SETTINGS.exchange,
        marketType: DEFAULT_AGENT_SETTINGS.marketType,
        timeframe: DEFAULT_AGENT_SETTINGS.timeframe,
        timezone: DEFAULT_AGENT_SETTINGS.timezone,
        startTime: DEFAULT_AGENT_SETTINGS.startTime,
        endTime: DEFAULT_AGENT_SETTINGS.endTime,
        tradingDays: DEFAULT_AGENT_SETTINGS.tradingDays,
        monitoringEnabled: args.enabled,
        whatsappEnabled: DEFAULT_AGENT_SETTINGS.whatsappEnabled,
        telegramEnabled: DEFAULT_AGENT_SETTINGS.telegramEnabled,
        alwaysSendTelegram: DEFAULT_AGENT_SETTINGS.alwaysSendTelegram,
        createdAt: now,
        updatedAt: now,
      });
    }

    await writeAuditLog(ctx, {
      userId: String(userId),
      action: args.enabled ? "RESUME_MONITORING" : "PAUSE_MONITORING",
      resource: "agentSettings",
    });

    return { ok: true, monitoringEnabled: args.enabled };
  },
});
