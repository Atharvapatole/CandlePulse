import crypto from "node:crypto";
import {
  formatTelegramAlertMessage,
  sendTelegramMessage,
  sha256Hex,
  verifyMetaSignature,
  type BreakoutSignal,
  type SignalDirection,
} from "@candlepulse/core";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import {
  fetchMutation,
  fetchQuery,
  getAppPublicUrl,
  getWorkerSecret,
} from "./convex/server";
import { getDecryptedTelegramConfig } from "./credentials";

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

export function mapMetaStatusToDeliveryStatus(
  metaStatus: string
): "sent" | "delivered" | "read" | "failed" | "unknown" {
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

  const workerSecret = getWorkerSecret();
  const payloadHash = sha256Hex(params.rawBody);
  const statuses = extractMetaStatuses(parsedPayload);

  const externalEventId =
    statuses.length > 0
      ? statuses.map((s) => `${s.id}:${s.status}:${s.timestamp ?? ""}`).join("|")
      : `payload:${payloadHash}`;

  const result = await fetchMutation(api.worker.processWebhookStatuses, {
    workerSecret,
    provider: "meta_whatsapp",
    externalEventId: externalEventId.slice(0, 255),
    payloadHash,
    statuses: statuses.map((st) => {
      const errDetail = st.errors?.[0];
      return {
        providerMessageId: st.id,
        mappedStatus: mapMetaStatusToDeliveryStatus(st.status),
        ...(errDetail?.code !== undefined
          ? { errorCode: String(errDetail.code) }
          : {}),
        ...(errDetail?.message || errDetail?.title
          ? { errorMsg: errDetail.message || errDetail.title }
          : {}),
      };
    }),
  });

  if (result.deduplicated) {
    return { status: 200, body: { ok: true, deduplicated: true } };
  }

  let fallbacksTriggered = 0;
  for (const fb of result.fallbackAlertIds) {
    fallbacksTriggered += 1;
    const [tgDelId, ...reasonParts] = fb.reason.split("|");
    const reason = reasonParts.join("|") || "Meta webhook reported failure";

    const alert = await fetchQuery(api.worker.getAlertForFallbackWebhook, {
      workerSecret,
      alertId: fb.alertId as Id<"alerts">,
    });
    const { credentials } = await getDecryptedTelegramConfig(fb.ownerUserId);
    if (!alert || !credentials) continue;

    const signal: BreakoutSignal = {
      eventKey: alert.eventKey,
      symbol: alert.symbol,
      exchange: alert.exchange,
      timeframe: alert.timeframe,
      signal: alert.signal as SignalDirection,
      price: alert.price,
      previousHigh: alert.previousHigh,
      previousLow: alert.previousLow,
      candleOpenTime: alert.candleOpenTime,
      referenceCandleOpenTime: alert.candleOpenTime - 3_600_000,
      eventTime: alert.eventTime,
    };

    const text = formatTelegramAlertMessage(signal, getAppPublicUrl(), reason);
    const sendRes = await sendTelegramMessage({ credentials, text });

    await fetchMutation(api.worker.updateDeliveryStatus, {
      workerSecret,
      id: tgDelId as Id<"notificationDeliveries">,
      status: sendRes.ok ? "sent" : "failed",
      attemptCount: 1,
      ...(sendRes.providerMessageId
        ? { providerMessageId: sendRes.providerMessageId }
        : {}),
      ...(sendRes.errorCode ? { errorCode: sendRes.errorCode } : {}),
      ...(sendRes.errorMessage ? { lastError: sendRes.errorMessage } : {}),
    });
  }

  return {
    status: 200,
    body: {
      ok: true,
      updatedCount: result.updatedCount,
      fallbacksTriggered,
    },
  };
}
