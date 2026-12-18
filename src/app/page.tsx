import { redirect } from "next/navigation";
import { Timestamp } from "firebase-admin/firestore";
import { DateTime } from "luxon";
import { evaluateTradingSchedule } from "@candlepulse/core";
import { getFirebaseAdminFirestore } from "@/lib/firebase/admin";
import {
  FIRESTORE_COLLECTIONS,
  getAuthenticatedContext,
} from "@/lib/firebase/auth";
import {
  getAgentSettingsForUser,
  listSystemHealthDocs,
  listUserAlertsWithDeliveries,
} from "@/lib/firebase/firestore";
import { TerminalClient } from "@/components/dashboard/TerminalClient";
import type {
  AlertRow,
  DashboardMarketPayload,
  DashboardStatisticsPayload,
  SystemHealthRow,
} from "@/components/dashboard/types";

export const dynamic = "force-dynamic";

const WORKER_HEARTBEAT_STALE_MS = 45_000;

export default async function DashboardPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    redirect("/login");
  }

  const db = getFirebaseAdminFirestore();
  const nowMs = Date.now();
  const istStartTs = Timestamp.fromDate(
    DateTime.now().setZone("Asia/Kolkata").startOf("day").toUTC().toJSDate()
  );

  const alertsCol = db.collection(FIRESTORE_COLLECTIONS.alerts);
  const delCol = db.collection(FIRESTORE_COLLECTIONS.deliveries);

  const [
    { settings },
    healthDocs,
    alertDocs,
    todayBuySnap,
    todaySellSnap,
    totalAlertsSnap,
    waDeliveredSnap,
    tgFallbackSnap,
    failedSnap,
  ] = await Promise.all([
    getAgentSettingsForUser(ctx.userId),
    listSystemHealthDocs(),
    listUserAlertsWithDeliveries({
      userId: ctx.userId,
      limit: 50,
    }),
    alertsCol
      .where("userId", "==", ctx.userId)
      .where("signal", "==", "BUY")
      .where("eventTime", ">=", istStartTs)
      .count()
      .get(),
    alertsCol
      .where("userId", "==", ctx.userId)
      .where("signal", "==", "SELL")
      .where("eventTime", ">=", istStartTs)
      .count()
      .get(),
    alertsCol.where("userId", "==", ctx.userId).count().get(),
    delCol
      .where("userId", "==", ctx.userId)
      .where("channel", "==", "whatsapp")
      .where("status", "in", ["api_accepted", "sent", "delivered", "read"])
      .count()
      .get(),
    delCol
      .where("userId", "==", ctx.userId)
      .where("channel", "==", "telegram")
      .where("isFallback", "==", true)
      .count()
      .get(),
    delCol
      .where("userId", "==", ctx.userId)
      .where("status", "in", ["failed", "unknown"])
      .count()
      .get(),
  ]);

  const schedule = evaluateTradingSchedule(nowMs, settings);
  const normalizedHealth: SystemHealthRow[] = healthDocs.map((doc) => {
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
      id: doc.id,
      component: doc.component,
      status: doc.status,
      effective_status: effectiveStatus,
      is_stale: isStale,
      last_heartbeat: doc.lastHeartbeat,
      last_success_at: doc.lastSuccessAt,
      last_error: doc.lastError,
      metadata: doc.metadata,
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
    id: a.id,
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
      id: d.id,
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
    todayBuySignals: todayBuySnap.data().count,
    todaySellSignals: todaySellSnap.data().count,
    totalAlerts: totalAlertsSnap.data().count,
    whatsappDelivered: waDeliveredSnap.data().count,
    telegramFallbackCount: tgFallbackSnap.data().count,
    failedDeliveriesCount: failedSnap.data().count,
  };

  return (
    <TerminalClient
      userId={ctx.userId}
      userEmail={ctx.email}
      userRole={ctx.role}
      initialMarket={initialMarket}
      initialAlerts={initialAlerts}
      initialStats={initialStats}
    />
  );
}
