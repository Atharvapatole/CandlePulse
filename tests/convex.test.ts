import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_AGENT_SETTINGS,
  encryptJson,
  type BreakoutSignal,
} from "@candlepulse/core";
import schema from "../convex/schema";
import { assertWorkerSecret } from "../convex/lib/security";
import { WorkerDatabase, type ConvexWorkerClientLike } from "../worker/src/database";

describe("Convex Schema, Worker Security & WorkerDatabase Integration", () => {
  const ORIGINAL_SECRET = process.env.WORKER_SECRET;
  const TEST_ENC_KEY =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  beforeEach(() => {
    process.env.WORKER_SECRET = "super-secret-worker-token-2026";
    process.env.APP_ENCRYPTION_KEY = TEST_ENC_KEY;
  });

  it("Schema includes all required Convex and Auth tables", () => {
    const tableNames = Object.keys(schema.tables);
    expect(tableNames).toEqual(
      expect.arrayContaining([
        "users",
        "agentSettings",
        "integrationCredentials",
        "alerts",
        "notificationDeliveries",
        "webhookEvents",
        "systemHealth",
        "auditLogs",
      ])
    );
  });

  it("assertWorkerSecret enforces constant-time secret verification", () => {
    expect(() =>
      assertWorkerSecret("super-secret-worker-token-2026")
    ).not.toThrow();
    expect(() => assertWorkerSecret("wrong-secret")).toThrow(
      /Unauthorized worker credential/
    );
    expect(() => assertWorkerSecret("")).toThrow(
      /Unauthorized worker credential/
    );

    delete process.env.WORKER_SECRET;
    expect(() => assertWorkerSecret("anything")).toThrow(/WORKER_SECRET/);
    process.env.WORKER_SECRET = ORIGINAL_SECRET;
  });

  it("WorkerDatabase deduplicates breakout signals atomically and hydrates settings", async () => {
    const seenEventKeys = new Set<string>();

    const mockClient = {
      query: vi.fn(async (_fn: unknown, args: Record<string, unknown>) => {
        if ("candleOpenTimeMs" in args) {
          return ["BUY"];
        }
        if ("provider" in args && args.provider === "telegram") {
          return {
            connected: true,
            encryptedCredentials: encryptJson(
              { botToken: "bot:token", chatId: "12345" },
              TEST_ENC_KEY
            ),
          };
        }
        return null;
      }),
      mutation: vi.fn(async (_fn: unknown, args: Record<string, unknown>) => {
        if ("eventKey" in args && typeof args.eventKey === "string") {
          if (seenEventKeys.has(args.eventKey)) {
            return { inserted: false, alertId: null };
          }
          seenEventKeys.add(args.eventKey);
          return { inserted: true, alertId: "alert_doc_1" };
        }
        return { ok: true };
      }),
    } as unknown as ConvexWorkerClientLike;

    const db = new WorkerDatabase(
      "https://example.convex.cloud",
      "worker-secret-test",
      mockClient
    );

    const defaults = await db.loadAgentSettings();
    expect(defaults.symbol).toBe(DEFAULT_AGENT_SETTINGS.symbol);

    const tg = await db.getDecryptedTelegramCredentials();
    expect(tg.connected).toBe(true);
    expect(tg.credentials?.chatId).toBe("12345");

    const signals = await db.getTriggeredSignalsForCandle(1760000000000);
    expect(signals).toEqual(["BUY"]);

    const signal: BreakoutSignal = {
      eventKey: "binance:BTCUSDT:1h:1760000000000:BUY",
      symbol: "BTCUSDT",
      exchange: "Binance Spot",
      timeframe: "1h",
      signal: "BUY",
      price: 90500.5,
      previousHigh: 90500,
      previousLow: 89800,
      candleOpenTime: 1760000000000,
      referenceCandleOpenTime: 1759996400000,
      eventTime: 1760000100000,
    };

    const first = await db.recordBreakoutAlert(signal, {
      queueWhatsapp: true,
      queueTelegram: false,
    });
    expect(first).toEqual({ inserted: true, alertId: "alert_doc_1" });

    const duplicate = await db.recordBreakoutAlert(signal, {
      queueWhatsapp: true,
      queueTelegram: false,
    });
    expect(duplicate).toEqual({ inserted: false, alertId: null });
  });

  it("WorkerDatabase sanitizes optional null fields for Convex validators", async () => {
    const capturedCalls: Array<Record<string, unknown>> = [];
    const mockClient = {
      query: vi.fn(async () => []),
      mutation: vi.fn(async (_fn: unknown, args: Record<string, unknown>) => {
        capturedCalls.push(args);
        return true;
      }),
    } as unknown as ConvexWorkerClientLike;

    const db = new WorkerDatabase(
      "https://example.convex.cloud",
      "worker-secret-test",
      mockClient
    );

    await db.updateDeliveryStatus({
      id: "delivery_1",
      status: "sent",
      attemptCount: 1,
      providerMessageId: "tg_123",
      nextRetryAt: null,
      errorCode: null,
      lastError: null,
    });

    const deliveryArgs = capturedCalls[0];
    expect(deliveryArgs).not.toHaveProperty("nextRetryAt");
    expect(deliveryArgs).not.toHaveProperty("errorCode");
    expect(deliveryArgs).not.toHaveProperty("lastError");
    expect(deliveryArgs.providerMessageId).toBe("tg_123");

    await db.upsertSystemHealth({
      component: "market_worker",
      status: "healthy",
      lastHeartbeat: "2026-12-19T10:00:00.000Z",
      lastError: null,
    });

    const healthArgs = capturedCalls[1];
    expect(healthArgs.clearLastError).toBe(true);
    expect(healthArgs).not.toHaveProperty("lastError");
    expect(typeof healthArgs.lastHeartbeat).toBe("number");
  });
});
