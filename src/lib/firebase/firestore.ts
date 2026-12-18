import { Timestamp } from "firebase-admin/firestore";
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
import { getFirebaseAdminFirestore } from "./admin";
import { FIRESTORE_COLLECTIONS } from "./auth";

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

export function timestampToIso(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof (value as { toDate?: () => Date }).toDate === "function") {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return null;
}

export interface FirestoreAlertRecord {
  id: string;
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

export interface FirestoreDeliveryRecord {
  id: string;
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

export interface FirestoreHealthRecord {
  id: string;
  component: SystemComponent;
  status: ComponentHealthStatus;
  lastHeartbeat: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  metadata: Record<string, unknown>;
  updatedAt: string;
}

export async function resolvePrimaryOwnerUserId(): Promise<string> {
  const db = getFirebaseAdminFirestore();

  const adminSnap = await db
    .collection(FIRESTORE_COLLECTIONS.users)
    .where("role", "==", "admin")
    .limit(1)
    .get();
  if (!adminSnap.empty) {
    const doc = adminSnap.docs[0];
    return String(doc.data().uid || doc.id);
  }

  const settingsSnap = await db
    .collection(FIRESTORE_COLLECTIONS.settings)
    .limit(1)
    .get();
  if (!settingsSnap.empty) {
    const doc = settingsSnap.docs[0];
    return String(doc.data().userId || doc.id);
  }

  return "system";
}

export async function getAgentSettingsForUser(userId?: string): Promise<{
  docId: string | null;
  ownerUserId: string;
  settings: AgentSettingsConfig;
}> {
  const db = getFirebaseAdminFirestore();

  if (userId) {
    const userDoc = await db
      .collection(FIRESTORE_COLLECTIONS.settings)
      .doc(userId)
      .get();
    if (userDoc.exists) {
      return mapSettingsDoc(userDoc.id, userDoc.data() || {}, userId);
    }
  }

  const fallbackSnap = await db
    .collection(FIRESTORE_COLLECTIONS.settings)
    .limit(1)
    .get();
  if (!fallbackSnap.empty) {
    const doc = fallbackSnap.docs[0];
    return mapSettingsDoc(doc.id, doc.data() || {}, userId || doc.id);
  }

  const owner = userId || (await resolvePrimaryOwnerUserId());
  return {
    docId: null,
    ownerUserId: owner,
    settings: { ...DEFAULT_AGENT_SETTINGS },
  };
}

function mapSettingsDoc(
  docId: string,
  data: Record<string, unknown>,
  fallbackOwner: string
): {
  docId: string;
  ownerUserId: string;
  settings: AgentSettingsConfig;
} {
  return {
    docId,
    ownerUserId: String(data.userId || fallbackOwner),
    settings: {
      id: docId,
      symbol: String(data.symbol || DEFAULT_AGENT_SETTINGS.symbol),
      exchange: String(data.exchange || DEFAULT_AGENT_SETTINGS.exchange),
      marketType: String(data.marketType || DEFAULT_AGENT_SETTINGS.marketType),
      timeframe: String(data.timeframe || DEFAULT_AGENT_SETTINGS.timeframe),
      timezone: String(data.timezone || DEFAULT_AGENT_SETTINGS.timezone),
      startTime: String(data.startTime || DEFAULT_AGENT_SETTINGS.startTime),
      endTime: String(data.endTime || DEFAULT_AGENT_SETTINGS.endTime),
      tradingDays: Array.isArray(data.tradingDays)
        ? (data.tradingDays as number[])
        : DEFAULT_AGENT_SETTINGS.tradingDays,
      monitoringEnabled:
        typeof data.monitoringEnabled === "boolean"
          ? data.monitoringEnabled
          : DEFAULT_AGENT_SETTINGS.monitoringEnabled,
      whatsappEnabled:
        typeof data.whatsappEnabled === "boolean"
          ? data.whatsappEnabled
          : DEFAULT_AGENT_SETTINGS.whatsappEnabled,
      telegramEnabled:
        typeof data.telegramEnabled === "boolean"
          ? data.telegramEnabled
          : DEFAULT_AGENT_SETTINGS.telegramEnabled,
      alwaysSendTelegram:
        typeof data.alwaysSendTelegram === "boolean"
          ? data.alwaysSendTelegram
          : DEFAULT_AGENT_SETTINGS.alwaysSendTelegram,
    },
  };
}

export async function upsertAgentSettingsForUser(
  userId: string,
  patch: Partial<AgentSettingsConfig>
): Promise<AgentSettingsConfig> {
  const db = getFirebaseAdminFirestore();
  const current = await getAgentSettingsForUser(userId);
  const merged: AgentSettingsConfig = {
    ...current.settings,
    ...patch,
  };

  const ref = db.collection(FIRESTORE_COLLECTIONS.settings).doc(userId);
  const now = Timestamp.now();

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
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
      updatedAt: now,
      ...(snap.exists ? {} : { createdAt: now }),
    };
    tx.set(ref, payload, { merge: true });
  });

  return { ...merged, id: userId };
}

/**
 * Atomic, concurrency-safe breakout alert + delivery creation in Firestore.
 * Uses deterministic SHA-256 document ID inside a Firestore transaction so
 * concurrent workers/calls cannot create duplicate BUY/SELL alerts per candle.
 */
export async function recordBreakoutAlertAtomic(params: {
  userId: string;
  signal: BreakoutSignal;
  queueWhatsapp: boolean;
  queueTelegram: boolean;
}): Promise<{ inserted: boolean; alertId: string | null }> {
  const db = getFirebaseAdminFirestore();
  const alertId = deterministicAlertDocId(params.signal.eventKey);
  const alertRef = db.collection(FIRESTORE_COLLECTIONS.alerts).doc(alertId);

  const inserted = await db.runTransaction(async (tx) => {
    const existing = await tx.get(alertRef);
    if (existing.exists) {
      return false;
    }

    const now = Timestamp.now();
    tx.create(alertRef, {
      userId: params.userId,
      eventKey: params.signal.eventKey,
      symbol: params.signal.symbol,
      exchange: params.signal.exchange,
      timeframe: params.signal.timeframe,
      signal: params.signal.signal,
      price: params.signal.price,
      previousHigh: params.signal.previousHigh,
      previousLow: params.signal.previousLow,
      candleOpenTime: Timestamp.fromMillis(params.signal.candleOpenTime),
      eventTime: Timestamp.fromMillis(params.signal.eventTime),
      createdAt: now,
    });

    if (params.queueWhatsapp) {
      const waId = deterministicDeliveryDocId(alertId, "whatsapp");
      const waRef = db.collection(FIRESTORE_COLLECTIONS.deliveries).doc(waId);
      tx.create(waRef, {
        userId: params.userId,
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

    if (params.queueTelegram) {
      const tgId = deterministicDeliveryDocId(alertId, "telegram");
      const tgRef = db.collection(FIRESTORE_COLLECTIONS.deliveries).doc(tgId);
      tx.create(tgRef, {
        userId: params.userId,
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

export async function createDeliveryIfAbsent(params: {
  userId: string;
  alertId: string;
  channel: NotificationChannel;
  isFallback: boolean;
  fallbackReason: string | null;
}): Promise<{ created: boolean; deliveryId: string }> {
  const db = getFirebaseAdminFirestore();
  const deliveryId = deterministicDeliveryDocId(params.alertId, params.channel);
  const ref = db.collection(FIRESTORE_COLLECTIONS.deliveries).doc(deliveryId);
  const now = Timestamp.now();

  try {
    await ref.create({
      userId: params.userId,
      alertId: params.alertId,
      channel: params.channel,
      providerMessageId: null,
      status: "pending",
      attemptCount: 0,
      maxAttempts: 5,
      nextRetryAt: now,
      isFallback: params.isFallback,
      fallbackReason: params.fallbackReason,
      errorCode: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    });
    return { created: true, deliveryId };
  } catch (err) {
    const code = (err as { code?: number | string })?.code;
    if (code === 6 || code === "already-exists") {
      return { created: false, deliveryId };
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
  const db = getFirebaseAdminFirestore();
  const ref = db.collection(FIRESTORE_COLLECTIONS.health).doc(params.component);
  const now = Timestamp.now();

  const payload: Record<string, unknown> = {
    component: params.component,
    status: params.status,
    updatedAt: now,
  };
  if (params.lastHeartbeat !== undefined) {
    payload.lastHeartbeat = Timestamp.fromDate(new Date(params.lastHeartbeat));
  }
  if (params.lastSuccessAt !== undefined) {
    payload.lastSuccessAt = Timestamp.fromDate(new Date(params.lastSuccessAt));
  }
  if (params.lastError !== undefined) {
    payload.lastError = params.lastError;
  }
  if (params.metadata !== undefined) {
    payload.metadata = params.metadata;
  }

  await ref.set(payload, { merge: true });
}

export async function listSystemHealthDocs(): Promise<FirestoreHealthRecord[]> {
  const db = getFirebaseAdminFirestore();
  const snap = await db.collection(FIRESTORE_COLLECTIONS.health).limit(20).get();

  return snap.docs.map((doc) => {
    const d = doc.data() || {};
    return {
      id: doc.id,
      component: (d.component || doc.id) as SystemComponent,
      status: (d.status || "offline") as ComponentHealthStatus,
      lastHeartbeat: timestampToIso(d.lastHeartbeat),
      lastSuccessAt: timestampToIso(d.lastSuccessAt),
      lastError: d.lastError ? String(d.lastError) : null,
      metadata:
        d.metadata && typeof d.metadata === "object"
          ? (d.metadata as Record<string, unknown>)
          : {},
      updatedAt: timestampToIso(d.updatedAt) || new Date().toISOString(),
    };
  });
}

export async function listUserAlertsWithDeliveries(params: {
  userId: string;
  limit: number;
}): Promise<
  Array<FirestoreAlertRecord & { deliveries: FirestoreDeliveryRecord[] }>
> {
  const db = getFirebaseAdminFirestore();
  const alertsSnap = await db
    .collection(FIRESTORE_COLLECTIONS.alerts)
    .where("userId", "==", params.userId)
    .orderBy("eventTime", "desc")
    .limit(params.limit)
    .get();

  if (alertsSnap.empty) return [];

  const alerts: FirestoreAlertRecord[] = alertsSnap.docs.map((doc) => {
    const d = doc.data() || {};
    return {
      id: doc.id,
      userId: String(d.userId || params.userId),
      eventKey: String(d.eventKey),
      symbol: String(d.symbol),
      exchange: String(d.exchange),
      timeframe: String(d.timeframe),
      signal: (d.signal === "SELL" ? "SELL" : "BUY") as "BUY" | "SELL",
      price: Number(d.price),
      previousHigh: Number(d.previousHigh),
      previousLow: Number(d.previousLow),
      candleOpenTime:
        timestampToIso(d.candleOpenTime) || new Date().toISOString(),
      eventTime: timestampToIso(d.eventTime) || new Date().toISOString(),
      createdAt: timestampToIso(d.createdAt) || new Date().toISOString(),
    };
  });

  const deliveriesSnap = await db
    .collection(FIRESTORE_COLLECTIONS.deliveries)
    .where("userId", "==", params.userId)
    .orderBy("createdAt", "desc")
    .limit(Math.max(50, params.limit * 2))
    .get();

  const byAlert = new Map<string, FirestoreDeliveryRecord[]>();
  for (const doc of deliveriesSnap.docs) {
    const d = doc.data() || {};
    const alertId = String(d.alertId || "");
    if (!alertId) continue;
    const item: FirestoreDeliveryRecord = {
      id: doc.id,
      userId: String(d.userId || params.userId),
      alertId,
      channel: d.channel as NotificationChannel,
      providerMessageId: d.providerMessageId
        ? String(d.providerMessageId)
        : null,
      status: d.status as DeliveryStatus,
      attemptCount: Number(d.attemptCount || 0),
      maxAttempts: Number(d.maxAttempts || 5),
      nextRetryAt: timestampToIso(d.nextRetryAt),
      isFallback: Boolean(d.isFallback),
      fallbackReason: d.fallbackReason ? String(d.fallbackReason) : null,
      errorCode: d.errorCode ? String(d.errorCode) : null,
      lastError: d.lastError ? String(d.lastError) : null,
      createdAt: timestampToIso(d.createdAt) || new Date().toISOString(),
      updatedAt: timestampToIso(d.updatedAt) || new Date().toISOString(),
    };
    const list = byAlert.get(alertId) ?? [];
    list.push(item);
    byAlert.set(alertId, list);
  }

  return alerts.map((a) => ({
    ...a,
    deliveries: byAlert.get(a.id) ?? [],
  }));
}
