import { DateTime } from "luxon";
import type {
  BreakoutSignal,
  DeliveryStatus,
  TelegramCredentials,
  TemplateParamMapping,
  WhatsAppCredentials,
} from "./types.js";

export interface NotificationSendResult {
  ok: boolean;
  status: DeliveryStatus;
  providerMessageId?: string;
  errorCode?: string;
  errorMessage?: string;
  permanentFailure: boolean;
  uncertainOutcome: boolean;
}

export function formatUsdPrice(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatIstTime(timestampMs: number, includeDate = false): string {
  const dt = DateTime.fromMillis(timestampMs, { zone: "Asia/Kolkata" });
  return includeDate ? `${dt.toFormat("dd LLL, hh:mm a")} IST` : `${dt.toFormat("hh:mm a")} IST`;
}

export function resolveTemplateParameterValue(
  mapping: TemplateParamMapping,
  signal: BreakoutSignal,
  dashboardUrl: string
): string {
  switch (mapping.source) {
    case "symbol":
      return signal.symbol;
    case "signal":
      return signal.signal;
    case "signal_label":
      return signal.signal === "BUY" ? "BTC BUY BREAKOUT" : "BTC SELL BREAKDOWN";
    case "price":
      return formatUsdPrice(signal.price);
    case "previous_high":
      return formatUsdPrice(signal.previousHigh);
    case "previous_low":
      return formatUsdPrice(signal.previousLow);
    case "exchange":
      return signal.exchange === "BINANCE_SPOT" ? "Binance Spot" : signal.exchange;
    case "timeframe":
      return signal.timeframe === "1h" ? "1 Hour" : signal.timeframe;
    case "event_time":
      return formatIstTime(signal.eventTime);
    case "candle_open_time":
      return formatIstTime(signal.candleOpenTime, true);
    case "dashboard_url":
      return dashboardUrl || "https://candlepulse.vercel.app";
    case "static_text":
      return mapping.staticValue?.trim() ?? "";
    default:
      return "";
  }
}

export function buildWhatsAppBodyParameters(
  mappings: TemplateParamMapping[],
  signal: BreakoutSignal,
  dashboardUrl: string
): { parameters: Array<{ type: "text"; text: string }>; errors: string[] } {
  const sorted = [...mappings].sort((a, b) => a.position - b.position);
  const errors: string[] = [];
  const parameters: Array<{ type: "text"; text: string }> = [];

  for (const mapping of sorted) {
    const value = resolveTemplateParameterValue(mapping, signal, dashboardUrl);
    if (!value) {
      errors.push(`Template parameter {{${mapping.position}}} (${mapping.source}) resolved to an empty value`);
    }
    parameters.push({ type: "text", text: value || "-" });
  }

  return { parameters, errors };
}

export function formatTelegramAlertMessage(
  signal: BreakoutSignal,
  dashboardUrl: string,
  fallbackReason?: string
): string {
  const isBuy = signal.signal === "BUY";
  const emoji = isBuy ? "🟢" : "🔴";
  const title = isBuy ? "BTC BUY BREAKOUT" : "BTC SELL BREAKDOWN";
  const crossedLevel = isBuy
    ? "Previous Candle High Crossed"
    : "Previous Candle Low Crossed";

  const lines = [
    `${emoji} <b>CANDLEPULSE — ${title}</b>`,
    "",
    `<b>Asset:</b> ${signal.symbol}`,
    `<b>Timeframe:</b> ${signal.timeframe === "1h" ? "1 Hour" : signal.timeframe}`,
    "",
    `<b>Previous Candle High:</b> ${formatUsdPrice(signal.previousHigh)}`,
    `<b>Previous Candle Low:</b> ${formatUsdPrice(signal.previousLow)}`,
    "",
    `<b>Breakout Price:</b> ${formatUsdPrice(signal.price)}`,
    "",
    `<b>Exchange:</b> ${signal.exchange === "BINANCE_SPOT" ? "Binance Spot" : signal.exchange}`,
    `<b>Time:</b> ${formatIstTime(signal.eventTime, true)}`,
    `<b>Signal:</b> ${crossedLevel}`,
    "",
    `<b>Dashboard:</b> ${dashboardUrl || "Not configured"}`,
  ];

  if (fallbackReason) {
    lines.push("", `<i>Fallback reason: ${escapeHtml(fallbackReason)}</i>`);
  }

  return lines.join("\n");
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Classifies Meta Graph API error codes into permanent vs retryable failures.
 * Permanent errors (invalid token, invalid phone number ID, missing/unapproved template,
 * parameter mismatch) should NOT be retried indefinitely and should trigger Telegram fallback.
 */
export function isMetaPermanentError(httpStatus: number, metaErrorCode?: number): boolean {
  const permanentCodes = new Set([
    10, // Permission denied
    100, // Invalid parameter / Phone Number ID / field
    190, // Invalid OAuth access token
    200, // Permissions error
    131009, // Parameter value is not valid
    131026, // Message undeliverable
    131030, // Recipient not in allowed list (sandbox)
    131047, // Re-engagement message required
    132000, // Number of parameters does not match expected
    132001, // Template name does not exist in translation
    132005, // Template hydrated text is too long
    132012, // Template parameter format mismatch
    133010, // Phone number not registered
  ]);

  if (metaErrorCode !== undefined && permanentCodes.has(metaErrorCode)) {
    return true;
  }

  if (httpStatus === 400 || httpStatus === 401 || httpStatus === 403 || httpStatus === 404) {
    return true;
  }

  return false;
}

export async function sendWhatsAppTemplateMessage(params: {
  credentials: WhatsAppCredentials;
  signal: BreakoutSignal;
  dashboardUrl: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<NotificationSendResult> {
  const {
    credentials,
    signal,
    dashboardUrl,
    fetchImpl = fetch,
    timeoutMs = 12_000,
  } = params;

  const { parameters, errors } = buildWhatsAppBodyParameters(
    credentials.templateParams ?? [],
    signal,
    dashboardUrl
  );

  if (errors.length > 0) {
    return {
      ok: false,
      status: "failed",
      errorCode: "TEMPLATE_PARAM_VALIDATION",
      errorMessage: errors.join("; "),
      permanentFailure: true,
      uncertainOutcome: false,
    };
  }

  const version = credentials.graphApiVersion || "v22.0";
  const url = `https://graph.facebook.com/${version}/${encodeURIComponent(
    credentials.phoneNumberId
  )}/messages`;

  const components =
    parameters.length > 0
      ? [{ type: "body", parameters }]
      : [];

  const body = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: credentials.recipientNumber.replace(/^\+/, ""),
    type: "template",
    template: {
      name: credentials.templateName,
      language: { code: credentials.templateLanguage || "en_US" },
      ...(components.length > 0 ? { components } : {}),
    },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${credentials.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const data = (await response.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string; code?: number; error_subcode?: number };
    };

    if (!response.ok) {
      const code = data?.error?.code;
      const msg = data?.error?.message || `Meta API HTTP ${response.status}`;
      const permanentFailure = isMetaPermanentError(response.status, code);
      return {
        ok: false,
        status: "failed",
        errorCode: code !== undefined ? String(code) : `HTTP_${response.status}`,
        errorMessage: msg,
        permanentFailure,
        uncertainOutcome: false,
      };
    }

    const messageId = data?.messages?.[0]?.id;
    return {
      ok: true,
      status: "api_accepted",
      providerMessageId: messageId,
      permanentFailure: false,
      uncertainOutcome: false,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      status: isAbort ? "unknown" : "failed",
      errorCode: isAbort ? "REQUEST_TIMEOUT" : "NETWORK_ERROR",
      errorMessage: err instanceof Error ? err.message : "Unknown WhatsApp transport error",
      permanentFailure: false,
      uncertainOutcome: isAbort,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function testWhatsAppConnection(params: {
  credentials: Pick<
    WhatsAppCredentials,
    "phoneNumberId" | "wabaId" | "accessToken" | "graphApiVersion"
  >;
  fetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  displayPhoneNumber?: string;
  verifiedName?: string;
  templates?: Array<{ name: string; language: string; category: string; status: string }>;
  error?: string;
}> {
  const fetchImpl = params.fetchImpl ?? fetch;
  const version = params.credentials.graphApiVersion || "v22.0";

  try {
    const phoneRes = await fetchImpl(
      `https://graph.facebook.com/${version}/${encodeURIComponent(
        params.credentials.phoneNumberId
      )}?fields=id,display_phone_number,verified_name`,
      {
        headers: { Authorization: `Bearer ${params.credentials.accessToken}` },
      }
    );

    const phoneJson = (await phoneRes.json().catch(() => ({}))) as {
      display_phone_number?: string;
      verified_name?: string;
      error?: { message?: string };
    };

    if (!phoneRes.ok) {
      return {
        ok: false,
        error: phoneJson?.error?.message || `Meta Graph API returned HTTP ${phoneRes.status}`,
      };
    }

    // Best-effort retrieval of approved templates from WABA
    let templates: Array<{ name: string; language: string; category: string; status: string }> | undefined;
    if (params.credentials.wabaId) {
      const tplRes = await fetchImpl(
        `https://graph.facebook.com/${version}/${encodeURIComponent(
          params.credentials.wabaId
        )}/message_templates?fields=name,language,category,status&status=APPROVED&limit=50`,
        {
          headers: { Authorization: `Bearer ${params.credentials.accessToken}` },
        }
      );
      if (tplRes.ok) {
        const tplJson = (await tplRes.json().catch(() => ({}))) as {
          data?: Array<{ name: string; language: string; category: string; status: string }>;
        };
        templates = tplJson.data ?? [];
      }
    }

    return {
      ok: true,
      displayPhoneNumber: phoneJson.display_phone_number,
      verifiedName: phoneJson.verified_name,
      templates,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to reach Meta Graph API",
    };
  }
}

export async function sendTelegramMessage(params: {
  credentials: TelegramCredentials;
  text: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<NotificationSendResult> {
  const { credentials, text, fetchImpl = fetch, timeoutMs = 10_000 } = params;
  const url = `https://api.telegram.org/bot${credentials.botToken}/sendMessage`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: credentials.chatId,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    });

    const data = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      error_code?: number;
      description?: string;
      result?: { message_id?: number };
    };

    if (!response.ok || !data.ok) {
      const code = data.error_code ?? response.status;
      const permanentFailure = code === 400 || code === 401 || code === 403 || code === 404;
      return {
        ok: false,
        status: "failed",
        errorCode: String(code),
        errorMessage: data.description || `Telegram API HTTP ${response.status}`,
        permanentFailure,
        uncertainOutcome: false,
      };
    }

    return {
      ok: true,
      status: "sent",
      providerMessageId:
        data.result?.message_id !== undefined ? String(data.result.message_id) : undefined,
      permanentFailure: false,
      uncertainOutcome: false,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      status: isAbort ? "unknown" : "failed",
      errorCode: isAbort ? "REQUEST_TIMEOUT" : "NETWORK_ERROR",
      errorMessage: err instanceof Error ? err.message : "Unknown Telegram transport error",
      permanentFailure: false,
      uncertainOutcome: isAbort,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function testTelegramConnection(params: {
  credentials: TelegramCredentials;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; botUsername?: string; error?: string }> {
  const fetchImpl = params.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(
      `https://api.telegram.org/bot${params.credentials.botToken}/getMe`
    );
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: { username?: string };
    };

    if (!res.ok || !data.ok) {
      return {
        ok: false,
        error: data.description || `Telegram API HTTP ${res.status}`,
      };
    }

    return {
      ok: true,
      botUsername: data.result?.username,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to reach Telegram Bot API",
    };
  }
}

export function computeRetryDelayMs(attemptCount: number, baseMs = 5_000, maxMs = 120_000): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attemptCount - 1)));
  return exp;
}
