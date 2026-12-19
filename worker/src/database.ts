import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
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

export type ConvexWorkerClientLike = Pick<
  ConvexHttpClient,
  "query" | "mutation"
>;

export function deterministicDocId(prefix: string, rawKey: string): string {
  return sha256Hex(`${prefix}:${rawKey}`).slice(0, 32);
}

function toEpochMs(value?: string | number | Date | null): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export class WorkerDatabase {
  public readonly client: ConvexWorkerClientLike;
  private readonly workerSecret: string;

  constructor(
    convexUrl: string,
    workerSecret: string,
    existingClient?: ConvexWorkerClientLike
  ) {
    this.workerSecret = workerSecret;
    this.client = existingClient ?? new ConvexHttpClient(convexUrl);
  }

  public async loadAgentSettings(): Promise<AgentSettingsConfig> {
    const doc = await this.client.query(anyApi.worker.loadAgentSettings, {
      workerSecret: this.workerSecret,
    });
    if (!doc) {
      return { ...DEFAULT_AGENT_SETTINGS };
    }

    return {
      id: typeof doc.id === "string" ? doc.id : undefined,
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
      const doc = await this.client.query(
        anyApi.credentials.getEncryptedCredentialServer,
        {
          workerSecret: this.workerSecret,
          provider: "whatsapp",
        }
      );
      if (!doc || !doc.encryptedCredentials) {
        return { connected: false, credentials: null };
      }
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
      const doc = await this.client.query(
        anyApi.credentials.getEncryptedCredentialServer,
        {
          workerSecret: this.workerSecret,
          provider: "telegram",
        }
      );
      if (!doc || !doc.encryptedCredentials) {
        return { connected: false, credentials: null };
      }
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
    const signals = await this.client.query(
      anyApi.worker.getTriggeredSignalsForCandle,
      {
        workerSecret: this.workerSecret,
        candleOpenTimeMs,
      }
    );
    if (!Array.isArray(signals)) return [];
    return signals.filter(
      (s): s is SignalDirection => s === "BUY" || s === "SELL"
    );
  }

  /**
   * Atomically creates a breakout alert document + initial delivery documents
   * inside a serializable Convex mutation keyed by `eventKey`.
   */
  public async recordBreakoutAlert(
    signal: BreakoutSignal,
    options: { queueWhatsapp: boolean; queueTelegram: boolean }
  ): Promise<{ inserted: boolean; alertId: string | null }> {
    const res = await this.client.mutation(anyApi.worker.recordBreakoutAlert, {
      workerSecret: this.workerSecret,
      eventKey: signal.eventKey,
      symbol: signal.symbol,
      exchange: signal.exchange,
      timeframe: signal.timeframe,
      signal: signal.signal,
      price: signal.price,
      previousHigh: signal.previousHigh,
      previousLow: signal.previousLow,
      candleOpenTime: signal.candleOpenTime,
      eventTime: signal.eventTime,
      queueWhatsapp: options.queueWhatsapp,
      queueTelegram: options.queueTelegram,
    });

    return {
      inserted: Boolean(res?.inserted),
      alertId: res?.alertId ? String(res.alertId) : null,
    };
  }

  public async fetchDueDeliveries(
    nowIso: string
  ): Promise<PendingDeliveryRecord[]> {
    const nowMs = toEpochMs(nowIso) ?? Date.now();
    const rows = await this.client.query(anyApi.worker.fetchDueDeliveries, {
      workerSecret: this.workerSecret,
      nowMs,
    });
    return Array.isArray(rows) ? (rows as PendingDeliveryRecord[]) : [];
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
    await this.client.mutation(anyApi.worker.updateDeliveryStatus, {
      workerSecret: this.workerSecret,
      id: params.id,
      status: params.status,
      attemptCount: params.attemptCount,
      ...(params.providerMessageId
        ? { providerMessageId: params.providerMessageId }
        : {}),
      ...(toEpochMs(params.nextRetryAt) !== undefined
        ? { nextRetryAt: toEpochMs(params.nextRetryAt) }
        : {}),
      ...(params.errorCode ? { errorCode: params.errorCode } : {}),
      ...(params.lastError
        ? { lastError: params.lastError.slice(0, 500) }
        : {}),
    });
  }

  public async queueTelegramFallback(
    alertId: string,
    reason: string
  ): Promise<boolean> {
    const res = await this.client.mutation(anyApi.worker.queueTelegramFallback, {
      workerSecret: this.workerSecret,
      alertId,
      reason: reason.slice(0, 500),
    });
    return Boolean(res);
  }

  public async markProviderDeliverySuccess(
    provider: "whatsapp" | "telegram"
  ): Promise<void> {
    await this.client.mutation(anyApi.worker.markProviderDeliverySuccess, {
      workerSecret: this.workerSecret,
      provider,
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
    await this.client.mutation(anyApi.worker.upsertSystemHealth, {
      workerSecret: this.workerSecret,
      component: params.component,
      status: params.status,
      ...(toEpochMs(params.lastHeartbeat) !== undefined
        ? { lastHeartbeat: toEpochMs(params.lastHeartbeat) }
        : {}),
      ...(toEpochMs(params.lastSuccessAt) !== undefined
        ? { lastSuccessAt: toEpochMs(params.lastSuccessAt) }
        : {}),
      ...(params.lastError === null
        ? { clearLastError: true }
        : params.lastError !== undefined
          ? { lastError: params.lastError.slice(0, 500) }
          : {}),
      ...(params.metadata !== undefined ? { metadata: params.metadata } : {}),
    });
  }
}
