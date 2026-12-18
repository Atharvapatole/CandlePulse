import { redirect } from "next/navigation";
import { DateTime } from "luxon";
import { Query } from "node-appwrite";
import { evaluateTradingSchedule } from "@candlepulse/core";
import { getAuthenticatedContext } from "@/lib/appwrite/auth";
import { getAppwritePublicConfig } from "@/lib/appwrite/config";
import {
  getAgentSettingsForUser,
  listSystemHealthDocs,
  listUserAlertsWithDeliveries,
} from "@/lib/appwrite/database";
import { getAppwriteAdminServices } from "@/lib/appwrite/server";
import { TerminalClient } from "@/components/dashboard/TerminalClient";
import type {
  AlertRow,
  DashboardMarketPayload,
  DashboardStatisticsPayload,
  SystemHealthRow,
} from "@/components/dashboard/types";

export const dynamic = "force-dynamic";

const WORKER_HEARTBEAT_STALE_MS = 45_000;

function safeParseMetadata(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export default async function DashboardPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    redirect("/login");
  }

  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();
  const nowMs = Date.now();
  const istStartOfDay =
    DateTime.now().setZone("Asia/Kolkata").startOf("day").toUTC().toISO() ??
    new Date().toISOString();

  const [
    { settings },
    healthDocs,
    alertDocs,
    todayBuyRes,
    todaySellRes,
    totalAlertsRes,
    waDeliveredRes,
    tgFallbackRes,
    failedRes,
  ] = await Promise.all([
    getAgentSettingsForUser(ctx.userId),
    listSystemHealthDocs(),
    listUserAlertsWithDeliveries({
      userId: ctx.userId,
      role: ctx.role,
      limit: 50,
    }),
    databases.listDocuments(cfg.databaseId, cfg.collections.alerts, [
      Query.equal("userId", ctx.userId),
      Query.equal("signal", "BUY"),
      Query.greaterThanEqual("eventTime", istStartOfDay),
      Query.limit(1),
    ]),
    databases.listDocuments(cfg.databaseId, cfg.collections.alerts, [
      Query.equal("userId", ctx.userId),
      Query.equal("signal", "SELL"),
      Query.greaterThanEqual("eventTime", istStartOfDay),
      Query.limit(1),
    ]),
    databases.listDocuments(cfg.databaseId, cfg.collections.alerts, [
      Query.equal("userId", ctx.userId),
      Query.limit(1),
    ]),
    databases.listDocuments(cfg.databaseId, cfg.collections.deliveries, [
      Query.equal("userId", ctx.userId),
      Query.equal("channel", "whatsapp"),
      Query.equal("status", ["api_accepted", "sent", "delivered", "read"]),
      Query.limit(1),
    ]),
    databases.listDocuments(cfg.databaseId, cfg.collections.deliveries, [
      Query.equal("userId", ctx.userId),
      Query.equal("channel", "telegram"),
      Query.equal("isFallback", true),
      Query.limit(1),
    ]),
    databases.listDocuments(cfg.databaseId, cfg.collections.deliveries, [
      Query.equal("userId", ctx.userId),
      Query.equal("status", ["failed", "unknown"]),
      Query.limit(1),
    ]),
  ]);

  const schedule = evaluateTradingSchedule(nowMs, settings);
  const normalizedHealth: SystemHealthRow[] = healthDocs.map((doc) => {
    const metadata = safeParseMetadata(doc.metadataJson);
    let effectiveStatus = doc.status;
    let isStale = false;

    if (doc.component === "market_worker" || doc.component === "binance_ws") {
      const hb = doc.lastHeartbeat ? new Date(doc.lastHeartbeat).getTime() : 0;
      isStale = !hb || nowMs - hb > WORKER_HEARTBEAT_STALE_MS;
      if (isStale) {
        effectiveStatus = "offline";
      }
    }

    return {
      id: doc.$id,
      component: doc.component,
      status: doc.status,
      effective_status: effectiveStatus,
      is_stale: isStale,
      last_heartbeat: doc.lastHeartbeat,
      last_success_at: doc.lastSuccessAt,
      last_error: doc.lastError,
      metadata,
      updated_at: doc.updatedAt,
    };
  });

  const workerHealth = normalizedHealth.find(
    (h) => h.component === "market_worker"
  );
  const workerOnline = workerHealth?.effective_status === "healthy";

  const initialMarket: DashboardMarketPayload = {
    settings,
    schedule,
    workerOnline,
    telemetry: workerOnline
      ? (workerHealth?.metadata as unknown as DashboardMarketPayload["telemetry"])
      : null,
    systemHealth: normalizedHealth,
    serverTimeMs: nowMs,
  };

  const initialAlerts: AlertRow[] = alertDocs.map((a) => ({
    id: a.$id,
    event_key: a.eventKey,
    symbol: a.symbol,
    exchange: a.exchange,
    timeframe: a.timeframe,
    signal: a.signal,
    price: a.price,
    previous_high: a.previousHigh,
    previous_low: a.previousLow,
    candle_open_time: a.candleOpenTime,
    event_time: a.eventTime,
    created_at: a.createdAt,
    deliveries: a.deliveries.map((d) => ({
      id: d.$id,
      alert_id: d.alertId,
      channel: d.channel,
      provider_message_id: d.providerMessageId,
      status: d.status,
      attempt_count: d.attemptCount,
      max_attempts: d.maxAttempts,
      is_fallback: d.isFallback,
      fallback_reason: d.fallbackReason,
      error_code: d.errorCode,
      last_error: d.lastError,
      created_at: d.createdAt,
      updated_at: d.updatedAt,
    })),
  }));

  const initialStats: DashboardStatisticsPayload = {
    todayBuySignals: todayBuyRes.total,
    todaySellSignals: todaySellRes.total,
    totalAlerts: totalAlertsRes.total,
    whatsappDelivered: waDeliveredRes.total,
    telegramFallbackCount: tgFallbackRes.total,
    failedDeliveriesCount: failedRes.total,
  };

  return (
    <TerminalClient
      userEmail={ctx.email}
      userRole={ctx.role}
      initialMarket={initialMarket}
      initialAlerts={initialAlerts}
      initialStats={initialStats}
    />
  );
}
