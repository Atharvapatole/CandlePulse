#!/usr/bin/env node
/**
 * Idempotent Appwrite Database, Collection, Attribute, Index & Seed Provisioning Script.
 * Safe to run repeatedly against Appwrite Cloud or Self-Hosted Appwrite.
 *
 * Usage:
 *   NEXT_PUBLIC_APPWRITE_ENDPOINT=... \
 *   NEXT_PUBLIC_APPWRITE_PROJECT_ID=... \
 *   APPWRITE_API_KEY=... \
 *   node scripts/appwrite-init.mjs
 */

import { Client, Databases, DatabasesIndexType, Permission, Role } from "node-appwrite";

const endpoint = process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT?.trim() || "https://cloud.appwrite.io/v1";
const projectId = process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID?.trim();
const apiKey = process.env.APPWRITE_API_KEY?.trim();
const databaseId = process.env.NEXT_PUBLIC_APPWRITE_DATABASE_ID?.trim() || "candlepulse_db";

const COLLECTIONS = {
  users: process.env.NEXT_PUBLIC_APPWRITE_USERS_COLLECTION_ID?.trim() || "users",
  settings: process.env.NEXT_PUBLIC_APPWRITE_SETTINGS_COLLECTION_ID?.trim() || "agent_settings",
  credentials:
    process.env.NEXT_PUBLIC_APPWRITE_CREDENTIALS_COLLECTION_ID?.trim() ||
    "integration_credentials",
  alerts: process.env.NEXT_PUBLIC_APPWRITE_ALERTS_COLLECTION_ID?.trim() || "alerts",
  deliveries:
    process.env.NEXT_PUBLIC_APPWRITE_DELIVERIES_COLLECTION_ID?.trim() ||
    "notification_deliveries",
  webhookEvents:
    process.env.NEXT_PUBLIC_APPWRITE_WEBHOOK_EVENTS_COLLECTION_ID?.trim() ||
    "webhook_events",
  health: process.env.NEXT_PUBLIC_APPWRITE_HEALTH_COLLECTION_ID?.trim() || "system_health",
  audit: process.env.NEXT_PUBLIC_APPWRITE_AUDIT_COLLECTION_ID?.trim() || "audit_logs",
};

if (!projectId || !apiKey) {
  console.error(
    "Missing NEXT_PUBLIC_APPWRITE_PROJECT_ID or APPWRITE_API_KEY environment variables."
  );
  process.exit(1);
}

const client = new Client().setEndpoint(endpoint).setProject(projectId).setKey(apiKey);
const databases = new Databases(client);

async function ignoreConflict(fn, label) {
  try {
    await fn();
    console.log(`[created] ${label}`);
  } catch (err) {
    if (err && (err.code === 409 || String(err.message).toLowerCase().includes("already exists"))) {
      console.log(`[exists]  ${label}`);
      return;
    }
    throw err;
  }
}

async function waitForAttributesAvailable(collectionId, keys) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const res = await databases.listAttributes(databaseId, collectionId);
    const byKey = new Map(res.attributes.map((a) => [a.key, a.status]));
    const pending = keys.filter((k) => byKey.get(k) !== "available");
    if (pending.length === 0) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Timed out waiting for attributes on collection ${collectionId}`);
}

async function ensureCollection(id, name, permissions, documentSecurity) {
  await ignoreConflict(
    () => databases.createCollection(databaseId, id, name, permissions, documentSecurity),
    `collection ${id}`
  );
}

async function ensureAttributesAndIndexes(collectionId, attributes, indexes) {
  const keys = [];
  for (const attr of attributes) {
    keys.push(attr.key);
    await ignoreConflict(async () => {
      if (attr.type === "string") {
        await databases.createStringAttribute(
          databaseId,
          collectionId,
          attr.key,
          attr.size,
          attr.required,
          attr.default ?? undefined,
          attr.array ?? false
        );
      } else if (attr.type === "integer") {
        await databases.createIntegerAttribute(
          databaseId,
          collectionId,
          attr.key,
          attr.required,
          attr.min ?? undefined,
          attr.max ?? undefined,
          attr.default ?? undefined,
          attr.array ?? false
        );
      } else if (attr.type === "float") {
        await databases.createFloatAttribute(
          databaseId,
          collectionId,
          attr.key,
          attr.required,
          undefined,
          undefined,
          attr.default ?? undefined,
          attr.array ?? false
        );
      } else if (attr.type === "boolean") {
        await databases.createBooleanAttribute(
          databaseId,
          collectionId,
          attr.key,
          attr.required,
          attr.default ?? undefined,
          attr.array ?? false
        );
      }
    }, `${collectionId}.${attr.key}`);
  }

  await waitForAttributesAvailable(collectionId, keys);

  for (const idx of indexes) {
    await ignoreConflict(
      () =>
        databases.createIndex(
          databaseId,
          collectionId,
          idx.key,
          idx.type,
          idx.attributes,
          idx.orders
        ),
      `index ${collectionId}.${idx.key}`
    );
  }
}

async function seedHealthBaseline() {
  const components = [
    ["binance_ws", "offline"],
    ["market_worker", "offline"],
    ["appwrite_db", "healthy"],
    ["whatsapp_api", "not_configured"],
    ["telegram_api", "not_configured"],
    ["dashboard_backend", "healthy"],
  ];

  const nowIso = new Date().toISOString();
  for (const [component, status] of components) {
    await ignoreConflict(
      () =>
        databases.createDocument(
          databaseId,
          COLLECTIONS.health,
          component,
          {
            component,
            status,
            lastHeartbeat: null,
            lastSuccessAt: status === "healthy" ? nowIso : null,
            lastError: null,
            metadataJson: "{}",
            updatedAt: nowIso,
          },
          [Permission.read(Role.users())]
        ),
      `seed system_health.${component}`
    );
  }
}

async function main() {
  console.log(`Provisioning Appwrite database '${databaseId}' at ${endpoint}...`);
  await ignoreConflict(
    () => databases.create(databaseId, databaseId),
    `database ${databaseId}`
  );

  // 1. users (documentSecurity=true, per-user read permission)
  await ensureCollection(COLLECTIONS.users, "users", [], true);
  await ensureAttributesAndIndexes(
    COLLECTIONS.users,
    [
      { type: "string", key: "userId", size: 64, required: true },
      { type: "string", key: "email", size: 255, required: true },
      { type: "string", key: "name", size: 128, required: true },
      { type: "string", key: "role", size: 32, required: true },
      { type: "string", key: "createdAt", size: 64, required: true },
      { type: "string", key: "updatedAt", size: 64, required: true },
    ],
    [
      { key: "uq_users_userId", type: DatabasesIndexType.Unique, attributes: ["userId"] },
      { key: "idx_users_role", type: DatabasesIndexType.Key, attributes: ["role"] },
      { key: "idx_users_email", type: DatabasesIndexType.Key, attributes: ["email"] },
    ]
  );

  // 2. agent_settings (authenticated users can read; server SDK writes after admin verification)
  await ensureCollection(
    COLLECTIONS.settings,
    "agent_settings",
    [Permission.read(Role.users())],
    true
  );
  await ensureAttributesAndIndexes(
    COLLECTIONS.settings,
    [
      { type: "string", key: "userId", size: 64, required: true },
      { type: "string", key: "symbol", size: 32, required: true },
      { type: "string", key: "exchange", size: 32, required: true },
      { type: "string", key: "marketType", size: 16, required: true },
      { type: "string", key: "timeframe", size: 16, required: true },
      { type: "string", key: "timezone", size: 64, required: true },
      { type: "string", key: "startTime", size: 8, required: true },
      { type: "string", key: "endTime", size: 8, required: true },
      { type: "integer", key: "tradingDays", required: true, array: true },
      { type: "boolean", key: "monitoringEnabled", required: true },
      { type: "boolean", key: "telegramEnabled", required: true },
      { type: "boolean", key: "whatsappEnabled", required: true },
      { type: "boolean", key: "alwaysSendTelegram", required: false, default: false },
      { type: "string", key: "createdAt", size: 64, required: true },
      { type: "string", key: "updatedAt", size: 64, required: true },
    ],
    [{ key: "uq_settings_userId", type: DatabasesIndexType.Unique, attributes: ["userId"] }]
  );

  // 3. integration_credentials (STRICTLY server-only; zero client permissions)
  await ensureCollection(COLLECTIONS.credentials, "integration_credentials", [], true);
  await ensureAttributesAndIndexes(
    COLLECTIONS.credentials,
    [
      { type: "string", key: "userId", size: 64, required: true },
      { type: "string", key: "provider", size: 32, required: true },
      { type: "string", key: "encryptedCredentials", size: 4096, required: true },
      { type: "integer", key: "encryptionVersion", required: true },
      { type: "boolean", key: "connected", required: true },
      { type: "string", key: "lastVerifiedAt", size: 64, required: false },
      { type: "string", key: "lastSuccessDeliveryAt", size: 64, required: false },
      { type: "string", key: "lastError", size: 512, required: false },
      { type: "string", key: "createdAt", size: 64, required: true },
      { type: "string", key: "updatedAt", size: 64, required: true },
    ],
    [
      {
        key: "uq_creds_user_provider",
        type: DatabasesIndexType.Unique,
        attributes: ["userId", "provider"],
      },
      { key: "idx_creds_userId", type: DatabasesIndexType.Key, attributes: ["userId"] },
      { key: "idx_creds_provider", type: DatabasesIndexType.Key, attributes: ["provider"] },
    ]
  );

  // 4. alerts (documentSecurity=true, per-user read permission)
  await ensureCollection(COLLECTIONS.alerts, "alerts", [], true);
  await ensureAttributesAndIndexes(
    COLLECTIONS.alerts,
    [
      { type: "string", key: "userId", size: 64, required: true },
      { type: "string", key: "eventKey", size: 160, required: true },
      { type: "string", key: "symbol", size: 32, required: true },
      { type: "string", key: "exchange", size: 32, required: true },
      { type: "string", key: "timeframe", size: 16, required: true },
      { type: "string", key: "signal", size: 8, required: true },
      { type: "float", key: "price", required: true },
      { type: "float", key: "previousHigh", required: true },
      { type: "float", key: "previousLow", required: true },
      { type: "string", key: "candleOpenTime", size: 64, required: true },
      { type: "string", key: "eventTime", size: 64, required: true },
      { type: "string", key: "createdAt", size: 64, required: true },
    ],
    [
      { key: "uq_alerts_eventKey", type: DatabasesIndexType.Unique, attributes: ["eventKey"] },
      { key: "idx_alerts_userId", type: DatabasesIndexType.Key, attributes: ["userId"] },
      { key: "idx_alerts_symbol", type: DatabasesIndexType.Key, attributes: ["symbol"] },
      { key: "idx_alerts_eventTime", type: DatabasesIndexType.Key, attributes: ["eventTime"] },
      {
        key: "idx_alerts_candleOpenTime",
        type: DatabasesIndexType.Key,
        attributes: ["candleOpenTime"],
      },
      { key: "idx_alerts_signal", type: DatabasesIndexType.Key, attributes: ["signal"] },
    ]
  );

  // 5. notification_deliveries (documentSecurity=true, per-user read permission)
  await ensureCollection(COLLECTIONS.deliveries, "notification_deliveries", [], true);
  await ensureAttributesAndIndexes(
    COLLECTIONS.deliveries,
    [
      { type: "string", key: "userId", size: 64, required: true },
      { type: "string", key: "alertId", size: 64, required: true },
      { type: "string", key: "channel", size: 16, required: true },
      { type: "string", key: "providerMessageId", size: 128, required: false },
      { type: "string", key: "status", size: 24, required: true },
      { type: "integer", key: "attemptCount", required: true },
      { type: "integer", key: "maxAttempts", required: true },
      { type: "string", key: "nextRetryAt", size: 64, required: false },
      { type: "boolean", key: "isFallback", required: true },
      { type: "string", key: "fallbackReason", size: 512, required: false },
      { type: "string", key: "errorCode", size: 64, required: false },
      { type: "string", key: "lastError", size: 512, required: false },
      { type: "string", key: "createdAt", size: 64, required: true },
      { type: "string", key: "updatedAt", size: 64, required: true },
    ],
    [
      { key: "idx_del_userId", type: DatabasesIndexType.Key, attributes: ["userId"] },
      { key: "idx_del_alertId", type: DatabasesIndexType.Key, attributes: ["alertId"] },
      { key: "idx_del_channel", type: DatabasesIndexType.Key, attributes: ["channel"] },
      { key: "idx_del_status", type: DatabasesIndexType.Key, attributes: ["status"] },
      {
        key: "idx_del_providerMsgId",
        type: DatabasesIndexType.Key,
        attributes: ["providerMessageId"],
      },
    ]
  );

  // 6. webhook_events (server-only)
  await ensureCollection(COLLECTIONS.webhookEvents, "webhook_events", [], true);
  await ensureAttributesAndIndexes(
    COLLECTIONS.webhookEvents,
    [
      { type: "string", key: "provider", size: 32, required: true },
      { type: "string", key: "externalEventId", size: 255, required: true },
      { type: "string", key: "payloadHash", size: 128, required: true },
      { type: "boolean", key: "processed", required: true },
      { type: "string", key: "receivedAt", size: 64, required: true },
    ],
    [
      {
        key: "uq_webhook_provider_event",
        type: DatabasesIndexType.Unique,
        attributes: ["provider", "externalEventId"],
      },
      { key: "idx_webhook_receivedAt", type: DatabasesIndexType.Key, attributes: ["receivedAt"] },
    ]
  );

  // 7. system_health (authenticated users can read live status)
  await ensureCollection(
    COLLECTIONS.health,
    "system_health",
    [Permission.read(Role.users())],
    true
  );
  await ensureAttributesAndIndexes(
    COLLECTIONS.health,
    [
      { type: "string", key: "component", size: 48, required: true },
      { type: "string", key: "status", size: 32, required: true },
      { type: "string", key: "lastHeartbeat", size: 64, required: false },
      { type: "string", key: "lastSuccessAt", size: 64, required: false },
      { type: "string", key: "lastError", size: 512, required: false },
      { type: "string", key: "metadataJson", size: 4096, required: false },
      { type: "string", key: "updatedAt", size: 64, required: true },
    ],
    [{ key: "uq_health_component", type: DatabasesIndexType.Unique, attributes: ["component"] }]
  );

  // 8. audit_logs (server-only)
  await ensureCollection(COLLECTIONS.audit, "audit_logs", [], true);
  await ensureAttributesAndIndexes(
    COLLECTIONS.audit,
    [
      { type: "string", key: "userId", size: 64, required: false },
      { type: "string", key: "action", size: 64, required: true },
      { type: "string", key: "resource", size: 64, required: true },
      { type: "string", key: "metadataJson", size: 2048, required: false },
      { type: "string", key: "createdAt", size: 64, required: true },
    ],
    [
      { key: "idx_audit_userId", type: DatabasesIndexType.Key, attributes: ["userId"] },
      { key: "idx_audit_createdAt", type: DatabasesIndexType.Key, attributes: ["createdAt"] },
    ]
  );

  await seedHealthBaseline();
  console.log("Appwrite database provisioning completed successfully.");
}

main().catch((err) => {
  console.error("Appwrite provisioning failed:", err);
  process.exit(1);
});
