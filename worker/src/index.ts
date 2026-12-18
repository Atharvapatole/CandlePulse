import { redactForLogs } from "@candlepulse/core";
import { AlertProcessor } from "./alert-processor.js";
import { BinanceMarketClient } from "./binance.js";
import { WorkerDatabase } from "./database.js";
import { WorkerHealthReporter } from "./health.js";
import { WorkerNotificationDispatcher } from "./notifications.js";

function log(level: "info" | "warn" | "error", message: string, meta?: unknown): void {
  const entry = {
    ts: new Date().toISOString(),
    level,
    service: "candlepulse-worker",
    message,
    ...(meta !== undefined ? { meta: redactForLogs(meta) } : {}),
  };
  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

async function main(): Promise<void> {
  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.trim();

  if (!projectId || !clientEmail || !privateKey) {
    throw new Error(
      "Missing FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, or FIREBASE_PRIVATE_KEY environment variables"
    );
  }

  const wsUrl =
    process.env.BINANCE_WS_URL?.trim() ||
    "wss://stream.binance.com:9443/ws/btcusdt@trade";
  const restUrl = process.env.BINANCE_REST_URL?.trim() || "https://api.binance.com";
  const dashboardUrl =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.APP_PUBLIC_URL?.trim() ||
    "https://candlepulse.vercel.app";
  const heartbeatIntervalMs = Number(
    process.env.WORKER_HEARTBEAT_INTERVAL_MS || 15_000
  );
  const staleThresholdMs = Number(process.env.STALE_DATA_THRESHOLD_MS || 60_000);
  const healthPort = Number(process.env.WORKER_HTTP_PORT || 8080);

  const db = new WorkerDatabase(projectId, clientEmail, privateKey);
  const initialSettings = await db.loadAgentSettings();
  const dispatcher = new WorkerNotificationDispatcher(db, dashboardUrl, log);
  const processor = new AlertProcessor(
    initialSettings,
    db,
    dispatcher,
    restUrl,
    log
  );

  const binance = new BinanceMarketClient({
    wsUrl,
    restUrl,
    symbol: initialSettings.symbol,
    staleThresholdMs,
    onTrade: (trade) => {
      void processor.onTrade(trade, binance.isMarketDataHealthy());
    },
    onConnected: async (klines) => {
      await processor.onBinanceConnected(klines);
    },
    onDisconnected: (reason) => {
      processor.onBinanceDisconnected(reason);
    },
    onStaleStateChanged: (isStale) => {
      if (isStale) {
        processor.breakoutDetector.resetForReconnect();
      }
      void healthReporter.publishHeartbeat();
    },
    onLog: log,
  });

  const healthReporter = new WorkerHealthReporter(
    db,
    binance,
    processor,
    heartbeatIntervalMs,
    healthPort,
    log
  );

  const settingsTimer = setInterval(async () => {
    try {
      const fresh = await db.loadAgentSettings();
      processor.updateSettings(fresh);
    } catch (err) {
      log("warn", "Failed to refresh agent_settings", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }, 10_000);

  const queueTimer = setInterval(() => {
    void dispatcher.processDueDeliveries();
  }, 5_000);

  const boundaryTimer = setInterval(() => {
    const rolled = processor.candleEngine.syncToClock(Date.now());
    if (rolled) {
      const curr = processor.candleEngine.getCurrentCandle();
      if (curr) {
        processor.breakoutDetector.hydrateCandleEligibility(curr.openTime, []);
      }
    }
  }, 5_000);

  healthReporter.start();
  await binance.start();

  const shutdown = async (signalName: string) => {
    log("info", `Received ${signalName}, shutting down gracefully...`);
    clearInterval(settingsTimer);
    clearInterval(queueTimer);
    clearInterval(boundaryTimer);
    binance.stop();
    await healthReporter.stop();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  log("error", "Fatal worker startup error", {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
