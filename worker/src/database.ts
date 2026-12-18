import { cert, getApp, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp, type Firestore } from "firebase-admin/firestore";
import {
  DEFAULT_AGENT_SETTINGS,
  decryptJson,
  sha256Hex,
  type AgentSettingsConfig,
  type BreakoutSignal,
  type ComponentHealthStatus,
  type DeliveryStatus,
  type NotificationChannel,
  type SignalDirection,
  type SystemComponent,
  type TelegramCredentials,
  type WhatsAppCredentials,
} from "@candlepulse/core";

export interface PendingDeliveryRecord {
  id: string;
  userId: string;
  alert_id: string;
  channel: NotificationChannel;
  provider_message_id: string | null;
  status: DeliveryStatus;
  attempt_count: number;
  max_attempts: number;
  is_fallback: boolean;
  fallback_reason: string | null;
  alert: {
    id: string;
    event_key: string;
    symbol: string;
    exchange: string;
    timeframe: string;
    signal: SignalDirection;
    price: number;
    previous_high: number;
    previous_low: number;
    candle_open_time: string;
    event_time: string;
  };
}

export function deterministicDocId(prefix: string, rawKey: string): string {
  return sha256Hex(`${prefix}:${rawKey}`).slice(0, 32);
}

function normalizePrivateKey(rawKey?: string): string {
  const trimmed = (rawKey ?? "").trim();
  if (!trimmed) return "";
  const unquoted =
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
      ? trimmed.slice(1, -1)
      : trimmed;
  return unquoted.replace(/\\n/g, "\n");
}

function tsToIso(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof (value as { toDate?: () => Date })?.toDate === "function") {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return new Date().toISOString();
}

export class WorkerDatabase {
  public readonly db: Firestore;
  private cachedOwnerUserId: string | null = null;

  constructor(
    projectId: string,
    clientEmail: string,
    privateKey: string,
    existingFirestore?: Firestore
  ) {
    if (existingFirestore) {
      this.db = existingFirestore;
      return;
    }

    const app =
      getApps().length > 0
        ? getApp()
        : initializeApp({
            credential: cert({
              projectId,
              clientEmail,
              privateKey: normalizePrivateKey(privateKey),
            }),
            projectId,
          });
    this.db = getFirestore(app);
  }

  public async resolveOwnerUserId(): Promise<string> {
    if (this.cachedOwnerUserId) return this.cachedOwnerUserId;

    const admins = await this.db
      .collection("users")
      .where("role", "==", "admin")
      .limit(1)
      .get();
    if (!admins.empty) {
      const doc = admins.docs[0];
      this.cachedOwnerUserId = String(doc.data().uid || doc.id);
      return this.cachedOwnerUserId;
    }

    const settingsSnap = await this.db
      .collection("agent_settings")
      .limit(1)
      .get();
    if (!settingsSnap.empty) {
      const doc = settingsSnap.docs[0];
      this.cachedOwnerUserId = String(doc.data().userId || doc.id);
      return this.cachedOwnerUserId;
    }

    return "system";
  }

  public async loadAgentSettings(): Promise<AgentSettingsConfig> {
    const snap = await this.db.collection("agent_settings").limit(1).get();
    if (snap.empty) {
      return { ...DEFAULT_AGENT_SETTINGS };
    }

    const doc = snap.docs[0];
    const d = doc.data() || {};
    if (d.userId || doc.id) {
      this.cachedOwnerUserId = String(d.userId || doc.id);
    }

    return {
      id: doc.id,
      symbol: String(d.symbol || DEFAULT_AGENT_SETTINGS.symbol),
      exchange: String(d.exchange || DEFAULT_AGENT_SETTINGS.exchange),
      marketType: String(d.marketType || DEFAULT_AGENT_SETTINGS.marketType),
      timeframe: String(d.timeframe || DEFAULT_AGENT_SETTINGS.timeframe),
      timezone: String(d.timezone || DEFAULT_AGENT_SETTINGS.timezone),
      startTime: String(d.startTime || DEFAULT_AGENT_SETTINGS.startTime),
      endTime: String(d.endTime || DEFAULT_AGENT_SETTINGS.endTime),
      tradingDays: Array.isArray(d.tradingDays)
        ? (d.tradingDays as number[])
        : DEFAULT_AGENT_SETTINGS.tradingDays,
      monitoringEnabled:
        typeof d.monitoringEnabled === "boolean"
          ? d.monitoringEnabled
          : DEFAULT_AGENT_SETTINGS.monitoringEnabled,
      whatsappEnabled:
        typeof d.whatsappEnabled === "boolean"
          ? d.whatsappEnabled
          : DEFAULT_AGENT_SETTINGS.whatsappEnabled,
      telegramEnabled:
        typeof d.telegramEnabled === "boolean"
          ? d.telegramEnabled
          : DEFAULT_AGENT_SETTINGS.telegramEnabled,
      alwaysSendTelegram:
        typeof d.alwaysSendTelegram === "boolean"
          ? d.alwaysSendTelegram
          : DEFAULT_AGENT_SETTINGS.alwaysSendTelegram,
    };
  }

  public async getDecryptedWhatsAppCredentials(): Promise<{
    connected: boolean;
    credentials: WhatsAppCredentials | null;
  }> {
    try {
      const snap = await this.db
        .collection("integration_credentials")
        .where("provider", "==", "whatsapp")
        .limit(1)
        .get();
      if (snap.empty) return { connected: false, credentials: null };
      const d = snap.docs[0].data() || {};
      const credentials = decryptJson<WhatsAppCredentials>(
        String(d.encryptedCredentials)
      );
      return { connected: Boolean(d.connected), credentials };
    } catch {
      return { connected: false, credentials: null };
    }
  }

  public async getDecryptedTelegramCredentials(): Promise<{
    connected: boolean;
    credentials: TelegramCredentials | null;
  }> {
    try {
      const snap = await this.db
        .collection("integration_credentials")
        .where("provider", "==", "telegram")
        .limit(1)
        .get();
      if (snap.empty) return { connected: false, credentials: null };
      const d = snap.docs[0].data() || {};
      const credentials = decryptJson<TelegramCredentials>(
        String(d.encryptedCredentials)
      );
      return { connected: Boolean(d.connected), credentials };
    } catch {
      return { connected: false, credentials: null };
    }
  }

  public async getTriggeredSignalsForCandle(
    candleOpenTimeMs: number
  ): Promise<SignalDirection[]> {
    const snap = await this.db
      .collection("alerts")
      .where("candleOpenTime", "==", Timestamp.fromMillis(candleOpenTimeMs))
      .limit(10)
      .get();

    return snap.docs
      .map((doc) => doc.data().signal)
      .filter((s): s is SignalDirection => s === "BUY" || s === "SELL");
  }

  /**
   * Atomically creates a breakout alert document + initial delivery documents
   * inside a Firestore transaction using deterministic SHA-256 document IDs.
   */
  public async recordBreakoutAlert(
    signal: BreakoutSignal,
    options: { queueWhatsapp: boolean; queueTelegram: boolean }
  ): Promise<{ inserted: boolean; alertId: string | null }> {
    const ownerUserId = await this.resolveOwnerUserId();
    const alertId = deterministicDocId("alert", signal.eventKey);
    const alertRef = this.db.collection("alerts").doc(alertId);

    const inserted = await this.db.runTransaction(async (tx) => {
      const existing = await tx.get(alertRef);
      if (existing.exists) {
        return false;
      }

      const now = Timestamp.now();
      tx.create(alertRef, {
        userId: ownerUserId,
        eventKey: signal.eventKey,
        symbol: signal.symbol,
        exchange: signal.exchange,
        timeframe: signal.timeframe,
        signal: signal.signal,
        price: signal.price,
        previousHigh: signal.previousHigh,
        previousLow: signal.previousLow,
        candleOpenTime: Timestamp.fromMillis(signal.candleOpenTime),
        eventTime: Timestamp.fromMillis(signal.eventTime),
        createdAt: now,
      });

      if (options.queueWhatsapp) {
        const waId = deterministicDocId("delivery", `${alertId}:whatsapp`);
        tx.create(this.db.collection("notification_deliveries").doc(waId), {
          userId: ownerUserId,
          alertId,
          channel: "whatsapp",
          providerMessageId: null,
          status: "pending",
          attemptCount: 0,
          maxAttempts: 5,
          nextRetryAt: now,
          isFallback: false,
          fallbackReason: null,
          errorCode: null,
          lastError: null,
          createdAt: now,
          updatedAt: now,
        });
      }

      if (options.queueTelegram) {
        const tgId = deterministicDocId("delivery", `${alertId}:telegram`);
        tx.create(this.db.collection("notification_deliveries").doc(tgId), {
          userId: ownerUserId,
          alertId,
          channel: "telegram",
          providerMessageId: null,
          status: "pending",
          attemptCount: 0,
          maxAttempts: 5,
          nextRetryAt: now,
          isFallback: false,
          fallbackReason: null,
          errorCode: null,
          lastError: null,
          createdAt: now,
          updatedAt: now,
        });
      }

      return true;
    });

    return inserted
      ? { inserted: true, alertId }
      : { inserted: false, alertId: null };
  }

  public async fetchDueDeliveries(
    nowIso: string
  ): Promise<PendingDeliveryRecord[]> {
    const snap = await this.db
      .collection("notification_deliveries")
      .where("status", "==", "pending")
      .orderBy("createdAt", "asc")
      .limit(25)
      .get();

    const nowMs = new Date(nowIso).getTime();
    const results: PendingDeliveryRecord[] = [];

    for (const doc of snap.docs) {
      const d = doc.data() || {};
      if (d.nextRetryAt) {
        const retryMs = new Date(tsToIso(d.nextRetryAt)).getTime();
        if (retryMs > nowMs) continue;
      }

      const alertSnap = await this.db
        .collection("alerts")
        .doc(String(d.alertId))
        .get();
      if (!alertSnap.exists) continue;
      const a = alertSnap.data() || {};

      results.push({
        id: doc.id,
        userId: String(d.userId || "system"),
        alert_id: String(d.alertId),
        channel: d.channel as NotificationChannel,
        provider_message_id: d.providerMessageId
          ? String(d.providerMessageId)
          : null,
        status: d.status as DeliveryStatus,
        attempt_count: Number(d.attemptCount || 0),
        max_attempts: Number(d.maxAttempts || 5),
        is_fallback: Boolean(d.isFallback),
        fallback_reason: d.fallbackReason ? String(d.fallbackReason) : null,
        alert: {
          id: alertSnap.id,
          event_key: String(a.eventKey),
          symbol: String(a.symbol),
          exchange: String(a.exchange),
          timeframe: String(a.timeframe),
          signal: a.signal as SignalDirection,
          price: Number(a.price),
          previous_high: Number(a.previousHigh),
          previous_low: Number(a.previousLow),
          candle_open_time: tsToIso(a.candleOpenTime),
          event_time: tsToIso(a.eventTime),
        },
      });
    }

    return results;
  }

  public async updateDeliveryStatus(params: {
    id: string;
    status: DeliveryStatus;
    attemptCount: number;
    providerMessageId?: string | null;
    nextRetryAt?: string | null;
    errorCode?: string | null;
    lastError?: string | null;
  }): Promise<void> {
    const payload: Record<string, unknown> = {
      status: params.status,
      attemptCount: params.attemptCount,
      nextRetryAt: params.nextRetryAt
        ? Timestamp.fromDate(new Date(params.nextRetryAt))
        : null,
      errorCode: params.errorCode ?? null,
      lastError: params.lastError ? params.lastError.slice(0, 500) : null,
      updatedAt: Timestamp.now(),
    };
    if (params.providerMessageId !== undefined) {
      payload.providerMessageId = params.providerMessageId;
    }

    await this.db
      .collection("notification_deliveries")
      .doc(params.id)
      .update(payload);
  }

  /**
   * Atomically queues a Telegram fallback document using deterministic ID
   * (`delivery:<alertId>:telegram`), preventing duplicate fallback alerts.
   */
  public async queueTelegramFallback(
    alertId: string,
    reason: string
  ): Promise<boolean> {
    const ownerUserId = await this.resolveOwnerUserId();
    const deliveryId = deterministicDocId("delivery", `${alertId}:telegram`);
    const ref = this.db.collection("notification_deliveries").doc(deliveryId);
    const now = Timestamp.now();

    try {
      await ref.create({
        userId: ownerUserId,
        alertId,
        channel: "telegram",
        providerMessageId: null,
        status: "pending",
        attemptCount: 0,
        maxAttempts: 5,
        nextRetryAt: now,
        isFallback: true,
        fallbackReason: reason.slice(0, 500),
        errorCode: null,
        lastError: null,
        createdAt: now,
        updatedAt: now,
      });
      return true;
    } catch (err) {
      const code = (err as { code?: number | string })?.code;
      if (code === 6 || code === "already-exists") {
        return false;
      }
      throw err;
    }
  }

  public async markProviderDeliverySuccess(
    provider: NotificationChannel
  ): Promise<void> {
    const snap = await this.db
      .collection("integration_credentials")
      .where("provider", "==", provider)
      .limit(1)
      .get();
    if (snap.empty) return;

    const now = Timestamp.now();
    await snap.docs[0].ref.update({
      connected: true,
      lastSuccessDeliveryAt: now,
      lastError: null,
      updatedAt: now,
    });
  }

  public async upsertSystemHealth(params: {
    component: SystemComponent;
    status: ComponentHealthStatus;
    lastHeartbeat?: string;
    lastSuccessAt?: string;
    lastError?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    const ref = this.db.collection("system_health").doc(params.component);
    const payload: Record<string, unknown> = {
      component: params.component,
      status: params.status,
      updatedAt: Timestamp.now(),
    };
    if (params.lastHeartbeat !== undefined) {
      payload.lastHeartbeat = Timestamp.fromDate(new Date(params.lastHeartbeat));
    }
    if (params.lastSuccessAt !== undefined) {
      payload.lastSuccessAt = Timestamp.fromDate(new Date(params.lastSuccessAt));
    }
    if (params.lastError !== undefined) {
      payload.lastError = params.lastError ? params.lastError.slice(0, 500) : null;
    }
    if (params.metadata !== undefined) {
      payload.metadata = params.metadata;
    }

    await ref.set(payload, { merge: true });
  }
}
