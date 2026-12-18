import http from "node:http";
import type { BinanceMarketClient } from "./binance.js";
import type { AlertProcessor } from "./alert-processor.js";
import type { WorkerDatabase } from "./database.js";

export class WorkerHealthReporter {
  private server: http.Server | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: WorkerDatabase,
    private readonly binance: BinanceMarketClient,
    private readonly processor: AlertProcessor,
    private readonly intervalMs: number,
    private readonly httpPort: number,
    private readonly log: (level: "info" | "warn" | "error", msg: string, meta?: unknown) => void
  ) {}

  public start(): void {
    this.startHttpServer();
    void this.publishHeartbeat();
    this.timer = setInterval(() => {
      void this.publishHeartbeat();
    }, this.intervalMs);
  }

  public async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }

    try {
      await this.db.upsertSystemHealth({
        component: "market_worker",
        status: "offline",
        lastError: "Worker stopped cleanly",
      });
      await this.db.upsertSystemHealth({
        component: "binance_ws",
        status: "offline",
      });
    } catch {
      // ignore during shutdown
    }

    if (this.server) {
      await new Promise<void>((resolve) => {
        this.server?.close(() => resolve());
      });
      this.server = null;
    }
  }

  public async publishHeartbeat(): Promise<void> {
    const nowIso = new Date().toISOString();
    const wsStatus = this.binance.getStatus();
    const telemetry = this.processor.getTelemetrySnapshot(wsStatus);

    try {
      await this.db.upsertSystemHealth({
        component: "market_worker",
        status: "healthy",
        lastHeartbeat: nowIso,
        lastSuccessAt: nowIso,
        lastError: null,
        metadata: telemetry as unknown as Record<string, unknown>,
      });

      const binanceHealthStatus = !wsStatus.isConnected
        ? "offline"
        : wsStatus.isStale
          ? "degraded"
          : "healthy";

      await this.db.upsertSystemHealth({
        component: "binance_ws",
        status: binanceHealthStatus,
        lastHeartbeat: wsStatus.lastTradeReceivedAt
          ? new Date(wsStatus.lastTradeReceivedAt).toISOString()
          : undefined,
        lastSuccessAt: !wsStatus.isStale && wsStatus.lastTradeReceivedAt
          ? new Date(wsStatus.lastTradeReceivedAt).toISOString()
          : undefined,
        lastError: !wsStatus.isConnected
          ? "WebSocket disconnected"
          : wsStatus.isStale
            ? "Trade stream stale"
            : null,
        metadata: {
          reconnectCount: wsStatus.reconnectCount,
          lastTradeAt: wsStatus.lastTradeReceivedAt,
          livePrice: telemetry.livePrice,
        },
      });
    } catch (err) {
      this.log("error", "Failed to publish worker heartbeat", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private startHttpServer(): void {
    this.server = http.createServer((req, res) => {
      if (req.url === "/health" || req.url === "/") {
        const wsStatus = this.binance.getStatus();
        const telemetry = this.processor.getTelemetrySnapshot(wsStatus);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            status: "ok",
            worker: "healthy",
            binance: wsStatus,
            telemetry,
            timestamp: new Date().toISOString(),
          })
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    this.server.listen(this.httpPort, "0.0.0.0", () => {
      this.log("info", `Worker health HTTP server listening on port ${this.httpPort}`);
    });
  }
}
