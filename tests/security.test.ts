import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WHATSAPP_TEMPLATE_PARAMS,
  decryptJson,
  encryptJson,
  maskSecret,
  redactForLogs,
} from "@candlepulse/core";
import {
  buildMaskedTelegramSummary,
  buildMaskedWhatsAppSummary,
} from "../src/lib/credentials";

const mockCookieGet = vi.fn();
const mockAccountGet = vi.fn();
const mockDatabasesGetDocument = vi.fn();
const mockDatabasesListDocuments = vi.fn();

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: mockCookieGet,
  })),
}));

vi.mock("../src/lib/appwrite/server", () => ({
  createAppwriteSessionClient: vi.fn(() => ({
    account: {
      get: mockAccountGet,
    },
  })),
  getAppwriteAdminServices: vi.fn(() => ({
    databases: {
      getDocument: mockDatabasesGetDocument,
      listDocuments: mockDatabasesListDocuments,
      createDocument: vi.fn(),
    },
  })),
}));

describe("Security, Encryption, Masking & Appwrite RBAC (Tests 37–41)", () => {
  it("37 & 38. Unauthenticated and non-admin callers are rejected from admin endpoints", async () => {
    const { GET: getWaCreds } = await import(
      "../src/app/api/admin/credentials/whatsapp/route"
    );

    // 37. Unauthenticated caller (no Appwrite session cookie) -> 401
    mockCookieGet.mockReturnValueOnce(undefined);
    const resUnauth = await getWaCreds();
    expect(resUnauth.status).toBe(401);

    // 38. Authenticated viewer (non-admin Appwrite user) -> 403
    mockCookieGet.mockReturnValueOnce({ value: "valid-appwrite-session-secret" });
    mockAccountGet.mockResolvedValueOnce({
      $id: "viewer-1",
      email: "viewer@candlepulse.io",
      name: "Viewer",
      labels: [],
    });
    mockDatabasesGetDocument.mockResolvedValueOnce({
      $id: "viewer-1",
      userId: "viewer-1",
      email: "viewer@candlepulse.io",
      name: "Viewer",
      role: "viewer",
    });

    const resForbidden = await getWaCreds();
    expect(resForbidden.status).toBe(403);
  });

  it("39 & 41. Secret masking and summary views never expose raw tokens or secrets", () => {
    expect(maskSecret("EAATestSuperSecretToken9876")).toMatch(/^•+9876$/);
    expect(maskSecret("12345")).toBe("••••••");

    const waSummary = buildMaskedWhatsAppSummary(
      {
        phoneNumberId: "11223344",
        wabaId: "55667788",
        accessToken: "EAASecretTokenValue9999",
        webhookVerifyToken: "verify_secret_8888",
        appSecret: "app_secret_7777",
        recipientNumber: "+919876543210",
        graphApiVersion: "v22.0",
        templateName: "alert_tpl",
        templateLanguage: "en_US",
        templateParams: DEFAULT_WHATSAPP_TEMPLATE_PARAMS,
      },
      true,
      null
    );

    const serializedWa = JSON.stringify(waSummary);
    expect(serializedWa).not.toContain("EAASecretTokenValue9999");
    expect(serializedWa).not.toContain("verify_secret_8888");
    expect(serializedWa).not.toContain("app_secret_7777");
    expect(waSummary.accessTokenMasked).toContain("9999");

    const tgSummary = buildMaskedTelegramSummary(
      { botToken: "123456:TelegramSuperSecretToken5555", chatId: "1001" },
      true,
      null
    );
    expect(JSON.stringify(tgSummary)).not.toContain(
      "TelegramSuperSecretToken5555"
    );
    expect(tgSummary.botTokenMasked).toContain("5555");
  });

  it("40. AES-256-GCM credential encryption round-trips securely and fails on tampering", () => {
    const key =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const secretPayload = {
      accessToken: "EAA_SECRET_123",
      appSecret: "APP_SECRET_456",
    };

    const encrypted = encryptJson(secretPayload, key);
    expect(encrypted).not.toContain("EAA_SECRET_123");
    expect(encrypted).not.toContain("APP_SECRET_456");

    const decrypted = decryptJson<typeof secretPayload>(encrypted, key);
    expect(decrypted).toEqual(secretPayload);

    const tampered = JSON.parse(encrypted) as {
      v: number;
      iv: string;
      tag: string;
      data: string;
    };
    tampered.data = Buffer.from("tampered-bytes").toString("base64");
    expect(() => decryptJson(JSON.stringify(tampered), key)).toThrow();
  });

  it("41b. Log redactor strips bearer tokens, bot tokens, and secret keys", () => {
    const cleaned = redactForLogs({
      accessToken: "EAASecret123456789012345",
      nested: {
        url: "https://api.telegram.org/bot123456:SecretTokenValue12345/sendMessage",
        authorization: "Bearer my-secret-jwt",
      },
      safeSymbol: "BTCUSDT",
    }) as Record<string, unknown>;

    expect(cleaned.accessToken).toBe("[REDACTED]");
    expect(cleaned.safeSymbol).toBe("BTCUSDT");
    const serialized = JSON.stringify(cleaned);
    expect(serialized).not.toContain("SecretTokenValue12345");
    expect(serialized).not.toContain("my-secret-jwt");
  });
});
