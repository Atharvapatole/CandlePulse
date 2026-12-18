import WebSocket from "ws";
import {
  parseBinanceTradePayload,
  redactForLogs,
  type BinanceTradeEvent,
} from "@candlepulse/core";

export interface BinanceClientOptions {
  wsUrl: string;
  restUrl: string;
  symbol: string;
  staleThresholdMs: number;
  fetchImpl?: typeof fetch;
  onTrade: (trade: BinanceTradeEvent) => void;
  onConnected: (klines: unknown[]) => Promise<void> | void;
  onDisconnected: (reason: string) => void;
  onStaleStateChanged: (isStale: boolean) => void;
  onLog?: (level: "info" | "warn" | "error", msg: string, meta?: unknown) => void;
}

export async function fetchBinanceHistoricalKlines(params: {
  restUrl: string;
  symbol: string;
  interval?: string;
  limit?: number;
  fetchImpl?: typeof fetch;
}): Promise<unknown[]> {
  const {
    restUrl,
    symbol,
    interval = "1h",
    limit = 4,
    fetchImpl = fetch,
  } = params;

  const base = restUrl.replace(/\/+$/, "");
  const url = `${base}/api/v3/klines?symbol=${encodeURIComponent(
    symbol.toUpperCase()
  )}&interval=${encodeURIComponent(interval)}&limit=${limit}`;

  const res = await fetchImpl(url);
  if (!res.ok) {
    throw new Error(`Binance REST klines failed: HTTP ${res.status}`);
  }
  const data = (await res.json()) as unknown;
  if (!Array.isArray(data) || data.length < 2) {
    throw new Error("Binance REST klines returned insufficient candle history");
  }
  return data;
}

export class BinanceMarketClient {
  private ws: WebSocket | null = null;
  private stopped = false;
  private reconnectAttempts = 0;
  private reconnectCount = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private staleCheckTimer: NodeJS.Timeout | null = null;
  private lastTradeReceivedAt: number | null = null;
  private lastPongAt = 0;
  private isConnected = false;
  private isStale = true;
  private isReconciled = false;

  constructor(private readonly options: BinanceClientOptions) {}

  public getStatus(): {
    isConnected: boolean;
    isStale: boolean;
    isReconciled: boolean;
    lastTradeReceivedAt: number | null;
    reconnectCount: number;
  } {
    return {
      isConnected: this.isConnected,
      isStale: this.isStale,
      isReconciled: this.isReconciled,
      lastTradeReceivedAt: this.lastTradeReceivedAt,
      reconnectCount: this.reconnectCount,
    };
  }

  public isMarketDataHealthy(nowMs = Date.now()): boolean {
    if (!this.isConnected || !this.isReconciled || this.isStale) return false;
    if (this.lastTradeReceivedAt === null) return false;
    return nowMs - this.lastTradeReceivedAt <= this.options.staleThresholdMs;
  }

  public async start(): Promise<void> {
    this.stopped = false;
    this.startStaleWatcher();
    await this.connectAndReconcile();
  }

  public stop(): void {
    this.stopped = true;
    this.clearTimers();
    if (this.staleCheckTimer) {
      clearInterval(this.staleCheckTimer);
      this.staleCheckTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close(1000, "Worker shutting down");
      } catch {
        // ignore close errors during shutdown
      }
      this.ws = null;
    }
    this.isConnected = false;
    this.isReconciled = false;
    this.setStale(true);
  }

  private log(level: "info" | "warn" | "error", msg: string, meta?: unknown): void {
    this.options.onLog?.(level, msg, redactForLogs(meta));
  }

  private setStale(next: boolean): void {
    if (this.isStale !== next) {
      this.isStale = next;
      this.options.onStaleStateChanged(next);
    }
  }

  private clearTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private startStaleWatcher(): void {
    if (this.staleCheckTimer) clearInterval(this.staleCheckTimer);
    this.staleCheckTimer = setInterval(() => {
      if (this.stopped) return;
      if (!this.isConnected || !this.lastTradeReceivedAt) {
        this.setStale(true);
        return;
      }
      const ageMs = Date.now() - this.lastTradeReceivedAt;
      if (ageMs > this.options.staleThresholdMs) {
        this.log("warn", "Binance trade stream marked stale", { ageMs });
        this.setStale(true);
      }
    }, 5_000);
  }

  private async connectAndReconcile(): Promise<void> {
    if (this.stopped) return;
    this.isReconciled = false;
    this.setStale(true);

    try {
      const klines = await fetchBinanceHistoricalKlines({
        restUrl: this.options.restUrl,
        symbol: this.options.symbol,
        interval: "1h",
        limit: 4,
        fetchImpl: this.options.fetchImpl,
      });

      await this.options.onConnected(klines);
      this.isReconciled = true;
    } catch (err) {
      this.log("error", "Historical kline initialization/reconciliation failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      this.scheduleReconnect("Failed to fetch Binance REST klines");
      return;
    }

    this.openWebSocket();
  }

  private openWebSocket(): void {
    if (this.stopped) return;
    this.clearTimers();

    this.log("info", "Connecting to Binance Spot WebSocket", { url: this.options.wsUrl });
    const ws = new WebSocket(this.options.wsUrl);
    this.ws = ws;

    ws.on("open", () => {
      if (this.stopped) {
        ws.close();
        return;
      }
      this.isConnected = true;
      this.reconnectAttempts = 0;
      this.lastPongAt = Date.now();
      this.log("info", "Binance Spot WebSocket connected");

      this.heartbeatTimer = setInterval(() => {
        if (ws.readyState !== WebSocket.OPEN) return;
        const sincePong = Date.now() - this.lastPongAt;
        if (sincePong > 60_000) {
          this.log("warn", "Binance WebSocket heartbeat timeout; terminating socket", {
            sincePong,
          });
          ws.terminate();
          return;
        }
        ws.ping();
      }, 20_000);
    });

    ws.on("pong", () => {
      this.lastPongAt = Date.now();
    });

    ws.on("ping", (data) => {
      this.lastPongAt = Date.now();
      if (ws.readyState === WebSocket.OPEN) {
        ws.pong(data);
      }
    });

    ws.on("message", (raw) => {
      this.lastPongAt = Date.now();
      const text = typeof raw === "string" ? raw : raw.toString("utf8");
      const trade = parseBinanceTradePayload(text);
      if (!trade) {
        this.log("warn", "Ignored malformed Binance trade payload");
        return;
      }
      this.lastTradeReceivedAt = Date.now();
      if (this.isReconciled) {
        this.setStale(false);
        this.options.onTrade(trade);
      }
    });

    ws.on("close", (code, reasonBuf) => {
      const reason = reasonBuf?.toString("utf8") || `WebSocket closed (${code})`;
      this.handleDisconnect(reason);
    });

    ws.on("error", (err) => {
      this.log("error", "Binance WebSocket error", { error: err.message });
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.terminate();
      }
    });
  }

  private handleDisconnect(reason: string): void {
    this.clearTimers();
    this.isConnected = false;
    this.isReconciled = false;
    this.setStale(true);
    this.options.onDisconnected(reason);

    if (!this.stopped) {
      this.reconnectCount += 1;
      this.scheduleReconnect(reason);
    }
  }

  private scheduleReconnect(reason: string): void {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectAttempts += 1;
    const delayMs = Math.min(60_000, 1_000 * Math.pow(2, Math.min(this.reconnectAttempts - 1, 6)));
    this.log("warn", "Scheduling Binance WebSocket reconnect", {
      attempt: this.reconnectAttempts,
      delayMs,
      reason,
    });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connectAndReconcile();
    }, delayMs);
  }
}
