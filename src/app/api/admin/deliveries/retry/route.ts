import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin, writeAuditLog } from "@/lib/appwrite/auth";
import { getAppwritePublicConfig } from "@/lib/appwrite/config";
import { getAppwriteAdminServices } from "@/lib/appwrite/server";

export const dynamic = "force-dynamic";

const retrySchema = z.object({
  deliveryId: z.string().min(4).max(64),
});

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  const parsed = retrySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid deliveryId" }, { status: 400 });
  }

  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();

  let existing;
  try {
    existing = await databases.getDocument(
      cfg.databaseId,
      cfg.collections.deliveries,
      parsed.data.deliveryId
    );
  } catch {
    return NextResponse.json(
      { error: "Delivery record not found" },
      { status: 404 }
    );
  }

  if (existing.userId && existing.userId !== auth.ctx.userId) {
    return NextResponse.json(
      { error: "Forbidden: cannot retry another user's delivery" },
      { status: 403 }
    );
  }

  const attemptCount = Number(existing.attemptCount || 0);
  const maxAttempts = Number(existing.maxAttempts || 5);
  const nextMax = Math.max(maxAttempts, attemptCount + 1);

  await databases.updateDocument(
    cfg.databaseId,
    cfg.collections.deliveries,
    existing.$id,
    {
      status: "pending",
      maxAttempts: nextMax,
      nextRetryAt: new Date().toISOString(),
      lastError: null,
      errorCode: null,
      updatedAt: new Date().toISOString(),
    }
  );

  await writeAuditLog({
    userId: auth.ctx.userId,
    action: "MANUAL_RETRY_DELIVERY",
    resource: "notification_deliveries",
    metadata: { deliveryId: existing.$id, channel: existing.channel },
  });

  return NextResponse.json({ ok: true, queued: true });
}
