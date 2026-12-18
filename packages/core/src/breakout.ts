import type { BreakoutSignal, Candle, SignalDirection } from "./types.js";

export function buildEventKey(params: {
  exchange: string;
  symbol: string;
  timeframe: string;
  candleOpenTime: number;
  signal: SignalDirection;
}): string {
  const iso = new Date(params.candleOpenTime).toISOString();
  return `${params.exchange}:${params.symbol}:${params.timeframe}:${iso}:${params.signal}`;
}

export interface BreakoutEvaluationInput {
  price: number;
  tradeTime: number;
  symbol: string;
  exchange: string;
  timeframe: string;
  previousCompletedCandle: Candle;
  currentCandleOpenTime: number;
  isScheduleOpen: boolean;
  isMonitoringEnabled: boolean;
  isMarketDataHealthy: boolean;
}

/**
 * Stateful BTC 1H Breakout Detection Engine.
 *
 * Implements exact crossing semantics:
 * - BUY:  PREVIOUS_P <= PH && P > PH
 * - SELL: PREVIOUS_P >= PL && P < PL
 *
 * Guarantees:
 * - Never fires on application startup / reconnect even if price is already beyond PH/PL
 * - Independent BUY and SELL eligibility per 1-hour candle
 * - Maximum 1 BUY and 1 SELL per 1-hour candle
 * - Resets eligibility automatically when `currentCandleOpenTime` advances
 * - Rejects out-of-order, stale, or disabled-schedule ticks safely
 */
export class BreakoutDetector {
  private previousPrice: number | null = null;
  private activeCandleOpenTime: number | null = null;
  private buyTriggered = false;
  private sellTriggered = false;
  private lastTradeTime = 0;

  public resetForReconnect(): void {
    // Clearing previousPrice forces the next live trade after reconnect to re-seed
    // PREVIOUS_P without emitting a false crossing across a disconnection gap.
    this.previousPrice = null;
  }

  public hardReset(): void {
    this.previousPrice = null;
    this.activeCandleOpenTime = null;
    this.buyTriggered = false;
    this.sellTriggered = false;
    this.lastTradeTime = 0;
  }

  public getState(): {
    previousPrice: number | null;
    activeCandleOpenTime: number | null;
    buyTriggered: boolean;
    sellTriggered: boolean;
  } {
    return {
      previousPrice: this.previousPrice,
      activeCandleOpenTime: this.activeCandleOpenTime,
      buyTriggered: this.buyTriggered,
      sellTriggered: this.sellTriggered,
    };
  }

  /**
   * Restores already-triggered directions for the current candle (e.g., from DB after worker restart)
   * so restarts within the same hour cannot duplicate signals.
   */
  public hydrateCandleEligibility(
    candleOpenTime: number,
    triggeredSignals: SignalDirection[]
  ): void {
    this.activeCandleOpenTime = candleOpenTime;
    this.buyTriggered = triggeredSignals.includes("BUY");
    this.sellTriggered = triggeredSignals.includes("SELL");
  }

  public evaluateTick(input: BreakoutEvaluationInput): BreakoutSignal[] {
    const {
      price,
      tradeTime,
      symbol,
      exchange,
      timeframe,
      previousCompletedCandle,
      currentCandleOpenTime,
      isScheduleOpen,
      isMonitoringEnabled,
      isMarketDataHealthy,
    } = input;

    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(tradeTime)) {
      return [];
    }

    // Ignore out-of-order trade timestamps to prevent false crossing inversions
    if (tradeTime < this.lastTradeTime) {
      return [];
    }
    this.lastTradeTime = tradeTime;

    // Reset independent BUY and SELL eligibility at new 1H candle boundary
    if (this.activeCandleOpenTime !== currentCandleOpenTime) {
      this.activeCandleOpenTime = currentCandleOpenTime;
      this.buyTriggered = false;
      this.sellTriggered = false;
    }

    // Do not emit alerts when data is stale/unhealthy, paused, or outside IST schedule
    if (!isMarketDataHealthy || !isMonitoringEnabled || !isScheduleOpen) {
      // Still update baseline price while market data is healthy so resuming inside
      // an already-broken-out region doesn't falsely fire as a fresh crossing, OR
      // reset baseline when data is unhealthy.
      this.previousPrice = isMarketDataHealthy ? price : null;
      return [];
    }

    // First observed live trade after startup/reconnect establishes PREVIOUS_P without firing
    if (this.previousPrice === null) {
      this.previousPrice = price;
      return [];
    }

    const prevP = this.previousPrice;
    const ph = previousCompletedCandle.high;
    const pl = previousCompletedCandle.low;
    const signals: BreakoutSignal[] = [];

    if (!this.buyTriggered && prevP <= ph && price > ph) {
      this.buyTriggered = true;
      signals.push({
        eventKey: buildEventKey({
          exchange,
          symbol,
          timeframe,
          candleOpenTime: currentCandleOpenTime,
          signal: "BUY",
        }),
        symbol,
        exchange,
        timeframe,
        signal: "BUY",
        price,
        previousHigh: ph,
        previousLow: pl,
        candleOpenTime: currentCandleOpenTime,
        referenceCandleOpenTime: previousCompletedCandle.openTime,
        eventTime: tradeTime,
      });
    }

    if (!this.sellTriggered && prevP >= pl && price < pl) {
      this.sellTriggered = true;
      signals.push({
        eventKey: buildEventKey({
          exchange,
          symbol,
          timeframe,
          candleOpenTime: currentCandleOpenTime,
          signal: "SELL",
        }),
        symbol,
        exchange,
        timeframe,
        signal: "SELL",
        price,
        previousHigh: ph,
        previousLow: pl,
        candleOpenTime: currentCandleOpenTime,
        referenceCandleOpenTime: previousCompletedCandle.openTime,
        eventTime: tradeTime,
      });
    }

    this.previousPrice = price;
    return signals;
  }
}
