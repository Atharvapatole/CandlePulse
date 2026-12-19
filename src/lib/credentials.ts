import {
  DEFAULT_WHATSAPP_TEMPLATE_PARAMS,
  decryptJson,
  encryptJson,
  maskSecret,
  type TelegramCredentials,
  type TemplateParamMapping,
  type WhatsAppCredentials,
} from "@candlepulse/core";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import {
  fetchMutation,
  fetchQuery,
  getWorkerSecret,
} from "./convex/server";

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
  const workerSecret = getWorkerSecret();
  const doc = await fetchQuery(api.credentials.getEncryptedCredentialServer, {
    workerSecret,
    provider,
    ...(userId ? { userId: userId as Id<"users"> } : {}),
  });

  if (!doc) return null;

  return {
    connected: Boolean(doc.connected),
    encryptedCredentials: doc.encryptedCredentials,
    row: {
      docId: doc.id,
      userId: doc.userId,
      lastVerifiedAt: doc.lastVerifiedAt,
      lastSuccessDeliveryAt: doc.lastSuccessDeliveryAt,
      lastError: doc.lastError,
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
  const encrypted = encryptJson(credentials);
  await fetchMutation(api.credentials.saveEncryptedCredentialServer, {
    workerSecret: getWorkerSecret(),
    userId: userId as Id<"users">,
    provider: "whatsapp",
    encryptedCredentials: encrypted,
    encryptionVersion: 1,
    auditMetadata: {
      phoneNumberId: credentials.phoneNumberId,
      templateName: credentials.templateName,
    },
  });
}

export async function saveEncryptedTelegramConfig(
  userId: string,
  credentials: TelegramCredentials
): Promise<void> {
  const encrypted = encryptJson(credentials);
  await fetchMutation(api.credentials.saveEncryptedCredentialServer, {
    workerSecret: getWorkerSecret(),
    userId: userId as Id<"users">,
    provider: "telegram",
    encryptedCredentials: encrypted,
    encryptionVersion: 1,
    auditMetadata: { chatId: credentials.chatId },
  });
}

export async function updateCredentialVerificationState(params: {
  userId: string;
  provider: "whatsapp" | "telegram";
  connected: boolean;
  lastVerifiedAt?: string;
  lastSuccessDeliveryAt?: string;
  lastError: string | null;
  auditAction?: string;
  auditMetadata?: Record<string, unknown>;
}): Promise<void> {
  await fetchMutation(api.credentials.updateCredentialVerificationServer, {
    workerSecret: getWorkerSecret(),
    userId: params.userId as Id<"users">,
    provider: params.provider,
    connected: params.connected,
    ...(params.lastVerifiedAt
      ? { lastVerifiedAt: new Date(params.lastVerifiedAt).getTime() }
      : {}),
    ...(params.lastSuccessDeliveryAt
      ? {
          lastSuccessDeliveryAt: new Date(
            params.lastSuccessDeliveryAt
          ).getTime(),
        }
      : {}),
    ...(params.lastError === null
      ? { clearLastError: true }
      : { lastError: params.lastError }),
    ...(params.auditAction ? { auditAction: params.auditAction } : {}),
    ...(params.auditMetadata ? { auditMetadata: params.auditMetadata } : {}),
  });
}

export async function deleteEncryptedConfig(
  userId: string,
  provider: "whatsapp" | "telegram"
): Promise<void> {
  await fetchMutation(api.credentials.deleteCredentialServer, {
    workerSecret: getWorkerSecret(),
    userId: userId as Id<"users">,
    provider,
  });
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
      graphApiVersion: process.env.WHATSAPP_GRAPH_API_VERSION || "v22.0",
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
