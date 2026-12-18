import crypto from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import {
  formatTelegramAlertMessage,
  sendTelegramMessage,
  sha256Hex,
  verifyMetaSignature,
  type BreakoutSignal,
  type DeliveryStatus,
  type SignalDirection,
} from "@candlepulse/core";
import {
  getAppPublicUrl,
  getFirebaseAdminFirestore,
} from "./firebase/admin";
import { FIRESTORE_COLLECTIONS } from "./firebase/auth";
import {
  createDeliveryIfAbsent,
  deterministicWebhookDocId,
  getAgentSettingsForUser,
  timestampToIso,
} from "./firebase/firestore";
import {
  getDecryptedTelegramConfig,
  updateCredentialVerificationState,
} from "./credentials";

export interface MetaWebhookStatusItem {
  id: string;
  status: string;
  timestamp?: string;
  errors?: Array<{ code?: number; title?: string; message?: string }>;
}

export function verifyMetaChallenge(params: {
  mode: string | null;
  verifyToken: string | null;
  challenge: string | null;
  expectedVerifyToken: string;
}): { ok: boolean; challenge?: string } {
  if (params.mode !== "subscribe" || !params.verifyToken || !params.challenge) {
    return { ok: false };
  }
  const actualBuf = Buffer.from(params.verifyToken, "utf8");
  const expectedBuf = Buffer.from(params.expectedVerifyToken, "utf8");
  if (actualBuf.length !== expectedBuf.length) {
    return { ok: false };
  }
  if (!crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return { ok: false };
  }
  return { ok: true, challenge: params.challenge };
}

export function extractMetaStatuses(payload: unknown): MetaWebhookStatusItem[] {
  const statuses: MetaWebhookStatusItem[] = [];
  if (!payload || typeof payload !== "object") return statuses;
  const root = payload as {
    entry?: Array<{
      changes?: Array<{
        value?: {
          statuses?: MetaWebhookStatusItem[];
        };
      }>;
    }>;
  };

  for (const entry of root.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const st of change.value?.statuses ?? []) {
        if (st && typeof st.id === "string" && typeof st.status === "string") {
          statuses.push(st);
        }
      }
    }
  }
  return statuses;
}

export function mapMetaStatusToDeliveryStatus(metaStatus: string): DeliveryStatus {
  switch (metaStatus.toLowerCase()) {
    case "sent":
      return "sent";
    case "delivered":
      return "delivered";
    case "read":
      return "read";
    case "failed":
      return "failed";
    default:
      return "unknown";
  }
}

export async function processMetaWebhookPost(params: {
  rawBody: string;
  signatureHeader: string | null;
  appSecret: string;
  ownerUserId?: string;
}): Promise<{
  status: number;
  body: Record<string, unknown>;
}> {
  const validSig = verifyMetaSignature(
    params.rawBody,
    params.signatureHeader,
    params.appSecret
  );
  if (!validSig) {
    return { status: 401, body: { error: "Invalid webhook signature" } };
  }

  let parsedPayload: unknown;
  try {
    parsedPayload = JSON.parse(params.rawBody);
  } catch {
    return { status: 400, body: { error: "Invalid JSON payload" } };
  }

  const db = getFirebaseAdminFirestore();
  const payloadHash = sha256Hex(params.rawBody);
  const statuses = extractMetaStatuses(parsedPayload);

  const externalEventId =
    statuses.length > 0
      ? statuses.map((s) => `${s.id}:${s.status}:${s.timestamp ?? ""}`).join("|")
      : `payload:${payloadHash}`;

  const webhookDocId = deterministicWebhookDocId("meta_whatsapp", externalEventId);
  const webhookRef = db
    .collection(FIRESTORE_COLLECTIONS.webhookEvents)
    .doc(webhookDocId);

  try {
    await webhookRef.create({
      provider: "meta_whatsapp",
      externalEventId: externalEventId.slice(0, 255),
      payloadHash,
      processed: false,
      receivedAt: Timestamp.now(),
    });
  } catch (err) {
    const code = (err as { code?: number | string })?.code;
    if (code === 6 || code === "already-exists") {
      return { status: 200, body: { ok: true, deduplicated: true } };
    }
    throw err;
  }

  let updatedCount = 0;
  let fallbacksTriggered = 0;

  for (const st of statuses) {
    const mappedStatus = mapMetaStatusToDeliveryStatus(st.status);
    const errDetail = st.errors?.[0];
    const errorCode =
      errDetail?.code !== undefined ? String(errDetail.code) : null;
    const errorMsg = errDetail?.message || errDetail?.title || null;

    const deliverySnap = await db
      .collection(FIRESTORE_COLLECTIONS.deliveries)
      .where("providerMessageId", "==", st.id)
      .where("channel", "==", "whatsapp")
      .limit(1)
      .get();

    if (deliverySnap.empty) continue;
    const deliveryDoc = deliverySnap.docs[0];
    const deliveryData = deliveryDoc.data() || {};

    await deliveryDoc.ref.update({
      status: mappedStatus,
      errorCode,
      lastError: errorMsg,
      updatedAt: Timestamp.now(),
    });

    updatedCount += 1;
    const deliveryOwner = String(
      deliveryData.userId || params.ownerUserId || ""
    );

    if (
      (mappedStatus === "delivered" || mappedStatus === "read") &&
      deliveryOwner
    ) {
      await updateCredentialVerificationState({
        userId: deliveryOwner,
        provider: "whatsapp",
        connected: true,
        lastSuccessDeliveryAt: new Date().toISOString(),
        lastError: null,
      }).catch(() => {});
    }

    if (mappedStatus === "failed") {
      const triggered = await triggerTelegramFallbackFromWebhook(
        String(deliveryData.alertId),
        deliveryOwner,
        errorMsg || "Meta webhook reported WhatsApp delivery failure"
      );
      if (triggered) fallbacksTriggered += 1;
    }
  }

  await webhookRef.update({ processed: true });

  return {
    status: 200,
    body: {
      ok: true,
      updatedCount,
      fallbacksTriggered,
    },
  };
}

async function triggerTelegramFallbackFromWebhook(
  alertId: string,
  ownerUserId: string,
  reason: string
): Promise<boolean> {
  const db = getFirebaseAdminFirestore();

  const { settings } = await getAgentSettingsForUser(ownerUserId || undefined);
  if (!settings.telegramEnabled) {
    return false;
  }

  const { created, deliveryId } = await createDeliveryIfAbsent({
    userId: ownerUserId || "system",
    alertId,
    channel: "telegram",
    isFallback: true,
    fallbackReason: reason,
  });

  if (!created) return false;

  const alertSnap = await db
    .collection(FIRESTORE_COLLECTIONS.alerts)
    .doc(alertId)
    .get();
  const { credentials } = await getDecryptedTelegramConfig(
    ownerUserId || undefined
  );
  if (!alertSnap.exists || !credentials) return true;

  const a = alertSnap.data() || {};
  const candleOpenIso = timestampToIso(a.candleOpenTime) || new Date().toISOString();
  const eventIso = timestampToIso(a.eventTime) || new Date().toISOString();

  const signal: BreakoutSignal = {
    eventKey: String(a.eventKey),
    symbol: String(a.symbol),
    exchange: String(a.exchange),
    timeframe: String(a.timeframe),
    signal: a.signal as SignalDirection,
    price: Number(a.price),
    previousHigh: Number(a.previousHigh),
    previousLow: Number(a.previousLow),
    candleOpenTime: new Date(candleOpenIso).getTime(),
    referenceCandleOpenTime:
      new Date(candleOpenIso).getTime() - 3_600_000,
    eventTime: new Date(eventIso).getTime(),
  };

  const text = formatTelegramAlertMessage(signal, getAppPublicUrl(), reason);
  const res = await sendTelegramMessage({ credentials, text });

  await db
    .collection(FIRESTORE_COLLECTIONS.deliveries)
    .doc(deliveryId)
    .update({
      status: res.ok ? "sent" : "failed",
      attemptCount: 1,
      providerMessageId: res.providerMessageId ?? null,
      errorCode: res.errorCode ?? null,
      lastError: res.errorMessage ?? null,
      updatedAt: Timestamp.now(),
    });

  return true;
}
