import crypto from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12; // Recommended 96-bit IV for GCM
const AUTH_TAG_LENGTH = 16;

export interface EncryptedEnvelope {
  v: number;
  iv: string;
  tag: string;
  data: string;
}

/**
 * Derives a 32-byte key from APP_ENCRYPTION_KEY (accepts 64-char hex, 44-char base64,
 * or hashes longer/arbitrary passphrases via SHA-256 if >= 32 chars).
 */
export function resolveEncryptionKey(rawKey?: string): Buffer {
  const keyStr = (rawKey ?? process.env.APP_ENCRYPTION_KEY ?? "").trim();
  if (!keyStr) {
    throw new Error("APP_ENCRYPTION_KEY is not configured");
  }

  if (/^[0-9a-fA-F]{64}$/.test(keyStr)) {
    return Buffer.from(keyStr, "hex");
  }

  const b64 = Buffer.from(keyStr, "base64");
  if (b64.length === 32 && b64.toString("base64").replace(/=+$/, "") === keyStr.replace(/=+$/, "")) {
    return b64;
  }

  if (keyStr.length < 32) {
    throw new Error("APP_ENCRYPTION_KEY must be at least 32 characters (or 64 hex chars)");
  }

  return crypto.createHash("sha256").update(keyStr, "utf8").digest();
}

export function encryptJson<T>(payload: T, rawKey?: string): string {
  const key = resolveEncryptionKey(rawKey);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });

  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  const envelope: EncryptedEnvelope = {
    v: 1,
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: encrypted.toString("base64"),
  };

  return JSON.stringify(envelope);
}

export function decryptJson<T>(serializedEnvelope: string, rawKey?: string): T {
  const key = resolveEncryptionKey(rawKey);
  const parsed = JSON.parse(serializedEnvelope) as EncryptedEnvelope;

  if (!parsed || typeof parsed !== "object" || !parsed.iv || !parsed.tag || !parsed.data) {
    throw new Error("Invalid encrypted credential envelope");
  }

  const iv = Buffer.from(parsed.iv, "base64");
  const tag = Buffer.from(parsed.tag, "base64");
  const ciphertext = Buffer.from(parsed.data, "base64");

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAuthTag(tag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  return JSON.parse(decrypted) as T;
}

/**
 * Masks sensitive strings so only the last 4 characters (or none for short strings)
 * are ever visible in non-secret UI summaries.
 */
export function maskSecret(secret: string | undefined | null): string {
  if (!secret) return "";
  const trimmed = secret.trim();
  if (trimmed.length <= 6) {
    return "••••••";
  }
  return `${"•".repeat(Math.min(12, trimmed.length - 4))}${trimmed.slice(-4)}`;
}

/**
 * Computes Meta X-Hub-Signature-256 header value for raw payload bytes.
 */
export function computeMetaSignature(rawBody: string | Buffer, appSecret: string): string {
  const hmac = crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");
  return `sha256=${hmac}`;
}

/**
 * Constant-time verification of Meta's X-Hub-Signature-256 header against raw request body.
 */
export function verifyMetaSignature(
  rawBody: string | Buffer,
  signatureHeader: string | null | undefined,
  appSecret: string
): boolean {
  if (!signatureHeader || !appSecret) return false;
  if (!signatureHeader.startsWith("sha256=")) return false;

  const expected = computeMetaSignature(rawBody, appSecret);
  const actualBuf = Buffer.from(signatureHeader, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");

  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

const SECRET_KEY_PATTERN = /(token|secret|password|key|authorization|bearer)/i;

/**
 * Recursively redacts known secret fields before logging.
 */
export function redactForLogs(value: unknown): unknown {
  if (typeof value === "string") {
    // Redact Telegram bot tokens (e.g. 123456:ABC...) and Meta EAAB... tokens
    return value
      .replace(/bot\d{6,}:[A-Za-z0-9_-]{15,}/g, "bot[REDACTED]")
      .replace(/\bEAA[A-Za-z0-9]{15,}\b/g, "EAA[REDACTED]")
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]");
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactForLogs(item));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactForLogs(v);
      }
    }
    return out;
  }
  return value;
}
