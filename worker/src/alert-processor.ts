import {
  BreakoutDetector,
  CandleStateEngine,
  evaluateTradingSchedule,
  type AgentSettingsConfig,
  type BinanceTradeEvent,
  type BreakoutSignal,
  type MarketTelemetrySnapshot,
} from "@candlepulse/core";
import { fetchBinanceHistoricalKlines } from "./binance.js";
import type { WorkerDatabase } from "./database.js";
import type { WorkerNotificationDispatcher } from "./notifications.js";

export class AlertProcessor {
  public readonly candleEngine = new CandleStateEngine();
  public readonly breakoutDetector = new BreakoutDetector();

  private settings: AgentSettingsConfig;
  private livePrice: number | null = null;
  private lastTradeAt: number | null = null;
  private lastSignalAt: number | null = null;
  private wasScheduleOpen = false;
  private reconcilingRollover = false;

  constructor(
    initialSettings: AgentSettingsConfig,
    private readonly db: WorkerDatabase,
    private readonly dispatcher: WorkerNotificationDispatcher,
    private readonly restUrl: string,
    private readonly log: (level: "info" | "warn" | "error", msg: string, meta?: unknown) => void
  ) {
    this.settings = initialSettings;
  }

  public updateSettings(next: AgentSettingsConfig): void {
    this.settings = next;
  }

  public getSettings(): AgentSettingsConfig {
    return this.settings;
  }

  public async onBinanceConnected(klines: unknown[]): Promise<void> {
    const nowMs = Date.now();
    const { previousCompletedCandle, currentCandle } =
      this.candleEngine.initializeFromKlines(klines, nowMs);

    // Hydrate already-triggered signals for this hour from DB so restarts never duplicate
    const existingSignals = await this.db.getTriggeredSignalsForCandle(currentCandle.openTime);
    this.breakoutDetector.hydrateCandleEligibility(currentCandle.openTime, existingSignals);
    this.breakoutDetector.resetForReconnect();

    this.log("info", "Candle state initialized/reconciled from Binance REST", {
      previousCandleOpen: new Date(previousCompletedCandle.openTime).toISOString(),
      previousHigh: previousCompletedCandle.high,
      previousLow: previousCompletedCandle.low,
      currentCandleOpen: new Date(currentCandle.openTime).toISOString(),
      existingSignals,
    });
  }

  public onBinanceDisconnected(reason: string): void {
    this.breakoutDetector.resetForReconnect();
    this.log("warn", "Market data disconnected; breakout detector paused", { reason });
  }

  public async onTrade(trade: BinanceTradeEvent, isMarketDataHealthy: boolean): Promise<void> {
    if (!this.candleEngine.isInitialized()) return;

    this.livePrice = trade.price;
    this.lastTradeAt = trade.tradeTime;

    const candleResult = this.candleEngine.processTrade(trade);
    if (candleResult.ignoredOutOfOrder || !candleResult.previousCompletedCandle || !candleResult.currentCandle) {
      return;
    }

    if (candleResult.rolledOver) {
      this.log("info", "New UTC 1H candle boundary reached", {
        newCandleOpen: new Date(candleResult.currentCandle.openTime).toISOString(),
        previousHigh: candleResult.previousCompletedCandle.high,
        previousLow: candleResult.previousCompletedCandle.low,
      });
      void this.reconcileJustClosedCandle(candleResult.previousCompletedCandle.openTime);
    }

    const scheduleEval = evaluateTradingSchedule(trade.tradeTime, this.settings);
    if (scheduleEval.isOpen && !this.wasScheduleOpen) {
      this.log("info", "IST trading session opened; validating market state", {
        localTime: scheduleEval.localTimeFormatted,
      });
    } else if (!scheduleEval.isOpen && this.wasScheduleOpen) {
      this.log("info", "IST trading session closed", {
        localTime: scheduleEval.localTimeFormatted,
      });
    }
    this.wasScheduleOpen = scheduleEval.isOpen;

    const signals = this.breakoutDetector.evaluateTick({
      price: trade.price,
      tradeTime: trade.tradeTime,
      symbol: this.settings.symbol,
      exchange: this.settings.exchange,
      timeframe: this.settings.timeframe,
      previousCompletedCandle: candleResult.previousCompletedCandle,
      currentCandleOpenTime: candleResult.currentCandle.openTime,
      isScheduleOpen: scheduleEval.isOpen,
      isMonitoringEnabled: this.settings.monitoringEnabled,
      isMarketDataHealthy,
    });

    for (const signal of signals) {
      await this.persistAndNotify(signal);
    }
  }

  private async reconcileJustClosedCandle(closedOpenTimeMs: number): Promise<void> {
    if (this.reconcilingRollover) return;
    this.reconcilingRollover = true;
    try {
      const klines = await fetchBinanceHistoricalKlines({
        restUrl: this.restUrl,
        symbol: this.settings.symbol,
        interval: "1h",
        limit: 3,
      });
      const match = klines.find((k) => Array.isArray(k) && Number(k[0]) === closedOpenTimeMs);
      if (match && Array.isArray(match)) {
        this.candleEngine.reconcileCompletedCandle({
          openTime: Number(match[0]),
          open: Number(match[1]),
          high: Number(match[2]),
          low: Number(match[3]),
          close: Number(match[4]),
          closeTime: Number(match[6]),
          isClosed: true,
        });
      }
    } catch (err) {
      this.log("warn", "Failed to REST-reconcile just-closed 1H candle", {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      this.reconcilingRollover = false;
    }
  }

  private async persistAndNotify(signal: BreakoutSignal): Promise<void> {
    this.lastSignalAt = signal.eventTime;
    this.log("info", `BREAKOUT DETECTED: ${signal.signal}`, {
      eventKey: signal.eventKey,
      price: signal.price,
      previousHigh: signal.previousHigh,
      previousLow: signal.previousLow,
    });

    const queueWhatsapp = this.settings.whatsappEnabled;
    const queueTelegram =
      this.settings.telegramEnabled &&
      (this.settings.alwaysSendTelegram || !this.settings.whatsappEnabled);

    const { inserted, alertId } = await this.db.recordBreakoutAlert(signal, {
      queueWhatsapp,
      queueTelegram,
    });

    if (!inserted || !alertId) {
      this.log("warn", "Duplicate alert rejected by database event_key uniqueness", {
        eventKey: signal.eventKey,
      });
      return;
    }

    await this.dispatcher.processDueDeliveries();
  }

  public getTelemetrySnapshot(params: {
    isConnected: boolean;
    isStale: boolean;
    reconnectCount: number;
  }): MarketTelemetrySnapshot {
    const prev = this.candleEngine.getPreviousCompletedCandle();
    const curr = this.candleEngine.getCurrentCandle();
    const schedule = evaluateTradingSchedule(Date.now(), this.settings);

    let marketDataState: MarketTelemetrySnapshot["marketDataState"] = "INITIALIZING";
    if (!params.isConnected) {
      marketDataState = "DISCONNECTED";
    } else if (params.isStale) {
      marketDataState = "STALE";
    } else if (prev && curr) {
      marketDataState = "LIVE";
    }

    return {
      symbol: this.settings.symbol,
      exchange: this.settings.exchange,
      livePrice: this.livePrice,
      previousHigh: prev?.high ?? null,
      previousLow: prev?.low ?? null,
      previousCandleOpenTime: prev?.openTime ?? null,
      currentCandleOpenTime: curr?.openTime ?? null,
      currentCandleHigh: curr?.high ?? null,
      currentCandleLow: curr?.low ?? null,
      lastTradeAt: this.lastTradeAt,
      lastSignalAt: this.lastSignalAt,
      reconnectCount: params.reconnectCount,
      marketDataState,
      sessionState: schedule.sessionStatus,
      monitoringEnabled: this.settings.monitoringEnabled,
    };
  }
}
