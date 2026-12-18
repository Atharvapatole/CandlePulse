import crypto from "node:crypto";
import { Query } from "node-appwrite";
import {
  formatTelegramAlertMessage,
  sendTelegramMessage,
  sha256Hex,
  verifyMetaSignature,
  type BreakoutSignal,
  type DeliveryStatus,
  type SignalDirection,
} from "@candlepulse/core";
import { getAppwritePublicConfig } from "./appwrite/config";
import {
  createDeliveryIfAbsent,
  deterministicWebhookDocId,
  getAgentSettingsForUser,
} from "./appwrite/database";
import { getAppwriteAdminServices } from "./appwrite/server";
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

  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();
  const payloadHash = sha256Hex(params.rawBody);
  const statuses = extractMetaStatuses(parsedPayload);

  const externalEventId =
    statuses.length > 0
      ? statuses.map((s) => `${s.id}:${s.status}:${s.timestamp ?? ""}`).join("|")
      : `payload:${payloadHash}`;

  const webhookDocId = deterministicWebhookDocId("meta_whatsapp", externalEventId);

  // Atomic webhook deduplication via deterministic document ID
  try {
    await databases.createDocument(
      cfg.databaseId,
      cfg.collections.webhookEvents,
      webhookDocId,
      {
        provider: "meta_whatsapp",
        externalEventId: externalEventId.slice(0, 255),
        payloadHash,
        processed: false,
        receivedAt: new Date().toISOString(),
      },
      []
    );
  } catch (err) {
    if ((err as { code?: number })?.code === 409) {
      return { status: 200, body: { ok: true, deduplicated: true } };
    }
    throw err;
  }

  let updatedCount = 0;
  let fallbacksTriggered = 0;

  for (const st of statuses) {
    const mappedStatus = mapMetaStatusToDeliveryStatus(st.status);
    const errDetail = st.errors?.[0];
    const errorCode = errDetail?.code !== undefined ? String(errDetail.code) : null;
    const errorMsg = errDetail?.message || errDetail?.title || null;

    const deliveryRes = await databases.listDocuments(
      cfg.databaseId,
      cfg.collections.deliveries,
      [
        Query.equal("providerMessageId", st.id),
        Query.equal("channel", "whatsapp"),
        Query.limit(1),
      ]
    );

    const delivery = deliveryRes.documents[0];
    if (!delivery) continue;

    await databases.updateDocument(
      cfg.databaseId,
      cfg.collections.deliveries,
      delivery.$id,
      {
        status: mappedStatus,
        errorCode,
        lastError: errorMsg,
        updatedAt: new Date().toISOString(),
      }
    );

    updatedCount += 1;
    const deliveryOwner = String(delivery.userId || params.ownerUserId || "");

    if ((mappedStatus === "delivered" || mappedStatus === "read") && deliveryOwner) {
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
        String(delivery.alertId),
        deliveryOwner,
        errorMsg || "Meta webhook reported WhatsApp delivery failure"
      );
      if (triggered) fallbacksTriggered += 1;
    }
  }

  await databases.updateDocument(
    cfg.databaseId,
    cfg.collections.webhookEvents,
    webhookDocId,
    { processed: true }
  );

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
  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();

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

  const alert = await databases
    .getDocument(cfg.databaseId, cfg.collections.alerts, alertId)
    .catch(() => null);

  const { credentials } = await getDecryptedTelegramConfig(ownerUserId || undefined);
  if (!alert || !credentials) return true;

  const signal: BreakoutSignal = {
    eventKey: String(alert.eventKey),
    symbol: String(alert.symbol),
    exchange: String(alert.exchange),
    timeframe: String(alert.timeframe),
    signal: alert.signal as SignalDirection,
    price: Number(alert.price),
    previousHigh: Number(alert.previousHigh),
    previousLow: Number(alert.previousLow),
    candleOpenTime: new Date(String(alert.candleOpenTime)).getTime(),
    referenceCandleOpenTime:
      new Date(String(alert.candleOpenTime)).getTime() - 3_600_000,
    eventTime: new Date(String(alert.eventTime)).getTime(),
  };

  const text = formatTelegramAlertMessage(signal, cfg.appUrl, reason);
  const res = await sendTelegramMessage({ credentials, text });

  await databases.updateDocument(
    cfg.databaseId,
    cfg.collections.deliveries,
    deliveryId,
    {
      status: res.ok ? "sent" : "failed",
      attemptCount: 1,
      providerMessageId: res.providerMessageId ?? null,
      errorCode: res.errorCode ?? null,
      lastError: res.errorMessage ?? null,
      updatedAt: new Date().toISOString(),
    }
  );

  return true;
}
