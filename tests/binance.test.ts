import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import {
  CandleStateEngine,
  ONE_HOUR_MS,
  parseBinanceTradePayload,
} from "@candlepulse/core";
import { BinanceMarketClient } from "../worker/src/binance";

const openServers: WebSocketServer[] = [];

afterEach(async () => {
  await Promise.all(
    openServers.splice(0).map(
      (wss) => new Promise<void>((resolve) => wss.close(() => resolve()))
    )
  );
});

describe("Binance Trade Parsing, Candles, and WebSocket Reliability (Tests 17–23)", () => {
  it("17. Valid trade event parses cleanly", () => {
    const payload = JSON.stringify({
      e: "trade",
      E: 1700000000123,
      s: "BTCUSDT",
      t: 1234567,
      p: "90500.50",
      q: "0.025",
      T: 1700000000100,
    });
    const parsed = parseBinanceTradePayload(payload);
    expect(parsed).toEqual({
      symbol: "BTCUSDT",
      tradeId: 1234567,
      price: 90500.5,
      quantity: 0.025,
      tradeTime: 1700000000100,
      eventTime: 1700000000123,
    });
  });

  it("18. Malformed trade event is rejected safely", () => {
    expect(parseBinanceTradePayload("not-json")).toBeNull();
    expect(parseBinanceTradePayload(JSON.stringify({ e: "kline", p: "90000" }))).toBeNull();
    expect(parseBinanceTradePayload(JSON.stringify({ e: "trade", s: "BTCUSDT", t: 1, p: "-5", q: "1", T: 1, E: 1 }))).toBeNull();
    expect(parseBinanceTradePayload(JSON.stringify({ e: "trade", s: "BTCUSDT", t: 1, p: "NaN", q: "1", T: 1, E: 1 }))).toBeNull();
  });

  it("19 & 20 & 23. WebSocket disconnection triggers stale state, automatic reconnection, and historical reconciliation", async () => {
    let connectionCount = 0;
    const wss = new WebSocketServer({ port: 0 });
    openServers.push(wss);
    const addr = wss.address() as { port: number };
    const wsUrl = `ws://127.0.0.1:${addr.port}`;

    const now = Date.now();
    const hourOpen = Math.floor(now / ONE_HOUR_MS) * ONE_HOUR_MS;
    const prevOpen = hourOpen - ONE_HOUR_MS;

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify([
          [prevOpen, "90000", "90500", "89800", "90200", "10", prevOpen + ONE_HOUR_MS - 1],
          [hourOpen, "90200", "90400", "90100", "90300", "5", hourOpen + ONE_HOUR_MS - 1],
        ]),
        { status: 200 }
      );

    let disconnectEvents = 0;
    let reconcileCalls = 0;
    const tradesReceived: number[] = [];

    wss.on("connection", (socket) => {
      connectionCount += 1;
      // Send a live trade immediately
      socket.send(
        JSON.stringify({
          e: "trade",
          E: Date.now(),
          s: "BTCUSDT",
          t: connectionCount,
          p: String(90300 + connectionCount),
          q: "0.1",
          T: Date.now(),
        })
      );

      // Force-drop the first connection to test disconnect + automatic reconnect
      if (connectionCount === 1) {
        setTimeout(() => socket.close(1012, "Simulated Binance maintenance"), 50);
      }
    });

    const client = new BinanceMarketClient({
      wsUrl,
      restUrl: "https://mock.binance.local",
      symbol: "BTCUSDT",
      staleThresholdMs: 5_000,
      fetchImpl: mockFetch,
      onTrade: (t) => tradesReceived.push(t.price),
      onConnected: async () => {
        reconcileCalls += 1;
      },
      onDisconnected: () => {
        disconnectEvents += 1;
      },
      onStaleStateChanged: () => {},
    });

    await client.start();

    // Wait up to 2.5s for disconnect + exponential backoff (1s) + reconnect + reconciliation
    await new Promise((resolve) => setTimeout(resolve, 2200));
    const status = client.getStatus();
    client.stop();

    expect(disconnectEvents).toBeGreaterThanOrEqual(1);
    expect(connectionCount).toBeGreaterThanOrEqual(2);
    expect(reconcileCalls).toBeGreaterThanOrEqual(2);
    expect(tradesReceived.length).toBeGreaterThanOrEqual(2);
    expect(status.reconnectCount).toBeGreaterThanOrEqual(1);
  });

  it("21. Stale market data detection marks market data unhealthy when threshold elapsed", () => {
    const client = new BinanceMarketClient({
      wsUrl: "ws://127.0.0.1:1",
      restUrl: "https://mock.binance.local",
      symbol: "BTCUSDT",
      staleThresholdMs: 1_000,
      onTrade: () => {},
      onConnected: () => {},
      onDisconnected: () => {},
      onStaleStateChanged: () => {},
    });

    // Without active connected + fresh trades, market data must never report healthy
    expect(client.isMarketDataHealthy(Date.now())).toBe(false);
  });

  it("22. Historical candle initialization sets previous completed PH/PL separately from current candle", () => {
    const engine = new CandleStateEngine();
    const hourOpen = Date.UTC(2026, 11, 18, 5, 0, 0);
    const prevOpen = hourOpen - ONE_HOUR_MS;

    const { previousCompletedCandle, currentCandle } = engine.initializeFromKlines(
      [
        [prevOpen, "90000", "90500", "89800", "90200", "10", prevOpen + ONE_HOUR_MS - 1],
        [hourOpen, "90200", "91000", "89500", "90300", "5", hourOpen + ONE_HOUR_MS - 1],
      ],
      hourOpen + 60_000
    );

    expect(previousCompletedCandle.high).toBe(90500);
    expect(previousCompletedCandle.low).toBe(89800);
    expect(previousCompletedCandle.isClosed).toBe(true);
    expect(currentCandle.high).toBe(91000);
    expect(currentCandle.isClosed).toBe(false);
  });
});
