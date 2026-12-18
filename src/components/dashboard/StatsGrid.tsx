"use client";

import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  Bell,
  MessageCircle,
  Send,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import type { DashboardStatisticsPayload } from "./types";

export function StatsGrid({ stats }: { stats: DashboardStatisticsPayload }) {
  const items = [
    {
      label: "Today's BUY Signals",
      value: stats.todayBuySignals,
      icon: ArrowUpCircle,
      accent: "text-emerald-400",
      bg: "bg-emerald-500/10 border-emerald-500/25",
    },
    {
      label: "Today's SELL Signals",
      value: stats.todaySellSignals,
      icon: ArrowDownCircle,
      accent: "text-rose-400",
      bg: "bg-rose-500/10 border-rose-500/25",
    },
    {
      label: "Total Recorded Alerts",
      value: stats.totalAlerts,
      icon: Bell,
      accent: "text-sky-400",
      bg: "bg-sky-500/10 border-sky-500/25",
    },
    {
      label: "WhatsApp Delivered",
      value: stats.whatsappDelivered,
      icon: MessageCircle,
      accent: "text-emerald-300",
      bg: "bg-emerald-500/10 border-emerald-500/20",
    },
    {
      label: "Telegram Fallbacks",
      value: stats.telegramFallbackCount,
      icon: Send,
      accent: "text-amber-300",
      bg: "bg-amber-500/10 border-amber-500/20",
    },
    {
      label: "Failed / Uncertain",
      value: stats.failedDeliveriesCount,
      icon: AlertTriangle,
      accent: stats.failedDeliveriesCount > 0 ? "text-rose-300" : "text-slate-400",
      bg:
        stats.failedDeliveriesCount > 0
          ? "bg-rose-500/10 border-rose-500/25"
          : "bg-slate-800/40 border-slate-700/40",
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <Card key={item.label}>
            <CardContent className="flex items-center justify-between p-4">
              <div>
                <p className="text-[11px] font-medium text-slate-400">
                  {item.label}
                </p>
                <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-white">
                  {item.value}
                </p>
              </div>
              <div
                className={`flex h-9 w-9 items-center justify-center rounded-lg border ${item.bg}`}
              >
                <Icon className={`h-4 w-4 ${item.accent}`} />
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
