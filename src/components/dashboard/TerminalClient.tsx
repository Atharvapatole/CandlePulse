"use client";

import { useCallback, useEffect, useState } from "react";
import { getAppwritePublicConfig } from "@/lib/appwrite/config";
import { subscribeToDashboardRealtime } from "@/lib/appwrite/realtime";
import { AgentControlPanel } from "./AgentControlPanel";
import { DashboardHeader } from "./Header";
import { LiveAlertsFeed } from "./LiveAlertsFeed";
import { MarketMonitorCard } from "./MarketMonitorCard";
import { StatsGrid } from "./StatsGrid";
import type {
  AlertRow,
  DashboardMarketPayload,
  DashboardStatisticsPayload,
} from "./types";

interface TerminalClientProps {
  userEmail: string;
  userRole: "admin" | "viewer";
  initialMarket: DashboardMarketPayload;
  initialAlerts: AlertRow[];
  initialStats: DashboardStatisticsPayload;
  databaseWarning?: string | null;
}

export function TerminalClient({
  userEmail,
  userRole,
  initialMarket,
  initialAlerts,
  initialStats,
  databaseWarning,
}: TerminalClientProps) {
  const [market, setMarket] = useState<DashboardMarketPayload>(initialMarket);
  const [alerts, setAlerts] = useState<AlertRow[]>(initialAlerts);
  const [stats, setStats] = useState<DashboardStatisticsPayload>(initialStats);
  const [toggling, setToggling] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const databaseId = getAppwritePublicConfig().databaseId;

  const refreshAll = useCallback(async () => {
    try {
      const [mRes, aRes, sRes] = await Promise.all([
        fetch("/api/dashboard/market", { cache: "no-store" }),
        fetch("/api/dashboard/alerts?limit=50", { cache: "no-store" }),
        fetch("/api/dashboard/statistics", { cache: "no-store" }),
      ]);
      if (mRes.ok) setMarket(await mRes.json());
      if (aRes.ok) {
        const aJson = await aRes.json();
        setAlerts(aJson.alerts ?? []);
      }
      if (sRes.ok) setStats(await sRes.json());
    } catch {
      // ignore transient network errors on background refresh
    }
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeToDashboardRealtime({
      onAlertEvent: () => void refreshAll(),
      onDeliveryEvent: () => void refreshAll(),
      onHealthEvent: () => void refreshAll(),
      onSettingsEvent: () => void refreshAll(),
    });

    // Periodic staleness check so worker OFFLINE is detected even if no DB rows change
    const interval = setInterval(() => {
      void refreshAll();
    }, 15_000);

    return () => {
      clearInterval(interval);
      unsubscribe();
    };
  }, [refreshAll]);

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
      await refreshAll();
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
      await refreshAll();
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
        {databaseWarning && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            <strong>Appwrite Database Setup Required:</strong> {databaseWarning} — Run{" "}
            <code className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-amber-100">
              npm run appwrite:init
            </code>{" "}
            to verify Appwrite database (<code className="font-mono">{databaseId}</code>) and its collections.
          </div>
        )}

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
