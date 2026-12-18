import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WHATSAPP_TEMPLATE_PARAMS,
  computeMetaSignature,
  formatTelegramAlertMessage,
  sendTelegramMessage,
  sendWhatsAppTemplateMessage,
  type BreakoutSignal,
  type WhatsAppCredentials,
} from "@candlepulse/core";
import {
  extractMetaStatuses,
  mapMetaStatusToDeliveryStatus,
  verifyMetaChallenge,
} from "../src/lib/webhook-processor";
import { WorkerNotificationDispatcher } from "../worker/src/notifications";

const SAMPLE_SIGNAL: BreakoutSignal = {
  eventKey: "BINANCE_SPOT:BTCUSDT:1h:2026-12-18T05:00:00.000Z:BUY",
  symbol: "BTCUSDT",
  exchange: "BINANCE_SPOT",
  timeframe: "1h",
  signal: "BUY",
  price: 90500.5,
  previousHigh: 90500,
  previousLow: 89800,
  candleOpenTime: Date.UTC(2026, 11, 18, 5, 0, 0),
  referenceCandleOpenTime: Date.UTC(2026, 11, 18, 4, 0, 0),
  eventTime: Date.UTC(2026, 11, 18, 5, 5, 0),
};

const WA_CREDS: WhatsAppCredentials = {
  phoneNumberId: "1234567890",
  wabaId: "9876543210",
  accessToken: "EAATestTokenValue123456",
  webhookVerifyToken: "verify_secret_token",
  appSecret: "meta_app_secret_123",
  recipientNumber: "+919876543210",
  graphApiVersion: "v22.0",
  templateName: "candlepulse_breakout_alert",
  templateLanguage: "en_US",
  templateParams: DEFAULT_WHATSAPP_TEMPLATE_PARAMS,
};

describe("WhatsApp Cloud API & Telegram Backup (Tests 24–36)", () => {
  it("24. Successful WhatsApp template message marks api_accepted with message ID", async () => {
    const mockFetch: typeof fetch = vi.fn(async () =>
      new Response(JSON.stringify({ messages: [{ id: "wamid.HBgMOTE5" }] }), {
        status: 200,
      })
    );

    const res = await sendWhatsAppTemplateMessage({
      credentials: WA_CREDS,
      signal: SAMPLE_SIGNAL,
      dashboardUrl: "https://candlepulse.example.com",
      fetchImpl: mockFetch,
    });

    expect(res.ok).toBe(true);
    expect(res.status).toBe("api_accepted");
    expect(res.providerMessageId).toBe("wamid.HBgMOTE5");
  });

  it("25. Invalid WhatsApp access token returns permanent failure", async () => {
    const mockFetch: typeof fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ error: { message: "Invalid OAuth access token.", code: 190 } }),
        { status: 401 }
      )
    );

    const res = await sendWhatsAppTemplateMessage({
      credentials: WA_CREDS,
      signal: SAMPLE_SIGNAL,
      dashboardUrl: "https://candlepulse.example.com",
      fetchImpl: mockFetch,
    });

    expect(res.ok).toBe(false);
    expect(res.permanentFailure).toBe(true);
    expect(res.errorCode).toBe("190");
  });

  it("26. Invalid Phone Number ID returns permanent failure", async () => {
    const mockFetch: typeof fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: { message: "Unsupported post request. Object with ID does not exist", code: 100 },
        }),
        { status: 400 }
      )
    );

    const res = await sendWhatsAppTemplateMessage({
      credentials: WA_CREDS,
      signal: SAMPLE_SIGNAL,
      dashboardUrl: "https://candlepulse.example.com",
      fetchImpl: mockFetch,
    });

    expect(res.ok).toBe(false);
    expect(res.permanentFailure).toBe(true);
    expect(res.errorCode).toBe("100");
  });

  it("27. Invalid template name returns permanent failure (code 132001)", async () => {
    const mockFetch: typeof fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: { message: "Template name does not exist in the translation", code: 132001 },
        }),
        { status: 404 }
      )
    );

    const res = await sendWhatsAppTemplateMessage({
      credentials: WA_CREDS,
      signal: SAMPLE_SIGNAL,
      dashboardUrl: "https://candlepulse.example.com",
      fetchImpl: mockFetch,
    });

    expect(res.ok).toBe(false);
    expect(res.permanentFailure).toBe(true);
    expect(res.errorCode).toBe("132001");
  });

  it("28. Missing template parameters fail local validation before calling Meta", async () => {
    const mockFetch = vi.fn();
    const res = await sendWhatsAppTemplateMessage({
      credentials: {
        ...WA_CREDS,
        templateParams: [{ position: 1, source: "static_text", staticValue: "" }],
      },
      signal: SAMPLE_SIGNAL,
      dashboardUrl: "https://candlepulse.example.com",
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe("TEMPLATE_PARAM_VALIDATION");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("29 & 30. Meta delivery webhook verifies challenge & HMAC-SHA256 signature and parses status", async () => {
    const challengeRes = verifyMetaChallenge({
      mode: "subscribe",
      verifyToken: "verify_secret_token",
      challenge: "11223344",
      expectedVerifyToken: "verify_secret_token",
    });
    expect(challengeRes).toEqual({ ok: true, challenge: "11223344" });

    const payload = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [
                  {
                    id: "wamid.HBgMOTE5",
                    status: "delivered",
                    timestamp: "1700000010",
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    const validSig = computeMetaSignature(payload, WA_CREDS.appSecret);
    const { verifyMetaSignature } = await import("@candlepulse/core");
    expect(verifyMetaSignature(payload, validSig, WA_CREDS.appSecret)).toBe(true);
    expect(verifyMetaSignature(payload, "sha256=deadbeef", WA_CREDS.appSecret)).toBe(false);

    const statuses = extractMetaStatuses(JSON.parse(payload));
    expect(statuses).toHaveLength(1);
    expect(mapMetaStatusToDeliveryStatus(statuses[0].status)).toBe("delivered");
  });

  it("31 & 32 & 36. Failed WhatsApp delivery queues Telegram fallback exactly once (deduplicated)", async () => {
    const telegramQueue = new Set<string>();
    const deliveries: Array<{
      id: string;
      alert_id: string;
      channel: "whatsapp" | "telegram";
      provider_message_id: string | null;
      status: "pending" | "failed" | "sent";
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
        signal: "BUY" | "SELL";
        price: number;
        previous_high: number;
        previous_low: number;
        candle_open_time: string;
        event_time: string;
      };
    }> = [
      {
        id: "del-wa-1",
        alert_id: "alert-1",
        channel: "whatsapp",
        provider_message_id: null,
        status: "pending",
        attempt_count: 0,
        max_attempts: 5,
        is_fallback: false,
        fallback_reason: null,
        alert: {
          id: "alert-1",
          event_key: SAMPLE_SIGNAL.eventKey,
          symbol: "BTCUSDT",
          exchange: "BINANCE_SPOT",
          timeframe: "1h",
          signal: "BUY",
          price: 90500.5,
          previous_high: 90500,
          previous_low: 89800,
          candle_open_time: new Date(SAMPLE_SIGNAL.candleOpenTime).toISOString(),
          event_time: new Date(SAMPLE_SIGNAL.eventTime).toISOString(),
        },
      },
    ];

    // Mock global fetch for Meta failure -> Telegram success
    const origFetch = globalThis.fetch;
    const tgSendMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("graph.facebook.com")) {
        return new Response(
          JSON.stringify({ error: { message: "Invalid OAuth access token", code: 190 } }),
          { status: 401 }
        );
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: 777 } }), {
        status: 200,
      });
    });
    globalThis.fetch = tgSendMock as unknown as typeof fetch;

    try {
      const mockDb = {
        loadAgentSettings: async () => ({
          symbol: "BTCUSDT",
          exchange: "BINANCE_SPOT",
          marketType: "SPOT",
          timeframe: "1h",
          timezone: "Asia/Kolkata",
          startTime: "08:00",
          endTime: "19:00",
          tradingDays: [1, 2, 3, 4, 5],
          monitoringEnabled: true,
          whatsappEnabled: true,
          telegramEnabled: true,
          alwaysSendTelegram: false,
        }),
        getDecryptedWhatsAppCredentials: async () => ({
          connected: true,
          credentials: WA_CREDS,
        }),
        getDecryptedTelegramCredentials: async () => ({
          connected: true,
          credentials: { botToken: "123456:ABCDEF1234567890ABCDEF", chatId: "999" },
        }),
        fetchDueDeliveries: async () =>
          deliveries.filter((d) => d.status === "pending"),
        updateDeliveryStatus: async (params: { id: string; status: "pending" | "failed" | "sent" }) => {
          const row = deliveries.find((d) => d.id === params.id);
          if (row) row.status = params.status;
        },
        queueTelegramFallback: async (alertId: string, reason: string) => {
          if (telegramQueue.has(alertId)) return false;
          telegramQueue.add(alertId);
          deliveries.push({
            id: "del-tg-1",
            alert_id: alertId,
            channel: "telegram",
            provider_message_id: null,
            status: "pending",
            attempt_count: 0,
            max_attempts: 5,
            is_fallback: true,
            fallback_reason: reason,
            alert: deliveries[0].alert,
          });
          return true;
        },
        markProviderDeliverySuccess: async () => {},
        upsertSystemHealth: async () => {},
      };

      const dispatcher = new WorkerNotificationDispatcher(
        mockDb as never,
        "https://candlepulse.example.com",
        () => {}
      );

      await dispatcher.processDueDeliveries();
      // Calling queueTelegramFallback again for the same alert must deduplicate
      const secondQueueAttempt = await mockDb.queueTelegramFallback("alert-1", "Duplicate trigger");

      expect(deliveries.find((d) => d.channel === "whatsapp")?.status).toBe("failed");
      expect(deliveries.find((d) => d.channel === "telegram")?.status).toBe("sent");
      expect(secondQueueAttempt).toBe(false);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("33, 34, 35. Telegram delivery handles success, invalid token (401), and invalid chat ID (400)", async () => {
    const text = formatTelegramAlertMessage(SAMPLE_SIGNAL, "https://candlepulse.example.com");
    expect(text).toContain("CANDLEPULSE");
    expect(text).toContain("$90,500.50");

    const okRes = await sendTelegramMessage({
      credentials: { botToken: "123456:ABCDEF1234567890ABCDEF", chatId: "999" },
      text,
      fetchImpl: async () =>
        new Response(JSON.stringify({ ok: true, result: { message_id: 501 } }), {
          status: 200,
        }),
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.status).toBe("sent");

    const badTokenRes = await sendTelegramMessage({
      credentials: { botToken: "123456:BADTOKEN1234567890ABCD", chatId: "999" },
      text,
      fetchImpl: async () =>
        new Response(JSON.stringify({ ok: false, error_code: 401, description: "Unauthorized" }), {
          status: 401,
        }),
    });
    expect(badTokenRes.ok).toBe(false);
    expect(badTokenRes.permanentFailure).toBe(true);

    const badChatRes = await sendTelegramMessage({
      credentials: { botToken: "123456:ABCDEF1234567890ABCDEF", chatId: "invalid" },
      text,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: chat not found" }),
          { status: 400 }
        ),
    });
    expect(badChatRes.ok).toBe(false);
    expect(badChatRes.permanentFailure).toBe(true);
  });
});
