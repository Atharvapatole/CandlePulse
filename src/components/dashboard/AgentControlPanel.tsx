"use client";

import Link from "next/link";
import { DateTime } from "luxon";
import {
  Activity,
  CheckCircle2,
  Pause,
  Play,
  ShieldAlert,
  Wifi,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { DashboardMarketPayload } from "./types";

interface AgentControlPanelProps {
  data: DashboardMarketPayload;
  userRole: "admin" | "viewer";
  onToggleMonitoring: () => Promise<void>;
  toggling: boolean;
}

function fmtRelative(iso: string | number | null | undefined): string {
  if (!iso) return "Never";
  const dt =
    typeof iso === "number"
      ? DateTime.fromMillis(iso)
      : DateTime.fromISO(iso);
  if (!dt.isValid) return "Never";
  return `${dt.setZone("Asia/Kolkata").toFormat("hh:mm:ss a")} IST`;
}

export function AgentControlPanel({
  data,
  userRole,
  onToggleMonitoring,
  toggling,
}: AgentControlPanelProps) {
  const workerRow = data.systemHealth.find((h) => h.component === "market_worker");
  const binanceRow = data.systemHealth.find((h) => h.component === "binance_ws");
  const waRow = data.systemHealth.find((h) => h.component === "whatsapp_api");
  const tgRow = data.systemHealth.find((h) => h.component === "telegram_api");

  const statusChip = (status?: string) => {
    if (status === "healthy") return <Badge variant="success">Healthy</Badge>;
    if (status === "degraded") return <Badge variant="warning">Degraded</Badge>;
    if (status === "not_configured")
      return <Badge variant="muted">Not Configured</Badge>;
    return <Badge variant="danger">Offline</Badge>;
  };

  return (
    <Card className="col-span-full lg:col-span-1">
      <CardHeader className="border-b border-slate-800/70 pb-4">
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="text-base">Agent Control Panel</CardTitle>
            <CardDescription>
              Persistent market worker & operating window
            </CardDescription>
          </div>
          {data.workerOnline ? (
            <CheckCircle2 className="h-5 w-5 text-emerald-400" />
          ) : (
            <ShieldAlert className="h-5 w-5 text-rose-400" />
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-5 text-xs">
        <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          <div>
            <div className="font-medium text-slate-200">Monitoring State</div>
            <div className="text-slate-400">
              {data.settings.monitoringEnabled
                ? "Accepting breakouts inside schedule"
                : "Paused — history preserved"}
            </div>
          </div>
          {userRole === "admin" && (
            <Button
              size="sm"
              variant={data.settings.monitoringEnabled ? "outline" : "default"}
              onClick={onToggleMonitoring}
              disabled={toggling}
            >
              {data.settings.monitoringEnabled ? (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  Pause
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  Resume
                </>
              )}
            </Button>
          )}
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Operating Session</span>
            <span className="font-medium text-slate-200">
              {data.schedule.sessionStatus} ({data.settings.startTime}–
              {data.settings.endTime} IST)
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Worker Heartbeat</span>
            <span className="font-mono tabular-nums text-slate-200">
              {fmtRelative(workerRow?.last_heartbeat)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Last Binance Trade</span>
            <span className="font-mono tabular-nums text-slate-200">
              {fmtRelative(data.telemetry?.lastTradeAt)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Last Processed Signal</span>
            <span className="font-mono tabular-nums text-slate-200">
              {fmtRelative(data.telemetry?.lastSignalAt)}
            </span>
          </div>
        </div>

        <div className="space-y-2 border-t border-slate-800/70 pt-3">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-slate-300">
              <Activity className="h-3.5 w-3.5 text-slate-400" />
              Market Worker
            </span>
            {statusChip(workerRow?.effective_status)}
          </div>
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-slate-300">
              <Wifi className="h-3.5 w-3.5 text-slate-400" />
              Binance WebSocket
            </span>
            {statusChip(binanceRow?.effective_status)}
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-300">WhatsApp Primary</span>
            {statusChip(waRow?.effective_status)}
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-300">Telegram Backup</span>
            {statusChip(tgRow?.effective_status)}
          </div>
        </div>

        <div className="pt-1">
          <Link
            href="/health"
            className="block text-center text-xs font-medium text-sky-400 hover:text-sky-300"
          >
            View Full Connection Diagnostics →
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
