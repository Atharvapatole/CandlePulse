import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import {
  assertWorkerSecret,
  requireAdminUser,
  writeAuditLog,
} from "./lib/security";

/**
 * Safe metadata-only summary for admin UI. Never returns `encryptedCredentials`.
 */
export const getIntegrationStatusSummary = query({
  args: {},
  handler: async (ctx) => {
    const { userId } = await requireAdminUser(ctx);
    const rows = await ctx.db
      .query("integrationCredentials")
      .withIndex("by_userId_provider", (q) => q.eq("userId", userId))
      .collect();

    const wa = rows.find((r) => r.provider === "whatsapp");
    const tg = rows.find((r) => r.provider === "telegram");

    return {
      whatsapp: {
        configured: Boolean(wa),
        connected: Boolean(wa?.connected),
        lastVerifiedAt: wa?.lastVerifiedAt
          ? new Date(wa.lastVerifiedAt).toISOString()
          : null,
        lastSuccessDeliveryAt: wa?.lastSuccessDeliveryAt
          ? new Date(wa.lastSuccessDeliveryAt).toISOString()
          : null,
        lastError: wa?.lastError ?? null,
      },
      telegram: {
        configured: Boolean(tg),
        connected: Boolean(tg?.connected),
        lastVerifiedAt: tg?.lastVerifiedAt
          ? new Date(tg.lastVerifiedAt).toISOString()
          : null,
        lastSuccessDeliveryAt: tg?.lastSuccessDeliveryAt
          ? new Date(tg.lastSuccessDeliveryAt).toISOString()
          : null,
        lastError: tg?.lastError ?? null,
      },
    };
  },
});

/**
 * Server-only query protected by WORKER_SECRET so encrypted ciphertext
 * is never readable by browser sessions.
 */
export const getEncryptedCredentialServer = query({
  args: {
    workerSecret: v.string(),
    provider: v.union(v.literal("whatsapp"), v.literal("telegram")),
    userId: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    assertWorkerSecret(args.workerSecret);

    const doc = args.userId
      ? await ctx.db
          .query("integrationCredentials")
          .withIndex("by_userId_provider", (q) =>
            q.eq("userId", args.userId!).eq("provider", args.provider)
          )
          .first()
      : await ctx.db
          .query("integrationCredentials")
          .withIndex("by_provider", (q) => q.eq("provider", args.provider))
          .first();

    if (!doc) return null;

    return {
      id: String(doc._id),
      userId: String(doc.userId),
      provider: doc.provider,
      encryptedCredentials: doc.encryptedCredentials,
      connected: doc.connected,
      lastVerifiedAt: doc.lastVerifiedAt
        ? new Date(doc.lastVerifiedAt).toISOString()
        : null,
      lastSuccessDeliveryAt: doc.lastSuccessDeliveryAt
        ? new Date(doc.lastSuccessDeliveryAt).toISOString()
        : null,
      lastError: doc.lastError ?? null,
    };
  },
});

export const saveEncryptedCredentialServer = mutation({
  args: {
    workerSecret: v.string(),
    userId: v.id("users"),
    provider: v.union(v.literal("whatsapp"), v.literal("telegram")),
    encryptedCredentials: v.string(),
    encryptionVersion: v.number(),
    auditMetadata: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    assertWorkerSecret(args.workerSecret);
    const now = Date.now();

    const existing = await ctx.db
      .query("integrationCredentials")
      .withIndex("by_userId_provider", (q) =>
        q.eq("userId", args.userId).eq("provider", args.provider)
      )
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        encryptedCredentials: args.encryptedCredentials,
        encryptionVersion: args.encryptionVersion,
        connected: false,
        lastError: undefined,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("integrationCredentials", {
        userId: args.userId,
        provider: args.provider,
        encryptedCredentials: args.encryptedCredentials,
        encryptionVersion: args.encryptionVersion,
        connected: false,
        createdAt: now,
        updatedAt: now,
      });
    }

    const component: "whatsapp_api" | "telegram_api" =
      args.provider === "whatsapp" ? "whatsapp_api" : "telegram_api";
    const healthDoc = await ctx.db
      .query("systemHealth")
      .withIndex("by_component", (q) => q.eq("component", component))
      .first();
    if (healthDoc) {
      await ctx.db.patch(healthDoc._id, {
        status: "degraded",
        lastError: "Pending connection test",
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("systemHealth", {
        component,
        status: "degraded",
        lastError: "Pending connection test",
        updatedAt: now,
      });
    }

    await writeAuditLog(ctx, {
      userId: String(args.userId),
      action: "UPDATE_CREDENTIALS",
      resource: args.provider,
      metadata: (args.auditMetadata as Record<string, unknown>) ?? {},
    });

    return { ok: true };
  },
});

export const updateCredentialVerificationServer = mutation({
  args: {
    workerSecret: v.string(),
    userId: v.id("users"),
    provider: v.union(v.literal("whatsapp"), v.literal("telegram")),
    connected: v.boolean(),
    lastVerifiedAt: v.optional(v.number()),
    lastSuccessDeliveryAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    clearLastError: v.optional(v.boolean()),
    auditAction: v.optional(v.string()),
    auditMetadata: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    assertWorkerSecret(args.workerSecret);
    const now = Date.now();

    const doc = await ctx.db
      .query("integrationCredentials")
      .withIndex("by_userId_provider", (q) =>
        q.eq("userId", args.userId).eq("provider", args.provider)
      )
      .first();

    if (doc) {
      const patch: Record<string, unknown> = {
        connected: args.connected,
        updatedAt: now,
      };
      if (args.lastVerifiedAt !== undefined)
        patch.lastVerifiedAt = args.lastVerifiedAt;
      if (args.lastSuccessDeliveryAt !== undefined)
        patch.lastSuccessDeliveryAt = args.lastSuccessDeliveryAt;
      if (args.clearLastError) {
        patch.lastError = undefined;
      } else if (args.lastError !== undefined) {
        patch.lastError = args.lastError;
      }
      await ctx.db.patch(doc._id, patch);
    }

    const component: "whatsapp_api" | "telegram_api" =
      args.provider === "whatsapp" ? "whatsapp_api" : "telegram_api";
    const healthDoc = await ctx.db
      .query("systemHealth")
      .withIndex("by_component", (q) => q.eq("component", component))
      .first();
    const healthPatch = {
      component,
      status: args.connected ? ("healthy" as const) : ("degraded" as const),
      ...(args.connected ? { lastSuccessAt: now } : {}),
      lastError: args.clearLastError ? undefined : args.lastError,
      updatedAt: now,
    };
    if (healthDoc) {
      await ctx.db.patch(healthDoc._id, healthPatch);
    } else {
      await ctx.db.insert("systemHealth", healthPatch);
    }

    if (args.auditAction) {
      await writeAuditLog(ctx, {
        userId: String(args.userId),
        action: args.auditAction,
        resource: args.provider,
        metadata: (args.auditMetadata as Record<string, unknown>) ?? {},
      });
    }

    return { ok: true };
  },
});

export const deleteCredentialServer = mutation({
  args: {
    workerSecret: v.string(),
    userId: v.id("users"),
    provider: v.union(v.literal("whatsapp"), v.literal("telegram")),
  },
  handler: async (ctx, args) => {
    assertWorkerSecret(args.workerSecret);
    const now = Date.now();

    const doc = await ctx.db
      .query("integrationCredentials")
      .withIndex("by_userId_provider", (q) =>
        q.eq("userId", args.userId).eq("provider", args.provider)
      )
      .first();
    if (doc) {
      await ctx.db.delete(doc._id);
    }

    const component: "whatsapp_api" | "telegram_api" =
      args.provider === "whatsapp" ? "whatsapp_api" : "telegram_api";
    const healthDoc = await ctx.db
      .query("systemHealth")
      .withIndex("by_component", (q) => q.eq("component", component))
      .first();
    if (healthDoc) {
      await ctx.db.patch(healthDoc._id, {
        status: "not_configured",
        lastError: undefined,
        updatedAt: now,
      });
    }

    await writeAuditLog(ctx, {
      userId: String(args.userId),
      action: "DISCONNECT_INTEGRATION",
      resource: args.provider,
    });

    return { ok: true };
  },
});
