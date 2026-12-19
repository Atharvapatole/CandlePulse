import { getAuthUserId } from "@convex-dev/auth/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export async function requireAuthUser(
  ctx: QueryCtx | MutationCtx
): Promise<{ userId: Id<"users">; user: Doc<"users"> }> {
  const userId = await getAuthUserId(ctx);
  if (!userId) {
    throw new Error("Authentication required");
  }
  const user = await ctx.db.get(userId);
  if (!user) {
    throw new Error("User profile not found");
  }
  return { userId, user };
}

export async function requireAdminUser(
  ctx: QueryCtx | MutationCtx
): Promise<{ userId: Id<"users">; user: Doc<"users"> }> {
  const { userId, user } = await requireAuthUser(ctx);
  if (user.role !== "admin") {
    throw new Error("Administrator privileges required");
  }
  return { userId, user };
}

/**
 * Constant-time verification of WORKER_SECRET for trusted worker & webhook calls.
 */
export function assertWorkerSecret(providedSecret: string): void {
  const expected = process.env.WORKER_SECRET?.trim();
  if (!expected) {
    throw new Error("WORKER_SECRET is not configured on the Convex deployment");
  }
  if (!providedSecret || providedSecret.length !== expected.length) {
    throw new Error("Unauthorized worker credential");
  }
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ providedSecret.charCodeAt(i);
  }
  if (diff !== 0) {
    throw new Error("Unauthorized worker credential");
  }
}

export async function writeAuditLog(
  ctx: MutationCtx,
  params: {
    userId?: string;
    action: string;
    resource: string;
    metadata?: Record<string, unknown>;
  }
): Promise<void> {
  await ctx.db.insert("auditLogs", {
    userId: params.userId,
    action: params.action,
    resource: params.resource,
    metadata: params.metadata ?? {},
    createdAt: Date.now(),
  });
}
