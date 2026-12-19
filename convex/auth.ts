import { Password } from "@convex-dev/auth/providers/Password";
import { convexAuth } from "@convex-dev/auth/server";
import type { MutationCtx } from "./_generated/server";
import { ResendPasswordReset } from "./passwordReset";

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    Password({
      reset: ResendPasswordReset,
      profile(params) {
        return {
          email: String(params.email ?? "").trim().toLowerCase(),
          ...(params.name ? { name: String(params.name).trim() } : {}),
        };
      },
    }),
  ],
  callbacks: {
    async afterUserCreatedOrUpdated(ctx: MutationCtx, args) {
      const user = await ctx.db.get(args.userId);
      if (!user) return;

      const now = Date.now();
      const patch: Record<string, unknown> = {
        authUserId: String(args.userId),
        updatedAt: now,
      };

      if (!user.createdAt) {
        patch.createdAt = now;
      }

      if (!user.role) {
        const existingAdmin = await ctx.db
          .query("users")
          .withIndex("by_role", (q) => q.eq("role", "admin"))
          .first();
        patch.role = existingAdmin ? "viewer" : "admin";
      }

      await ctx.db.patch(args.userId, patch);
    },
  },
});
