"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { evaluateTradingSchedule } from "@candlepulse/core/client";
import { api } from "@convex/_generated/api";
import { AgentControlPanel } from "./AgentControlPanel";
import { DashboardHeader } from "./Header";
import { LiveAlertsFeed } from "./LiveAlertsFeed";
import { MarketMonitorCard } from "./MarketMonitorCard";
import { StatsGrid } from "./StatsGrid";
import type {
  AlertRow,
  DashboardMarketPayload,
  DashboardStatisticsPayload,
  SystemHealthRow,
} from "./types";

interface TerminalClientProps {
  userEmail: string;
  userRole: "admin" | "viewer";
  initialMarket: DashboardMarketPayload;
  initialAlerts: AlertRow[];
  initialStats: DashboardStatisticsPayload;
}

const WORKER_HEARTBEAT_STALE_MS = 45_000;

export function TerminalClient({
  userEmail,
  userRole,
  initialMarket,
  initialAlerts,
  initialStats,
}: TerminalClientProps) {
  // Reactive Convex subscriptions — update UI automatically without page refresh
  const liveSettings = useQuery(api.settings.getAgentSettings);
  const liveHealth = useQuery(api.health.getSystemHealth);
  const liveAlerts = useQuery(api.alerts.listAlerts, { limit: 50 });
  const liveStats = useQuery(api.alerts.getStatistics);

  const [nowMs, setNowMs] = useState<number>(initialMarket.serverTimeMs);
  const [toggling, setToggling] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  const market = useMemo<DashboardMarketPayload>(() => {
    const settings = liveSettings ?? initialMarket.settings;
    const rawHealth = (liveHealth ?? initialMarket.systemHealth) as SystemHealthRow[];

    const normalizedHealth = rawHealth.map((row) => {
      if (row.component === "market_worker" || row.component === "binance_ws") {
        const hb = row.last_heartbeat
          ? new Date(row.last_heartbeat).getTime()
          : 0;
        const isStale = !hb || nowMs - hb > WORKER_HEARTBEAT_STALE_MS;
        if (isStale) {
          return { ...row, effective_status: "offline" as const, is_stale: true };
        }
      }
      return row;
    });

    const workerHealth = normalizedHealth.find(
      (h) => h.component === "market_worker"
    );
    const workerOnline = workerHealth?.effective_status === "healthy";
    const schedule = evaluateTradingSchedule(nowMs, settings);

    return {
      settings,
      schedule,
      workerOnline,
      telemetry: workerOnline
        ? ((workerHealth?.metadata as unknown as DashboardMarketPayload["telemetry"]) ??
            null)
        : null,
      systemHealth: normalizedHealth,
      serverTimeMs: nowMs,
    };
  }, [liveSettings, liveHealth, initialMarket, nowMs]);

  const alerts = (liveAlerts ?? initialAlerts) as AlertRow[];
  const stats = (liveStats ?? initialStats) as DashboardStatisticsPayload;

  async function handleToggleMonitoring() {
    setToggling(true);
    setActionError(null);
    try {
      const endpoint = market.settings.monitoringEnabled
        ? "/api/agent/pause"
        : "/api/agent/resume";
      const res = await fetch(endpoint, { method: "POST" });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to update monitoring state");
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setToggling(false);
    }
  }

  async function handleRetryDelivery(deliveryId: string) {
    setRetryingId(deliveryId);
    setActionError(null);
    try {
      const res = await fetch("/api/admin/deliveries/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deliveryId }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Failed to queue retry");
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Retry failed");
    } finally {
      setRetryingId(null);
    }
  }

  return (
    <div className="min-h-screen">
      <DashboardHeader
        userEmail={userEmail}
        userRole={userRole}
        monitoringEnabled={market.settings.monitoringEnabled}
        workerOnline={market.workerOnline}
        sessionStatus={market.schedule.sessionStatus}
        onToggleMonitoring={handleToggleMonitoring}
        toggling={toggling}
      />

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {actionError && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
            {actionError}
          </div>
        )}

        <StatsGrid stats={stats} />

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <MarketMonitorCard
            symbol={market.settings.symbol}
            exchange={market.settings.exchange}
            workerOnline={market.workerOnline}
            telemetry={market.telemetry}
          />
          <AgentControlPanel
            data={market}
            userRole={userRole}
            onToggleMonitoring={handleToggleMonitoring}
            toggling={toggling}
          />
        </div>

        <LiveAlertsFeed
          alerts={alerts}
          userRole={userRole}
          onRetryDelivery={handleRetryDelivery}
          retryingId={retryingId}
        />
      </main>
    </div>
  );
}
