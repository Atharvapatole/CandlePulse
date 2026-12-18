import { NextResponse } from "next/server";
import { Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { getFirebaseAdminFirestore } from "@/lib/firebase/admin";
import {
  FIRESTORE_COLLECTIONS,
  requireAdmin,
  writeAuditLog,
} from "@/lib/firebase/auth";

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

  const db = getFirebaseAdminFirestore();
  const ref = db
    .collection(FIRESTORE_COLLECTIONS.deliveries)
    .doc(parsed.data.deliveryId);
  const snap = await ref.get();

  if (!snap.exists) {
    return NextResponse.json(
      { error: "Delivery record not found" },
      { status: 404 }
    );
  }

  const existing = snap.data() || {};
  if (existing.userId && existing.userId !== auth.ctx.userId) {
    return NextResponse.json(
      { error: "Forbidden: cannot retry another user's delivery" },
      { status: 403 }
    );
  }

  const attemptCount = Number(existing.attemptCount || 0);
  const maxAttempts = Number(existing.maxAttempts || 5);
  const nextMax = Math.max(maxAttempts, attemptCount + 1);
  const now = Timestamp.now();

  await ref.update({
    status: "pending",
    maxAttempts: nextMax,
    nextRetryAt: now,
    lastError: null,
    errorCode: null,
    updatedAt: now,
  });

  await writeAuditLog({
    userId: auth.ctx.userId,
    action: "MANUAL_RETRY_DELIVERY",
    resource: "notification_deliveries",
    metadata: { deliveryId: snap.id, channel: existing.channel },
  });

  return NextResponse.json({ ok: true, queued: true });
}
