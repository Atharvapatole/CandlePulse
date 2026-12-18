import { Timestamp } from "firebase-admin/firestore";
import {
  DEFAULT_WHATSAPP_TEMPLATE_PARAMS,
  decryptJson,
  encryptJson,
  maskSecret,
  type TelegramCredentials,
  type TemplateParamMapping,
  type WhatsAppCredentials,
} from "@candlepulse/core";
import { getFirebaseAdminFirestore } from "./firebase/admin";
import { FIRESTORE_COLLECTIONS } from "./firebase/auth";
import {
  deterministicCredentialDocId,
  timestampToIso,
  upsertSystemHealthDoc,
} from "./firebase/firestore";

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
  const db = getFirebaseAdminFirestore();
  const col = db.collection(FIRESTORE_COLLECTIONS.credentials);

  if (userId) {
    const docId = deterministicCredentialDocId(userId, provider);
    const snap = await col.doc(docId).get();
    if (!snap.exists) return null;
    const d = snap.data() || {};
    return {
      connected: Boolean(d.connected),
      encryptedCredentials: String(d.encryptedCredentials),
      row: {
        docId: snap.id,
        userId: String(d.userId || userId),
        lastVerifiedAt: timestampToIso(d.lastVerifiedAt),
        lastSuccessDeliveryAt: timestampToIso(d.lastSuccessDeliveryAt),
        lastError: d.lastError ? String(d.lastError) : null,
      },
    };
  }

  const snap = await col.where("provider", "==", provider).limit(1).get();
  if (snap.empty) return null;
  const doc = snap.docs[0];
  const d = doc.data() || {};

  return {
    connected: Boolean(d.connected),
    encryptedCredentials: String(d.encryptedCredentials),
    row: {
      docId: doc.id,
      userId: String(d.userId || ""),
      lastVerifiedAt: timestampToIso(d.lastVerifiedAt),
      lastSuccessDeliveryAt: timestampToIso(d.lastSuccessDeliveryAt),
      lastError: d.lastError ? String(d.lastError) : null,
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
  const db = getFirebaseAdminFirestore();
  const encrypted = encryptJson(credentials);
  const docId = deterministicCredentialDocId(userId, "whatsapp");
  const ref = db.collection(FIRESTORE_COLLECTIONS.credentials).doc(docId);
  const now = Timestamp.now();

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    tx.set(
      ref,
      {
        userId,
        provider: "whatsapp",
        encryptedCredentials: encrypted,
        encryptionVersion: 1,
        connected: false,
        lastError: null,
        updatedAt: now,
        ...(snap.exists
          ? {}
          : {
              lastVerifiedAt: null,
              lastSuccessDeliveryAt: null,
              createdAt: now,
            }),
      },
      { merge: true }
    );
  });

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
  const db = getFirebaseAdminFirestore();
  const encrypted = encryptJson(credentials);
  const docId = deterministicCredentialDocId(userId, "telegram");
  const ref = db.collection(FIRESTORE_COLLECTIONS.credentials).doc(docId);
  const now = Timestamp.now();

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    tx.set(
      ref,
      {
        userId,
        provider: "telegram",
        encryptedCredentials: encrypted,
        encryptionVersion: 1,
        connected: false,
        lastError: null,
        updatedAt: now,
        ...(snap.exists
          ? {}
          : {
              lastVerifiedAt: null,
              lastSuccessDeliveryAt: null,
              createdAt: now,
            }),
      },
      { merge: true }
    );
  });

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
  const db = getFirebaseAdminFirestore();
  const docId = deterministicCredentialDocId(params.userId, params.provider);
  const ref = db.collection(FIRESTORE_COLLECTIONS.credentials).doc(docId);

  const updateData: Record<string, unknown> = {
    connected: params.connected,
    lastError: params.lastError,
    updatedAt: Timestamp.now(),
  };
  if (params.lastVerifiedAt !== undefined) {
    updateData.lastVerifiedAt = Timestamp.fromDate(
      new Date(params.lastVerifiedAt)
    );
  }
  if (params.lastSuccessDeliveryAt !== undefined) {
    updateData.lastSuccessDeliveryAt = Timestamp.fromDate(
      new Date(params.lastSuccessDeliveryAt)
    );
  }

  await ref.set(updateData, { merge: true });
}

export async function deleteEncryptedConfig(
  userId: string,
  provider: "whatsapp" | "telegram"
): Promise<void> {
  const db = getFirebaseAdminFirestore();
  const docId = deterministicCredentialDocId(userId, provider);
  await db
    .collection(FIRESTORE_COLLECTIONS.credentials)
    .doc(docId)
    .delete();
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
