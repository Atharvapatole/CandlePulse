"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { DateTime } from "luxon";
import {
  Activity,
  Database,
  MessageCircle,
  RefreshCw,
  Send,
  Server,
  Wifi,
} from "lucide-react";
import { evaluateTradingSchedule } from "@candlepulse/core/client";
import { api } from "@convex/_generated/api";
import { DashboardHeader } from "@/components/dashboard/Header";
import type {
  DashboardMarketPayload,
  SystemHealthRow,
} from "@/components/dashboard/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface HealthClientProps {
  userEmail: string;
  userRole: "admin" | "viewer";
  initialMarket: DashboardMarketPayload;
}

const COMPONENT_META: Record<
  string,
  { title: string; subtitle: string; icon: typeof Activity }
> = {
  binance_ws: {
    title: "Binance WebSocket",
    subtitle: "wss://stream.binance.com:9443/ws/btcusdt@trade",
    icon: Wifi,
  },
  market_worker: {
    title: "Market Worker",
    subtitle: "Persistent Node.js candle & breakout engine",
    icon: Activity,
  },
  convex_db: {
    title: "Convex Database & Reactive Sync",
    subtitle: "Primary database, server functions & realtime queries",
    icon: Database,
  },
  whatsapp_api: {
    title: "WhatsApp Cloud API",
    subtitle: "Meta Graph API primary alert channel",
    icon: MessageCircle,
  },
  telegram_api: {
    title: "Telegram Bot API",
    subtitle: "Secondary fallback alert channel",
    icon: Send,
  },
  dashboard_backend: {
    title: "Dashboard Backend",
    subtitle: "Next.js App Router API & Webhook receiver",
    icon: Server,
  },
};

const WORKER_HEARTBEAT_STALE_MS = 45_000;

function fmtIst(iso: string | null | undefined): string {
  if (!iso) return "Never";
  return `${DateTime.fromISO(iso).setZone("Asia/Kolkata").toFormat(
    "dd LLL yyyy, hh:mm:ss a"
  )} IST`;
}

export function HealthClient({
  userEmail,
  userRole,
  initialMarket,
}: HealthClientProps) {
  const liveHealth = useQuery(api.health.getSystemHealth);
  const liveSettings = useQuery(api.settings.getAgentSettings);
  const [nowMs, setNowMs] = useState<number>(initialMarket.serverTimeMs);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  const market = useMemo<DashboardMarketPayload>(() => {
    const settings = liveSettings ?? initialMarket.settings;
    const rawHealth = (liveHealth ?? initialMarket.systemHealth) as SystemHealthRow[];
    const normalized = rawHealth.map((row) => {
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

    const workerHealth = normalized.find((h) => h.component === "market_worker");
    const workerOnline = workerHealth?.effective_status === "healthy";

    return {
      settings,
      schedule: evaluateTradingSchedule(nowMs, settings),
      workerOnline,
      telemetry: workerOnline
        ? ((workerHealth?.metadata as unknown as DashboardMarketPayload["telemetry"]) ??
            null)
        : null,
      systemHealth: normalized,
      serverTimeMs: nowMs,
    };
  }, [liveHealth, liveSettings, initialMarket, nowMs]);

  async function manualRefresh() {
    setRefreshing(true);
    setNowMs(Date.now());
    await new Promise((r) => setTimeout(r, 250));
    setRefreshing(false);
  }

  const order = [
    "binance_ws",
    "market_worker",
    "convex_db",
    "whatsapp_api",
    "telegram_api",
    "dashboard_backend",
  ];

  const sorted = [...market.systemHealth].sort(
    (a, b) => order.indexOf(a.component) - order.indexOf(b.component)
  );

  return (
    <div className="min-h-screen">
      <DashboardHeader
        userEmail={userEmail}
        userRole={userRole}
        monitoringEnabled={market.settings.monitoringEnabled}
        workerOnline={market.workerOnline}
        sessionStatus={market.schedule.sessionStatus}
      />

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-white">
              System & Connection Health
            </h1>
            <p className="text-xs text-slate-400">
              Reactive Convex status across market data, persistent worker,
              database, and notification providers. Worker flips to OFFLINE if
              heartbeats stop for &gt;45s.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void manualRefresh()}
            disabled={refreshing}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
            />
            Refresh Diagnostics
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {sorted.map((row) => {
            const meta = COMPONENT_META[row.component] ?? {
              title: row.component,
              subtitle: "System component",
              icon: Server,
            };
            const Icon = meta.icon;
            const status = row.effective_status ?? row.status;

            const badgeVariant =
              status === "healthy"
                ? "success"
                : status === "degraded"
                  ? "warning"
                  : status === "not_configured"
                    ? "muted"
                    : "danger";

            return (
              <Card key={row.component}>
                <CardHeader className="flex flex-row items-start justify-between gap-3 pb-3">
                  <div className="flex items-start gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900">
                      <Icon className="h-4 w-4 text-sky-400" />
                    </div>
                    <div>
                      <CardTitle>{meta.title}</CardTitle>
                      <CardDescription className="mt-0.5 break-all">
                        {meta.subtitle}
                      </CardDescription>
                    </div>
                  </div>
                  <Badge variant={badgeVariant}>
                    {status.replace("_", " ").toUpperCase()}
                  </Badge>
                </CardHeader>

                <CardContent className="space-y-2 border-t border-slate-800/70 pt-3 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Last Heartbeat</span>
                    <span className="font-mono tabular-nums text-slate-200">
                      {fmtIst(row.last_heartbeat)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Last Successful</span>
                    <span className="font-mono tabular-nums text-slate-200">
                      {fmtIst(row.last_success_at)}
                    </span>
                  </div>
                  <div className="pt-1">
                    <span className="text-slate-400">Last Error:</span>
                    <p
                      className={
                        row.last_error
                          ? "mt-0.5 rounded bg-rose-500/10 px-2 py-1 font-mono text-[11px] text-rose-300"
                          : "mt-0.5 text-slate-500"
                      }
                    >
                      {row.last_error || "None"}
                    </p>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </main>
    </div>
  );
}
