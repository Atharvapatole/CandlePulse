import { Client, Databases, Permission, Query, Role } from "node-appwrite";
import {
  DEFAULT_AGENT_SETTINGS,
  DEFAULT_APPWRITE_DATABASE_ID,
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

export interface AppwriteWorkerCollections {
  databaseId: string;
  users: string;
  settings: string;
  credentials: string;
  alerts: string;
  deliveries: string;
  health: string;
}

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

export class WorkerDatabase {
  public readonly client: Client;
  public readonly databases: Databases;
  public readonly cols: AppwriteWorkerCollections;
  private cachedOwnerUserId: string | null = null;

  constructor(
    endpoint: string,
    projectId: string,
    apiKey: string,
    collections?: Partial<AppwriteWorkerCollections>
  ) {
    this.client = new Client()
      .setEndpoint(endpoint)
      .setProject(projectId)
      .setKey(apiKey);
    this.databases = new Databases(this.client);
    this.cols = {
      databaseId:
        collections?.databaseId ||
        process.env.NEXT_PUBLIC_APPWRITE_DATABASE_ID?.trim() ||
        DEFAULT_APPWRITE_DATABASE_ID,
      users:
        collections?.users ||
        process.env.NEXT_PUBLIC_APPWRITE_USERS_COLLECTION_ID?.trim() ||
        "users",
      settings:
        collections?.settings ||
        process.env.NEXT_PUBLIC_APPWRITE_SETTINGS_COLLECTION_ID?.trim() ||
        "agent_settings",
      credentials:
        collections?.credentials ||
        process.env.NEXT_PUBLIC_APPWRITE_CREDENTIALS_COLLECTION_ID?.trim() ||
        "integration_credentials",
      alerts:
        collections?.alerts ||
        process.env.NEXT_PUBLIC_APPWRITE_ALERTS_COLLECTION_ID?.trim() ||
        "alerts",
      deliveries:
        collections?.deliveries ||
        process.env.NEXT_PUBLIC_APPWRITE_DELIVERIES_COLLECTION_ID?.trim() ||
        "notification_deliveries",
      health:
        collections?.health ||
        process.env.NEXT_PUBLIC_APPWRITE_HEALTH_COLLECTION_ID?.trim() ||
        "system_health",
    };
  }

  public async resolveOwnerUserId(): Promise<string> {
    if (this.cachedOwnerUserId) return this.cachedOwnerUserId;

    const admins = await this.databases.listDocuments(
      this.cols.databaseId,
      this.cols.users,
      [Query.equal("role", "admin"), Query.limit(1)]
    );
    if (admins.documents[0]) {
      this.cachedOwnerUserId = String(
        admins.documents[0].userId || admins.documents[0].$id
      );
      return this.cachedOwnerUserId;
    }

    const settingsList = await this.databases.listDocuments(
      this.cols.databaseId,
      this.cols.settings,
      [Query.limit(1)]
    );
    if (settingsList.documents[0]?.userId) {
      this.cachedOwnerUserId = String(settingsList.documents[0].userId);
      return this.cachedOwnerUserId;
    }

    return "system";
  }

  public async loadAgentSettings(): Promise<AgentSettingsConfig> {
    const res = await this.databases.listDocuments(
      this.cols.databaseId,
      this.cols.settings,
      [Query.limit(1)]
    );

    const doc = res.documents[0];
    if (!doc) {
      return { ...DEFAULT_AGENT_SETTINGS };
    }

    if (doc.userId) {
      this.cachedOwnerUserId = String(doc.userId);
    }

    return {
      id: doc.$id,
      symbol: String(doc.symbol || DEFAULT_AGENT_SETTINGS.symbol),
      exchange: String(doc.exchange || DEFAULT_AGENT_SETTINGS.exchange),
      marketType: String(doc.marketType || DEFAULT_AGENT_SETTINGS.marketType),
      timeframe: String(doc.timeframe || DEFAULT_AGENT_SETTINGS.timeframe),
      timezone: String(doc.timezone || DEFAULT_AGENT_SETTINGS.timezone),
      startTime: String(doc.startTime || DEFAULT_AGENT_SETTINGS.startTime),
      endTime: String(doc.endTime || DEFAULT_AGENT_SETTINGS.endTime),
      tradingDays: Array.isArray(doc.tradingDays)
        ? (doc.tradingDays as number[])
        : DEFAULT_AGENT_SETTINGS.tradingDays,
      monitoringEnabled:
        typeof doc.monitoringEnabled === "boolean"
          ? doc.monitoringEnabled
          : DEFAULT_AGENT_SETTINGS.monitoringEnabled,
      whatsappEnabled:
        typeof doc.whatsappEnabled === "boolean"
          ? doc.whatsappEnabled
          : DEFAULT_AGENT_SETTINGS.whatsappEnabled,
      telegramEnabled:
        typeof doc.telegramEnabled === "boolean"
          ? doc.telegramEnabled
          : DEFAULT_AGENT_SETTINGS.telegramEnabled,
      alwaysSendTelegram:
        typeof doc.alwaysSendTelegram === "boolean"
          ? doc.alwaysSendTelegram
          : DEFAULT_AGENT_SETTINGS.alwaysSendTelegram,
    };
  }

  public async getDecryptedWhatsAppCredentials(): Promise<{
    connected: boolean;
    credentials: WhatsAppCredentials | null;
  }> {
    try {
      const res = await this.databases.listDocuments(
        this.cols.databaseId,
        this.cols.credentials,
        [Query.equal("provider", "whatsapp"), Query.limit(1)]
      );
      const doc = res.documents[0];
      if (!doc) return { connected: false, credentials: null };
      const credentials = decryptJson<WhatsAppCredentials>(
        String(doc.encryptedCredentials)
      );
      return { connected: Boolean(doc.connected), credentials };
    } catch {
      return { connected: false, credentials: null };
    }
  }

  public async getDecryptedTelegramCredentials(): Promise<{
    connected: boolean;
    credentials: TelegramCredentials | null;
  }> {
    try {
      const res = await this.databases.listDocuments(
        this.cols.databaseId,
        this.cols.credentials,
        [Query.equal("provider", "telegram"), Query.limit(1)]
      );
      const doc = res.documents[0];
      if (!doc) return { connected: false, credentials: null };
      const credentials = decryptJson<TelegramCredentials>(
        String(doc.encryptedCredentials)
      );
      return { connected: Boolean(doc.connected), credentials };
    } catch {
      return { connected: false, credentials: null };
    }
  }

  public async getTriggeredSignalsForCandle(
    candleOpenTimeMs: number
  ): Promise<SignalDirection[]> {
    const iso = new Date(candleOpenTimeMs).toISOString();
    const res = await this.databases.listDocuments(
      this.cols.databaseId,
      this.cols.alerts,
      [Query.equal("candleOpenTime", iso), Query.limit(10)]
    );

    return res.documents
      .map((doc) => doc.signal)
      .filter((s): s is SignalDirection => s === "BUY" || s === "SELL");
  }

  public async recordBreakoutAlert(
    signal: BreakoutSignal,
    options: { queueWhatsapp: boolean; queueTelegram: boolean }
  ): Promise<{ inserted: boolean; alertId: string | null }> {
    const ownerUserId = await this.resolveOwnerUserId();
    const docId = deterministicDocId("alert", signal.eventKey);
    const nowIso = new Date().toISOString();
    const permissions =
      ownerUserId !== "system" ? [Permission.read(Role.user(ownerUserId))] : [];

    try {
      await this.databases.createDocument(
        this.cols.databaseId,
        this.cols.alerts,
        docId,
        {
          userId: ownerUserId,
          eventKey: signal.eventKey,
          symbol: signal.symbol,
          exchange: signal.exchange,
          timeframe: signal.timeframe,
          signal: signal.signal,
          price: signal.price,
          previousHigh: signal.previousHigh,
          previousLow: signal.previousLow,
          candleOpenTime: new Date(signal.candleOpenTime).toISOString(),
          eventTime: new Date(signal.eventTime).toISOString(),
          createdAt: nowIso,
        },
        permissions
      );
    } catch (err) {
      if ((err as { code?: number })?.code === 409) {
        return { inserted: false, alertId: null };
      }
      throw err;
    }

    if (options.queueWhatsapp) {
      await this.createDeliveryDoc({
        userId: ownerUserId,
        alertId: docId,
        channel: "whatsapp",
        isFallback: false,
        fallbackReason: null,
      });
    }

    if (options.queueTelegram) {
      await this.createDeliveryDoc({
        userId: ownerUserId,
        alertId: docId,
        channel: "telegram",
        isFallback: false,
        fallbackReason: null,
      });
    }

    return { inserted: true, alertId: docId };
  }

  private async createDeliveryDoc(params: {
    userId: string;
    alertId: string;
    channel: NotificationChannel;
    isFallback: boolean;
    fallbackReason: string | null;
  }): Promise<boolean> {
    const docId = deterministicDocId(
      "delivery",
      `${params.alertId}:${params.channel}`
    );
    const nowIso = new Date().toISOString();
    const permissions =
      params.userId !== "system"
        ? [Permission.read(Role.user(params.userId))]
        : [];

    try {
      await this.databases.createDocument(
        this.cols.databaseId,
        this.cols.deliveries,
        docId,
        {
          userId: params.userId,
          alertId: params.alertId,
          channel: params.channel,
          providerMessageId: null,
          status: "pending",
          attemptCount: 0,
          maxAttempts: 5,
          nextRetryAt: nowIso,
          isFallback: params.isFallback,
          fallbackReason: params.fallbackReason,
          errorCode: null,
          lastError: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        permissions
      );
      return true;
    } catch (err) {
      if ((err as { code?: number })?.code === 409) {
        return false;
      }
      throw err;
    }
  }

  public async fetchDueDeliveries(
    nowIso: string
  ): Promise<PendingDeliveryRecord[]> {
    const res = await this.databases.listDocuments(
      this.cols.databaseId,
      this.cols.deliveries,
      [
        Query.equal("status", "pending"),
        Query.orderAsc("createdAt"),
        Query.limit(25),
      ]
    );

    const nowMs = new Date(nowIso).getTime();
    const dueDocs = res.documents.filter((doc) => {
      if (!doc.nextRetryAt) return true;
      return new Date(String(doc.nextRetryAt)).getTime() <= nowMs;
    });

    const results: PendingDeliveryRecord[] = [];
    for (const d of dueDocs) {
      const alertDoc = await this.databases
        .getDocument(this.cols.databaseId, this.cols.alerts, String(d.alertId))
        .catch(() => null);

      if (!alertDoc) continue;

      results.push({
        id: d.$id,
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
          id: alertDoc.$id,
          event_key: String(alertDoc.eventKey),
          symbol: String(alertDoc.symbol),
          exchange: String(alertDoc.exchange),
          timeframe: String(alertDoc.timeframe),
          signal: alertDoc.signal as SignalDirection,
          price: Number(alertDoc.price),
          previous_high: Number(alertDoc.previousHigh),
          previous_low: Number(alertDoc.previousLow),
          candle_open_time: String(alertDoc.candleOpenTime),
          event_time: String(alertDoc.eventTime),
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
      nextRetryAt: params.nextRetryAt ?? null,
      errorCode: params.errorCode ?? null,
      lastError: params.lastError ? params.lastError.slice(0, 500) : null,
      updatedAt: new Date().toISOString(),
    };
    if (params.providerMessageId !== undefined) {
      payload.providerMessageId = params.providerMessageId;
    }

    await this.databases.updateDocument(
      this.cols.databaseId,
      this.cols.deliveries,
      params.id,
      payload
    );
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
    return this.createDeliveryDoc({
      userId: ownerUserId,
      alertId,
      channel: "telegram",
      isFallback: true,
      fallbackReason: reason.slice(0, 500),
    });
  }

  public async markProviderDeliverySuccess(
    provider: NotificationChannel
  ): Promise<void> {
    const res = await this.databases.listDocuments(
      this.cols.databaseId,
      this.cols.credentials,
      [Query.equal("provider", provider), Query.limit(1)]
    );
    const doc = res.documents[0];
    if (!doc) return;

    const now = new Date().toISOString();
    await this.databases.updateDocument(
      this.cols.databaseId,
      this.cols.credentials,
      doc.$id,
      {
        connected: true,
        lastSuccessDeliveryAt: now,
        lastError: null,
        updatedAt: now,
      }
    );
  }

  public async upsertSystemHealth(params: {
    component: SystemComponent;
    status: ComponentHealthStatus;
    lastHeartbeat?: string;
    lastSuccessAt?: string;
    lastError?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    const nowIso = new Date().toISOString();
    const payload: Record<string, unknown> = {
      component: params.component,
      status: params.status,
      updatedAt: nowIso,
    };
    if (params.lastHeartbeat !== undefined) {
      payload.lastHeartbeat = params.lastHeartbeat;
    }
    if (params.lastSuccessAt !== undefined) {
      payload.lastSuccessAt = params.lastSuccessAt;
    }
    if (params.lastError !== undefined) {
      payload.lastError = params.lastError ? params.lastError.slice(0, 500) : null;
    }
    if (params.metadata !== undefined) {
      payload.metadataJson = JSON.stringify(params.metadata).slice(0, 4000);
    }

    try {
      await this.databases.updateDocument(
        this.cols.databaseId,
        this.cols.health,
        params.component,
        payload
      );
    } catch (err) {
      if ((err as { code?: number })?.code === 404) {
        await this.databases.createDocument(
          this.cols.databaseId,
          this.cols.health,
          params.component,
          {
            lastHeartbeat: null,
            lastSuccessAt: null,
            lastError: null,
            metadataJson: "{}",
            ...payload,
          },
          [Permission.read(Role.users())]
        );
      } else {
        throw err;
      }
    }
  }
}
