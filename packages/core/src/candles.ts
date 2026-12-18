import type { BinanceTradeEvent, Candle } from "./types.js";

export const ONE_HOUR_MS = 3_600_000;

export function getUtcHourOpenTime(timestampMs: number): number {
  return Math.floor(timestampMs / ONE_HOUR_MS) * ONE_HOUR_MS;
}

export function getUtcHourCloseTime(openTimeMs: number): number {
  return openTimeMs + ONE_HOUR_MS - 1;
}

/**
 * Parses a raw Binance Spot REST /api/v3/klines tuple into a structured Candle.
 * Tuple layout: [openTime, open, high, low, close, volume, closeTime, ...]
 */
export function parseBinanceKlineTuple(raw: unknown, nowMs: number): Candle {
  if (!Array.isArray(raw) || raw.length < 7) {
    throw new Error("Malformed Binance kline entry");
  }
  const openTime = Number(raw[0]);
  const open = Number(raw[1]);
  const high = Number(raw[2]);
  const low = Number(raw[3]);
  const close = Number(raw[4]);
  const closeTime = Number(raw[6]);

  if (
    !Number.isFinite(openTime) ||
    !Number.isFinite(open) ||
    !Number.isFinite(high) ||
    !Number.isFinite(low) ||
    !Number.isFinite(close) ||
    !Number.isFinite(closeTime)
  ) {
    throw new Error("Non-numeric fields in Binance kline entry");
  }

  return {
    openTime,
    closeTime,
    open,
    high,
    low,
    close,
    isClosed: nowMs > closeTime,
  };
}

/**
 * Parses a raw Binance Spot @trade WebSocket payload into a validated BinanceTradeEvent.
 * Returns null for malformed or invalid trade events.
 */
export function parseBinanceTradePayload(rawJson: string | unknown): BinanceTradeEvent | null {
  try {
    const msg = typeof rawJson === "string" ? JSON.parse(rawJson) : rawJson;
    if (!msg || typeof msg !== "object") return null;

    const record = msg as Record<string, unknown>;
    if (record.e !== "trade") return null;

    const symbol = typeof record.s === "string" ? record.s.toUpperCase() : "";
    const tradeId = Number(record.t);
    const price = Number(record.p);
    const quantity = Number(record.q);
    const tradeTime = Number(record.T);
    const eventTime = Number(record.E);

    if (
      !symbol ||
      !Number.isInteger(tradeId) ||
      tradeId < 0 ||
      !Number.isFinite(price) ||
      price <= 0 ||
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      !Number.isFinite(tradeTime) ||
      tradeTime <= 0 ||
      !Number.isFinite(eventTime) ||
      eventTime <= 0
    ) {
      return null;
    }

    return {
      symbol,
      tradeId,
      price,
      quantity,
      tradeTime,
      eventTime,
    };
  } catch {
    return null;
  }
}

export interface CandleProcessResult {
  rolledOver: boolean;
  ignoredOutOfOrder: boolean;
  previousCompletedCandle: Candle | null;
  currentCandle: Candle | null;
}

/**
 * Deterministic 1-hour UTC candle state engine.
 * Always distinguishes between `previousCompletedCandle` (the reference PH/PL source)
 * and `currentCandle` (forming candle). Never compares live price against `currentCandle`'s
 * own high/low.
 */
export class CandleStateEngine {
  private previousCompleted: Candle | null = null;
  private current: Candle | null = null;
  private lastTradeTimeMs = 0;

  public getPreviousCompletedCandle(): Candle | null {
    return this.previousCompleted ? { ...this.previousCompleted } : null;
  }

  public getCurrentCandle(): Candle | null {
    return this.current ? { ...this.current } : null;
  }

  public isInitialized(): boolean {
    return this.previousCompleted !== null && this.current !== null;
  }

  public reset(): void {
    this.previousCompleted = null;
    this.current = null;
    this.lastTradeTimeMs = 0;
  }

  /**
   * Initializes or reconciles candle state from Binance REST klines.
   * Expects at least 2 klines (1 completed + 1 forming, or 2 completed if right on boundary).
   */
  public initializeFromKlines(rawKlines: unknown[], nowMs: number): {
    previousCompletedCandle: Candle;
    currentCandle: Candle;
  } {
    const parsed = rawKlines
      .map((k) => parseBinanceKlineTuple(k, nowMs))
      .sort((a, b) => a.openTime - b.openTime);

    const currentHourOpen = getUtcHourOpenTime(nowMs);
    const expectedPrevOpen = currentHourOpen - ONE_HOUR_MS;

    const prevCandidate =
      parsed.find((c) => c.openTime === expectedPrevOpen) ??
      [...parsed].reverse().find((c) => c.openTime < currentHourOpen);

    if (!prevCandidate) {
      throw new Error("Unable to locate previous completed 1H candle from Binance klines");
    }

    const completedPrev: Candle = {
      ...prevCandidate,
      isClosed: true,
    };

    const existingCurrent = parsed.find((c) => c.openTime === currentHourOpen);
    const formingCurrent: Candle = existingCurrent
      ? { ...existingCurrent, isClosed: false }
      : {
          openTime: currentHourOpen,
          closeTime: getUtcHourCloseTime(currentHourOpen),
          open: completedPrev.close,
          high: completedPrev.close,
          low: completedPrev.close,
          close: completedPrev.close,
          isClosed: false,
        };

    this.previousCompleted = completedPrev;
    this.current = formingCurrent;

    return {
      previousCompletedCandle: { ...completedPrev },
      currentCandle: { ...formingCurrent },
    };
  }

  /**
   * Advances candle boundaries if `nowMs` has crossed a UTC hour boundary even
   * before a trade arrives, finalizing the previous candle.
   */
  public syncToClock(nowMs: number): boolean {
    if (!this.current) return false;
    const targetOpen = getUtcHourOpenTime(nowMs);
    if (targetOpen <= this.current.openTime) return false;

    const finalized: Candle = {
      ...this.current,
      isClosed: true,
    };
    this.previousCompleted = finalized;
    this.current = {
      openTime: targetOpen,
      closeTime: getUtcHourCloseTime(targetOpen),
      open: finalized.close,
      high: finalized.close,
      low: finalized.close,
      close: finalized.close,
      isClosed: false,
    };
    return true;
  }

  /**
   * Applies a validated trade event to the forming candle and handles UTC hour rollovers.
   */
  public processTrade(trade: BinanceTradeEvent): CandleProcessResult {
    const tradeOpenTime = getUtcHourOpenTime(trade.tradeTime);

    if (!this.current || !this.previousCompleted) {
      throw new Error("CandleStateEngine must be initialized from historical klines before processing trades");
    }

    // Ignore stale/out-of-order trades belonging to an already closed hour
    if (tradeOpenTime < this.current.openTime) {
      return {
        rolledOver: false,
        ignoredOutOfOrder: true,
        previousCompletedCandle: this.getPreviousCompletedCandle(),
        currentCandle: this.getCurrentCandle(),
      };
    }

    let rolledOver = false;
    if (tradeOpenTime > this.current.openTime) {
      // Finalize the forming candle into previousCompleted
      this.previousCompleted = {
        ...this.current,
        isClosed: true,
      };
      this.current = {
        openTime: tradeOpenTime,
        closeTime: getUtcHourCloseTime(tradeOpenTime),
        open: trade.price,
        high: trade.price,
        low: trade.price,
        close: trade.price,
        isClosed: false,
      };
      rolledOver = true;
    } else {
      // Update current forming candle OHLC; track out-of-order trade timestamps carefully
      if (trade.tradeTime < this.lastTradeTimeMs) {
        this.current.high = Math.max(this.current.high, trade.price);
        this.current.low = Math.min(this.current.low, trade.price);
        return {
          rolledOver: false,
          ignoredOutOfOrder: true,
          previousCompletedCandle: this.getPreviousCompletedCandle(),
          currentCandle: this.getCurrentCandle(),
        };
      }
      this.current.high = Math.max(this.current.high, trade.price);
      this.current.low = Math.min(this.current.low, trade.price);
      this.current.close = trade.price;
    }

    this.lastTradeTimeMs = Math.max(this.lastTradeTimeMs, trade.tradeTime);

    return {
      rolledOver,
      ignoredOutOfOrder: false,
      previousCompletedCandle: this.getPreviousCompletedCandle(),
      currentCandle: this.getCurrentCandle(),
    };
  }

  /**
   * Updates the finalized previous candle with exact Binance REST kline OHLC after hour rollover.
   */
  public reconcileCompletedCandle(candle: Candle): void {
    if (this.previousCompleted && candle.openTime === this.previousCompleted.openTime) {
      this.previousCompleted = { ...candle, isClosed: true };
    }
  }
}
