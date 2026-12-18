import { Query } from "node-appwrite";
import {
  DEFAULT_WHATSAPP_TEMPLATE_PARAMS,
  decryptJson,
  encryptJson,
  maskSecret,
  type TelegramCredentials,
  type TemplateParamMapping,
  type WhatsAppCredentials,
} from "@candlepulse/core";
import { getAppwritePublicConfig } from "./appwrite/config";
import {
  deterministicCredentialDocId,
  upsertSystemHealthDoc,
} from "./appwrite/database";
import { getAppwriteAdminServices } from "./appwrite/server";

export interface MaskedWhatsAppSummary {
  configured: boolean;
  connected: boolean;
  status: "connected" | "disconnected" | "not_configured";
  phoneNumberId: string;
  wabaId: string;
  recipientNumber: string;
  graphApiVersion: string;
  templateName: string;
  templateLanguage: string;
  templateCategory?: string;
  templateParams: TemplateParamMapping[];
  accessTokenMasked: string;
  appSecretMasked: string;
  webhookVerifyTokenMasked: string;
  hasAccessToken: boolean;
  hasAppSecret: boolean;
  hasWebhookVerifyToken: boolean;
  lastVerifiedAt: string | null;
  lastSuccessDeliveryAt: string | null;
  lastError: string | null;
}

export interface MaskedTelegramSummary {
  configured: boolean;
  connected: boolean;
  status: "connected" | "disconnected" | "not_configured";
  chatId: string;
  botTokenMasked: string;
  hasBotToken: boolean;
  lastVerifiedAt: string | null;
  lastSuccessDeliveryAt: string | null;
  lastError: string | null;
}

export interface CredentialMetaRow {
  docId: string;
  userId: string;
  lastVerifiedAt: string | null;
  lastSuccessDeliveryAt: string | null;
  lastError: string | null;
}

async function fetchCredentialDoc(
  provider: "whatsapp" | "telegram",
  userId?: string
): Promise<{
  connected: boolean;
  encryptedCredentials: string;
  row: CredentialMetaRow;
} | null> {
  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();

  const queries = userId
    ? [
        Query.equal("provider", provider),
        Query.equal("userId", userId),
        Query.limit(1),
      ]
    : [Query.equal("provider", provider), Query.limit(1)];

  const res = await databases.listDocuments(
    cfg.databaseId,
    cfg.collections.credentials,
    queries
  );

  const doc = res.documents[0];
  if (!doc) return null;

  return {
    connected: Boolean(doc.connected),
    encryptedCredentials: String(doc.encryptedCredentials),
    row: {
      docId: doc.$id,
      userId: String(doc.userId),
      lastVerifiedAt: doc.lastVerifiedAt ? String(doc.lastVerifiedAt) : null,
      lastSuccessDeliveryAt: doc.lastSuccessDeliveryAt
        ? String(doc.lastSuccessDeliveryAt)
        : null,
      lastError: doc.lastError ? String(doc.lastError) : null,
    },
  };
}

export async function getDecryptedWhatsAppConfig(userId?: string): Promise<{
  connected: boolean;
  credentials: WhatsAppCredentials | null;
  row: CredentialMetaRow | null;
}> {
  try {
    const found = await fetchCredentialDoc("whatsapp", userId);
    if (!found) return { connected: false, credentials: null, row: null };
    const credentials = decryptJson<WhatsAppCredentials>(
      found.encryptedCredentials
    );
    return {
      connected: found.connected,
      credentials,
      row: found.row,
    };
  } catch {
    return { connected: false, credentials: null, row: null };
  }
}

export async function getDecryptedTelegramConfig(userId?: string): Promise<{
  connected: boolean;
  credentials: TelegramCredentials | null;
  row: CredentialMetaRow | null;
}> {
  try {
    const found = await fetchCredentialDoc("telegram", userId);
    if (!found) return { connected: false, credentials: null, row: null };
    const credentials = decryptJson<TelegramCredentials>(
      found.encryptedCredentials
    );
    return {
      connected: found.connected,
      credentials,
      row: found.row,
    };
  } catch {
    return { connected: false, credentials: null, row: null };
  }
}

export async function saveEncryptedWhatsAppConfig(
  userId: string,
  credentials: WhatsAppCredentials
): Promise<void> {
  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();
  const encrypted = encryptJson(credentials);
  const docId = deterministicCredentialDocId(userId, "whatsapp");
  const nowIso = new Date().toISOString();

  const payload = {
    userId,
    provider: "whatsapp",
    encryptedCredentials: encrypted,
    encryptionVersion: 1,
    connected: false,
    lastError: null,
    updatedAt: nowIso,
  };

  try {
    await databases.updateDocument(
      cfg.databaseId,
      cfg.collections.credentials,
      docId,
      payload
    );
  } catch (err) {
    if ((err as { code?: number })?.code === 404) {
      await databases.createDocument(
        cfg.databaseId,
        cfg.collections.credentials,
        docId,
        {
          ...payload,
          lastVerifiedAt: null,
          lastSuccessDeliveryAt: null,
          createdAt: nowIso,
        },
        [] // Strictly server-only
      );
    } else {
      throw err;
    }
  }

  await upsertSystemHealthDoc({
    component: "whatsapp_api",
    status: "degraded",
    lastError: "Pending connection test",
  });
}

export async function saveEncryptedTelegramConfig(
  userId: string,
  credentials: TelegramCredentials
): Promise<void> {
  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();
  const encrypted = encryptJson(credentials);
  const docId = deterministicCredentialDocId(userId, "telegram");
  const nowIso = new Date().toISOString();

  const payload = {
    userId,
    provider: "telegram",
    encryptedCredentials: encrypted,
    encryptionVersion: 1,
    connected: false,
    lastError: null,
    updatedAt: nowIso,
  };

  try {
    await databases.updateDocument(
      cfg.databaseId,
      cfg.collections.credentials,
      docId,
      payload
    );
  } catch (err) {
    if ((err as { code?: number })?.code === 404) {
      await databases.createDocument(
        cfg.databaseId,
        cfg.collections.credentials,
        docId,
        {
          ...payload,
          lastVerifiedAt: null,
          lastSuccessDeliveryAt: null,
          createdAt: nowIso,
        },
        [] // Strictly server-only
      );
    } else {
      throw err;
    }
  }

  await upsertSystemHealthDoc({
    component: "telegram_api",
    status: "degraded",
    lastError: "Pending connection test",
  });
}

export async function updateCredentialVerificationState(params: {
  userId: string;
  provider: "whatsapp" | "telegram";
  connected: boolean;
  lastVerifiedAt?: string;
  lastSuccessDeliveryAt?: string;
  lastError: string | null;
}): Promise<void> {
  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();
  const docId = deterministicCredentialDocId(params.userId, params.provider);

  const updateData: Record<string, unknown> = {
    connected: params.connected,
    lastError: params.lastError,
    updatedAt: new Date().toISOString(),
  };
  if (params.lastVerifiedAt !== undefined) {
    updateData.lastVerifiedAt = params.lastVerifiedAt;
  }
  if (params.lastSuccessDeliveryAt !== undefined) {
    updateData.lastSuccessDeliveryAt = params.lastSuccessDeliveryAt;
  }

  await databases.updateDocument(
    cfg.databaseId,
    cfg.collections.credentials,
    docId,
    updateData
  );
}

export async function deleteEncryptedConfig(
  userId: string,
  provider: "whatsapp" | "telegram"
): Promise<void> {
  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();
  const docId = deterministicCredentialDocId(userId, provider);

  try {
    await databases.deleteDocument(
      cfg.databaseId,
      cfg.collections.credentials,
      docId
    );
  } catch (err) {
    if ((err as { code?: number })?.code !== 404) {
      throw err;
    }
  }
}

export function buildMaskedWhatsAppSummary(
  credentials: WhatsAppCredentials | null,
  connected: boolean,
  row: CredentialMetaRow | null
): MaskedWhatsAppSummary {
  if (!credentials) {
    return {
      configured: false,
      connected: false,
      status: "not_configured",
      phoneNumberId: "",
      wabaId: "",
      recipientNumber: "",
      graphApiVersion: process.env.META_GRAPH_API_VERSION || "v22.0",
      templateName: "",
      templateLanguage: "en_US",
      templateParams: DEFAULT_WHATSAPP_TEMPLATE_PARAMS,
      accessTokenMasked: "",
      appSecretMasked: "",
      webhookVerifyTokenMasked: "",
      hasAccessToken: false,
      hasAppSecret: false,
      hasWebhookVerifyToken: false,
      lastVerifiedAt: null,
      lastSuccessDeliveryAt: null,
      lastError: null,
    };
  }

  return {
    configured: true,
    connected,
    status: connected ? "connected" : "disconnected",
    phoneNumberId: credentials.phoneNumberId,
    wabaId: credentials.wabaId,
    recipientNumber: credentials.recipientNumber,
    graphApiVersion: credentials.graphApiVersion || "v22.0",
    templateName: credentials.templateName,
    templateLanguage: credentials.templateLanguage || "en_US",
    templateCategory: credentials.templateCategory,
    templateParams:
      credentials.templateParams?.length > 0
        ? credentials.templateParams
        : DEFAULT_WHATSAPP_TEMPLATE_PARAMS,
    accessTokenMasked: maskSecret(credentials.accessToken),
    appSecretMasked: maskSecret(credentials.appSecret),
    webhookVerifyTokenMasked: maskSecret(credentials.webhookVerifyToken),
    hasAccessToken: Boolean(credentials.accessToken),
    hasAppSecret: Boolean(credentials.appSecret),
    hasWebhookVerifyToken: Boolean(credentials.webhookVerifyToken),
    lastVerifiedAt: row?.lastVerifiedAt ?? null,
    lastSuccessDeliveryAt: row?.lastSuccessDeliveryAt ?? null,
    lastError: row?.lastError ?? null,
  };
}

export function buildMaskedTelegramSummary(
  credentials: TelegramCredentials | null,
  connected: boolean,
  row: CredentialMetaRow | null
): MaskedTelegramSummary {
  if (!credentials) {
    return {
      configured: false,
      connected: false,
      status: "not_configured",
      chatId: "",
      botTokenMasked: "",
      hasBotToken: false,
      lastVerifiedAt: null,
      lastSuccessDeliveryAt: null,
      lastError: null,
    };
  }

  return {
    configured: true,
    connected,
    status: connected ? "connected" : "disconnected",
    chatId: credentials.chatId,
    botTokenMasked: maskSecret(credentials.botToken),
    hasBotToken: Boolean(credentials.botToken),
    lastVerifiedAt: row?.lastVerifiedAt ?? null,
    lastSuccessDeliveryAt: row?.lastSuccessDeliveryAt ?? null,
    lastError: row?.lastError ?? null,
  };
}
