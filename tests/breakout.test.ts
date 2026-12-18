import { describe, expect, it } from "vitest";
import {
  BreakoutDetector,
  buildEventKey,
  type Candle,
} from "@candlepulse/core";

const PREV_CANDLE: Candle = {
  openTime: Date.UTC(2026, 11, 18, 4, 0, 0),
  closeTime: Date.UTC(2026, 11, 18, 4, 59, 59, 999),
  open: 90000,
  high: 90500,
  low: 89800,
  close: 90200,
  isClosed: true,
};

const HOUR_1_OPEN = Date.UTC(2026, 11, 18, 5, 0, 0);
const HOUR_2_OPEN = Date.UTC(2026, 11, 18, 6, 0, 0);

function tick(
  detector: BreakoutDetector,
  price: number,
  tradeTime: number,
  candleOpenTime = HOUR_1_OPEN,
  prevCandle = PREV_CANDLE
) {
  return detector.evaluateTick({
    price,
    tradeTime,
    symbol: "BTCUSDT",
    exchange: "BINANCE_SPOT",
    timeframe: "1h",
    previousCompletedCandle: prevCandle,
    currentCandleOpenTime: candleOpenTime,
    isScheduleOpen: true,
    isMonitoringEnabled: true,
    isMarketDataHealthy: true,
  });
}

describe("Breakout Detection Engine (Tests 1–10)", () => {
  it("1. Price below previous high: no BUY", () => {
    const detector = new BreakoutDetector();
    expect(tick(detector, 90200, HOUR_1_OPEN + 1_000)).toEqual([]);
    expect(tick(detector, 90499.5, HOUR_1_OPEN + 2_000)).toEqual([]);
    expect(tick(detector, 90500, HOUR_1_OPEN + 3_000)).toEqual([]);
  });

  it("2. Price crosses above previous high: BUY", () => {
    const detector = new BreakoutDetector();
    expect(tick(detector, 90499.5, HOUR_1_OPEN + 1_000)).toEqual([]);
    const signals = tick(detector, 90500.5, HOUR_1_OPEN + 2_000);
    expect(signals).toHaveLength(1);
    expect(signals[0].signal).toBe("BUY");
    expect(signals[0].price).toBe(90500.5);
    expect(signals[0].previousHigh).toBe(90500);
  });

  it("3. Price remains above previous high: no duplicate BUY", () => {
    const detector = new BreakoutDetector();
    tick(detector, 90499.5, HOUR_1_OPEN + 1_000);
    expect(tick(detector, 90500.5, HOUR_1_OPEN + 2_000)).toHaveLength(1);
    expect(tick(detector, 90550.0, HOUR_1_OPEN + 3_000)).toEqual([]);
    // Even if price dips back inside and crosses again in the same 1H candle
    expect(tick(detector, 90450.0, HOUR_1_OPEN + 4_000)).toEqual([]);
    expect(tick(detector, 90510.0, HOUR_1_OPEN + 5_000)).toEqual([]);
  });

  it("4. Price crosses below previous low: SELL", () => {
    const detector = new BreakoutDetector();
    expect(tick(detector, 89800.5, HOUR_1_OPEN + 1_000)).toEqual([]);
    const signals = tick(detector, 89799.5, HOUR_1_OPEN + 2_000);
    expect(signals).toHaveLength(1);
    expect(signals[0].signal).toBe("SELL");
    expect(signals[0].price).toBe(89799.5);
    expect(signals[0].previousLow).toBe(89800);
  });

  it("5. Price remains below previous low: no duplicate SELL", () => {
    const detector = new BreakoutDetector();
    tick(detector, 89800.5, HOUR_1_OPEN + 1_000);
    expect(tick(detector, 89799.5, HOUR_1_OPEN + 2_000)).toHaveLength(1);
    expect(tick(detector, 89700.0, HOUR_1_OPEN + 3_000)).toEqual([]);
    expect(tick(detector, 89850.0, HOUR_1_OPEN + 4_000)).toEqual([]);
    expect(tick(detector, 89780.0, HOUR_1_OPEN + 5_000)).toEqual([]);
  });

  it("6. Both directions cross during the same candle: BUY and SELL remain independent", () => {
    const detector = new BreakoutDetector();
    tick(detector, 90490, HOUR_1_OPEN + 1_000);
    const buySignals = tick(detector, 90510, HOUR_1_OPEN + 2_000);
    expect(buySignals).toHaveLength(1);
    expect(buySignals[0].signal).toBe("BUY");

    // Reversal within the same candle crosses below PL -> SELL must still trigger
    tick(detector, 89805, HOUR_1_OPEN + 3_000);
    const sellSignals = tick(detector, 89790, HOUR_1_OPEN + 4_000);
    expect(sellSignals).toHaveLength(1);
    expect(sellSignals[0].signal).toBe("SELL");
  });

  it("7. New candle starts: both eligibility states reset", () => {
    const detector = new BreakoutDetector();
    tick(detector, 90490, HOUR_1_OPEN + 1_000);
    expect(tick(detector, 90510, HOUR_1_OPEN + 2_000)).toHaveLength(1);
    tick(detector, 89810, HOUR_1_OPEN + 3_000);
    expect(tick(detector, 89790, HOUR_1_OPEN + 4_000)).toHaveLength(1);

    const nextPrevCandle: Candle = {
      ...PREV_CANDLE,
      openTime: HOUR_1_OPEN,
      closeTime: HOUR_2_OPEN - 1,
      high: 90600,
      low: 89700,
    };

    // New candle starts -> inside range, then crosses new PH
    expect(tick(detector, 90550, HOUR_2_OPEN + 1_000, HOUR_2_OPEN, nextPrevCandle)).toEqual([]);
    const newBuy = tick(detector, 90620, HOUR_2_OPEN + 2_000, HOUR_2_OPEN, nextPrevCandle);
    expect(newBuy).toHaveLength(1);
    expect(newBuy[0].signal).toBe("BUY");
  });

  it("8. Application initializes beyond previous high: no historical BUY", () => {
    const detector = new BreakoutDetector();
    expect(tick(detector, 91000, HOUR_1_OPEN + 1_000)).toEqual([]);
    expect(tick(detector, 91100, HOUR_1_OPEN + 2_000)).toEqual([]);
  });

  it("9. Application initializes beyond previous low: no historical SELL", () => {
    const detector = new BreakoutDetector();
    expect(tick(detector, 89000, HOUR_1_OPEN + 1_000)).toEqual([]);
    expect(tick(detector, 88900, HOUR_1_OPEN + 2_000)).toEqual([]);
  });

  it("10. Duplicate event rejected via deterministic eventKey and hydration", () => {
    const key1 = buildEventKey({
      exchange: "BINANCE_SPOT",
      symbol: "BTCUSDT",
      timeframe: "1h",
      candleOpenTime: HOUR_1_OPEN,
      signal: "BUY",
    });
    const key2 = buildEventKey({
      exchange: "BINANCE_SPOT",
      symbol: "BTCUSDT",
      timeframe: "1h",
      candleOpenTime: HOUR_1_OPEN,
      signal: "BUY",
    });
    expect(key1).toBe(key2);

    // Simulating worker restart mid-candle hydrated from DB alerts
    const restartedDetector = new BreakoutDetector();
    restartedDetector.hydrateCandleEligibility(HOUR_1_OPEN, ["BUY"]);
    tick(restartedDetector, 90490, HOUR_1_OPEN + 10_000);
    expect(tick(restartedDetector, 90520, HOUR_1_OPEN + 11_000)).toEqual([]);
  });
});
