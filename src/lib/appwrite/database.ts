import { Permission, Query, Role } from "node-appwrite";
import {
  DEFAULT_AGENT_SETTINGS,
  sha256Hex,
  type AgentSettingsConfig,
  type BreakoutSignal,
  type ComponentHealthStatus,
  type DeliveryStatus,
  type NotificationChannel,
  type SystemComponent,
} from "@candlepulse/core";
import { isDatabaseOrCollectionMissingError } from "./auth";
import { getAppwritePublicConfig } from "./config";
import { getAppwriteAdminServices } from "./server";

export function deterministicAlertDocId(eventKey: string): string {
  return sha256Hex(`alert:${eventKey}`).slice(0, 32);
}

export function deterministicDeliveryDocId(
  alertId: string,
  channel: NotificationChannel
): string {
  return sha256Hex(`delivery:${alertId}:${channel}`).slice(0, 32);
}

export function deterministicWebhookDocId(
  provider: string,
  externalEventId: string
): string {
  return sha256Hex(`webhook:${provider}:${externalEventId}`).slice(0, 32);
}

export function deterministicCredentialDocId(
  userId: string,
  provider: string
): string {
  return sha256Hex(`cred:${userId}:${provider}`).slice(0, 32);
}

export function deterministicSettingsDocId(userId: string): string {
  return sha256Hex(`settings:${userId}`).slice(0, 32);
}

export interface AppwriteAlertDoc {
  $id: string;
  userId: string;
  eventKey: string;
  symbol: string;
  exchange: string;
  timeframe: string;
  signal: "BUY" | "SELL";
  price: number;
  previousHigh: number;
  previousLow: number;
  candleOpenTime: string;
  eventTime: string;
  createdAt: string;
}

export interface AppwriteDeliveryDoc {
  $id: string;
  userId: string;
  alertId: string;
  channel: NotificationChannel;
  providerMessageId: string | null;
  status: DeliveryStatus;
  attemptCount: number;
  maxAttempts: number;
  nextRetryAt: string | null;
  isFallback: boolean;
  fallbackReason: string | null;
  errorCode: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AppwriteHealthDoc {
  $id: string;
  component: SystemComponent;
  status: ComponentHealthStatus;
  lastHeartbeat: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  metadataJson: string | null;
  updatedAt: string;
}

/**
 * Resolves the primary admin owner userId for global worker monitoring/alerts.
 */
export async function resolvePrimaryOwnerUserId(): Promise<string> {
  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();

  const admins = await databases.listDocuments(
    cfg.databaseId,
    cfg.collections.users,
    [Query.equal("role", "admin"), Query.limit(1)]
  );
  if (admins.documents[0]) {
    return String(admins.documents[0].userId || admins.documents[0].$id);
  }

  const anySettings = await databases.listDocuments(
    cfg.databaseId,
    cfg.collections.settings,
    [Query.limit(1)]
  );
  if (anySettings.documents[0]?.userId) {
    return String(anySettings.documents[0].userId);
  }

  return "system";
}

export async function getAgentSettingsForUser(
  userId?: string
): Promise<{
  docId: string | null;
  ownerUserId: string;
  settings: AgentSettingsConfig;
  dbWarning?: string | null;
}> {
  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();

  const queries = userId
    ? [Query.equal("userId", userId), Query.limit(1)]
    : [Query.limit(1)];

  let res;
  try {
    res = await databases.listDocuments(
      cfg.databaseId,
      cfg.collections.settings,
      queries
    );

    if (res.documents.length === 0 && userId) {
      // Fallback to global/admin settings if user-specific settings not yet created
      res = await databases.listDocuments(
        cfg.databaseId,
        cfg.collections.settings,
        [Query.limit(1)]
      );
    }
  } catch (err) {
    if (isDatabaseOrCollectionMissingError(err)) {
      const msg =
        err instanceof Error
          ? err.message
          : `Database '${cfg.databaseId}' or settings collection not found`;
      return {
        docId: null,
        ownerUserId: userId || "system",
        settings: { ...DEFAULT_AGENT_SETTINGS },
        dbWarning: msg,
      };
    }
    throw err;
  }

  const doc = res.documents[0];
  if (!doc) {
    const owner = userId || (await resolvePrimaryOwnerUserId());
    return {
      docId: null,
      ownerUserId: owner,
      settings: { ...DEFAULT_AGENT_SETTINGS },
    };
  }

  return {
    docId: doc.$id,
    ownerUserId: String(doc.userId || userId || "system"),
    settings: {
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
    },
  };
}

export async function upsertAgentSettingsForUser(
  userId: string,
  patch: Partial<AgentSettingsConfig>
): Promise<AgentSettingsConfig> {
  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();
  const current = await getAgentSettingsForUser(userId);
  const merged: AgentSettingsConfig = {
    ...current.settings,
    ...patch,
  };

  const nowIso = new Date().toISOString();
  const docId = current.docId || deterministicSettingsDocId(userId);
  const payload = {
    userId,
    symbol: merged.symbol,
    exchange: merged.exchange,
    marketType: merged.marketType,
    timeframe: merged.timeframe,
    timezone: merged.timezone,
    startTime: merged.startTime,
    endTime: merged.endTime,
    tradingDays: merged.tradingDays,
    monitoringEnabled: merged.monitoringEnabled,
    whatsappEnabled: merged.whatsappEnabled,
    telegramEnabled: merged.telegramEnabled,
    alwaysSendTelegram: merged.alwaysSendTelegram,
    updatedAt: nowIso,
  };

  if (current.docId) {
    await databases.updateDocument(
      cfg.databaseId,
      cfg.collections.settings,
      current.docId,
      payload
    );
  } else {
    try {
      await databases.createDocument(
        cfg.databaseId,
        cfg.collections.settings,
        docId,
        {
          ...payload,
          createdAt: nowIso,
        },
        [Permission.read(Role.users())]
      );
    } catch (err) {
      if ((err as { code?: number })?.code === 409) {
        await databases.updateDocument(
          cfg.databaseId,
          cfg.collections.settings,
          docId,
          payload
        );
      } else {
        throw err;
      }
    }
  }

  return { ...merged, id: docId };
}

/**
 * Atomic, concurrency-safe alert persistence in Appwrite.
 * Uses deterministic `$id = sha256(eventKey)` so concurrent inserts collide atomically
 * at Appwrite's primary key layer (HTTP 409) without creating duplicate alerts or deliveries.
 */
export async function recordBreakoutAlertAtomic(params: {
  userId: string;
  signal: BreakoutSignal;
  queueWhatsapp: boolean;
  queueTelegram: boolean;
}): Promise<{ inserted: boolean; alertId: string | null }> {
  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();
  const docId = deterministicAlertDocId(params.signal.eventKey);
  const nowIso = new Date().toISOString();

  const permissions =
    params.userId && params.userId !== "system"
      ? [Permission.read(Role.user(params.userId))]
      : [];

  try {
    await databases.createDocument(
      cfg.databaseId,
      cfg.collections.alerts,
      docId,
      {
        userId: params.userId,
        eventKey: params.signal.eventKey,
        symbol: params.signal.symbol,
        exchange: params.signal.exchange,
        timeframe: params.signal.timeframe,
        signal: params.signal.signal,
        price: params.signal.price,
        previousHigh: params.signal.previousHigh,
        previousLow: params.signal.previousLow,
        candleOpenTime: new Date(params.signal.candleOpenTime).toISOString(),
        eventTime: new Date(params.signal.eventTime).toISOString(),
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

  if (params.queueWhatsapp) {
    await createDeliveryIfAbsent({
      userId: params.userId,
      alertId: docId,
      channel: "whatsapp",
      isFallback: false,
      fallbackReason: null,
    });
  }

  if (params.queueTelegram) {
    await createDeliveryIfAbsent({
      userId: params.userId,
      alertId: docId,
      channel: "telegram",
      isFallback: false,
      fallbackReason: null,
    });
  }

  return { inserted: true, alertId: docId };
}

export async function createDeliveryIfAbsent(params: {
  userId: string;
  alertId: string;
  channel: NotificationChannel;
  isFallback: boolean;
  fallbackReason: string | null;
}): Promise<{ created: boolean; deliveryId: string }> {
  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();
  const docId = deterministicDeliveryDocId(params.alertId, params.channel);
  const nowIso = new Date().toISOString();

  const permissions =
    params.userId && params.userId !== "system"
      ? [Permission.read(Role.user(params.userId))]
      : [];

  try {
    await databases.createDocument(
      cfg.databaseId,
      cfg.collections.deliveries,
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
    return { created: true, deliveryId: docId };
  } catch (err) {
    if ((err as { code?: number })?.code === 409) {
      return { created: false, deliveryId: docId };
    }
    throw err;
  }
}

export async function upsertSystemHealthDoc(params: {
  component: SystemComponent;
  status: ComponentHealthStatus;
  lastHeartbeat?: string;
  lastSuccessAt?: string;
  lastError?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();
  const nowIso = new Date().toISOString();

  const updatePayload: Record<string, unknown> = {
    component: params.component,
    status: params.status,
    updatedAt: nowIso,
  };
  if (params.lastHeartbeat !== undefined) {
    updatePayload.lastHeartbeat = params.lastHeartbeat;
  }
  if (params.lastSuccessAt !== undefined) {
    updatePayload.lastSuccessAt = params.lastSuccessAt;
  }
  if (params.lastError !== undefined) {
    updatePayload.lastError = params.lastError;
  }
  if (params.metadata !== undefined) {
    updatePayload.metadataJson = JSON.stringify(params.metadata).slice(0, 4000);
  }

  try {
    await databases.updateDocument(
      cfg.databaseId,
      cfg.collections.health,
      params.component,
      updatePayload
    );
  } catch (err) {
    if ((err as { code?: number })?.code === 404) {
      await databases.createDocument(
        cfg.databaseId,
        cfg.collections.health,
        params.component,
        {
          lastHeartbeat: null,
          lastSuccessAt: null,
          lastError: null,
          metadataJson: "{}",
          ...updatePayload,
        },
        [Permission.read(Role.users())]
      );
    } else {
      throw err;
    }
  }
}

export async function listSystemHealthDocs(): Promise<AppwriteHealthDoc[]> {
  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();
  try {
    const res = await databases.listDocuments(
      cfg.databaseId,
      cfg.collections.health,
      [Query.limit(20)]
    );
    return res.documents as unknown as AppwriteHealthDoc[];
  } catch (err) {
    if (isDatabaseOrCollectionMissingError(err)) {
      return [];
    }
    throw err;
  }
}

export async function listUserAlertsWithDeliveries(params: {
  userId: string;
  role: "admin" | "viewer";
  limit: number;
}): Promise<Array<AppwriteAlertDoc & { deliveries: AppwriteDeliveryDoc[] }>> {
  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();

  const queries = [
    Query.equal("userId", params.userId),
    Query.orderDesc("eventTime"),
    Query.limit(params.limit),
  ];

  let alertsRes;
  try {
    alertsRes = await databases.listDocuments(
      cfg.databaseId,
      cfg.collections.alerts,
      queries
    );
  } catch (err) {
    if (isDatabaseOrCollectionMissingError(err)) {
      return [];
    }
    throw err;
  }

  const alerts = alertsRes.documents as unknown as AppwriteAlertDoc[];
  if (alerts.length === 0) return [];

  const alertIds = alerts.map((a) => a.$id);
  let deliveries: AppwriteDeliveryDoc[] = [];
  try {
    const deliveriesRes = await databases.listDocuments(
      cfg.databaseId,
      cfg.collections.deliveries,
      [
        Query.equal("userId", params.userId),
        Query.equal("alertId", alertIds),
        Query.limit(250),
      ]
    );
    deliveries = deliveriesRes.documents as unknown as AppwriteDeliveryDoc[];
  } catch (err) {
    if (!isDatabaseOrCollectionMissingError(err)) {
      throw err;
    }
  }
  const byAlert = new Map<string, AppwriteDeliveryDoc[]>();
  for (const d of deliveries) {
    const list = byAlert.get(d.alertId) ?? [];
    list.push(d);
    byAlert.set(d.alertId, list);
  }

  return alerts.map((a) => ({
    ...a,
    deliveries: byAlert.get(a.$id) ?? [],
  }));
}
