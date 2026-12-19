import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireAuthUser, writeAuditLog } from "./lib/security";

export const viewer = query({
  args: {},
  handler: async (ctx) => {
    try {
      const { userId, user } = await requireAuthUser(ctx);
      return {
        userId: String(userId),
        email: user.email ?? "",
        name: user.name ?? (user.email ? user.email.split("@")[0] : "Operator"),
        role: (user.role === "admin" ? "admin" : "viewer") as "admin" | "viewer",
      };
    } catch {
      return null;
    }
  },
});

export const updateProfile = mutation({
  args: {
    name: v.string(),
  },
  handler: async (ctx, args) => {
    const { userId } = await requireAuthUser(ctx);
    const trimmed = args.name.trim();
    if (!trimmed || trimmed.length > 120) {
      throw new Error("Name must be between 1 and 120 characters");
    }

    await ctx.db.patch(userId, {
      name: trimmed,
      updatedAt: Date.now(),
    });

    await writeAuditLog(ctx, {
      userId: String(userId),
      action: "UPDATE_PROFILE",
      resource: "users",
    });

    return { ok: true, name: trimmed };
  },
});
