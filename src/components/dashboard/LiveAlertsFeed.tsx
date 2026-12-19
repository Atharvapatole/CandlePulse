"use client";

import { DateTime } from "luxon";
import { RefreshCw, TrendingDown, TrendingUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { AlertRow, DeliveryRow } from "./types";

interface LiveAlertsFeedProps {
  alerts: AlertRow[];
  userRole: "admin" | "viewer";
  onRetryDelivery: (deliveryId: string) => Promise<void>;
  retryingId: string | null;
}

function fmtUsd(val: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(val));
}

function fmtIst(iso: string): string {
  return `${DateTime.fromISO(iso).setZone("Asia/Kolkata").toFormat(
    "dd LLL, hh:mm:ss a"
  )} IST`;
}

function DeliveryStatusBadge({ delivery }: { delivery?: DeliveryRow }) {
  if (!delivery) {
    return <Badge variant="muted">not queued</Badge>;
  }

  const map: Record<
    DeliveryRow["status"],
    { variant: "success" | "danger" | "warning" | "info" | "muted"; label: string }
  > = {
    delivered: { variant: "success", label: "delivered" },
    read: { variant: "success", label: "read" },
    sent: { variant: "success", label: "sent" },
    api_accepted: { variant: "info", label: "api accepted" },
    pending: { variant: "warning", label: "pending" },
    unknown: { variant: "warning", label: "unknown (timeout)" },
    failed: { variant: "danger", label: "failed" },
  };

  const cfg = map[delivery.status] ?? { variant: "muted", label: delivery.status };
  return (
    <Badge variant={cfg.variant} title={delivery.last_error || undefined}>
      {cfg.label}
      {delivery.is_fallback ? " (fallback)" : ""}
    </Badge>
  );
}

export function LiveAlertsFeed({
  alerts,
  userRole,
  onRetryDelivery,
  retryingId,
}: LiveAlertsFeedProps) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between border-b border-slate-800/70 pb-4">
        <div>
          <CardTitle className="text-base">Live Breakout Alert Feed</CardTitle>
          <CardDescription>
            Updated in real time via Convex reactive subscriptions. Duplicate
            signals are blocked by atomic candle event keys.
          </CardDescription>
        </div>
        <Badge variant="info">{alerts.length} recent</Badge>
      </CardHeader>

      <CardContent className="p-0">
        {alerts.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-slate-400">
            No breakout alerts recorded yet. Signals triggered during Mon–Fri
            08:00–19:00 IST will appear here automatically.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800/80 bg-slate-950/40 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="px-4 py-3 font-medium">Signal</th>
                  <th className="px-4 py-3 font-medium">Pair</th>
                  <th className="px-4 py-3 font-medium">Breakout Price</th>
                  <th className="px-4 py-3 font-medium">Ref Level (PH / PL)</th>
                  <th className="px-4 py-3 font-medium">Event Time (IST)</th>
                  <th className="px-4 py-3 font-medium">Candle ID</th>
                  <th className="px-4 py-3 font-medium">WhatsApp</th>
                  <th className="px-4 py-3 font-medium">Telegram</th>
                  {userRole === "admin" && (
                    <th className="px-4 py-3 font-medium text-right">Action</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {alerts.map((alert) => {
                  const isBuy = alert.signal === "BUY";
                  const wa = alert.deliveries?.find((d) => d.channel === "whatsapp");
                  const tg = alert.deliveries?.find((d) => d.channel === "telegram");
                  const retryTarget =
                    wa && (wa.status === "failed" || wa.status === "unknown")
                      ? wa
                      : tg && (tg.status === "failed" || tg.status === "unknown")
                        ? tg
                        : null;

                  return (
                    <tr
                      key={alert.id}
                      className="transition-colors hover:bg-slate-900/50"
                    >
                      <td className="px-4 py-3">
                        <Badge variant={isBuy ? "success" : "danger"}>
                          {isBuy ? (
                            <TrendingUp className="h-3 w-3" />
                          ) : (
                            <TrendingDown className="h-3 w-3" />
                          )}
                          {alert.signal}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-200">
                        {alert.symbol}
                      </td>
                      <td className="px-4 py-3 font-mono font-semibold tabular-nums text-white">
                        {fmtUsd(alert.price)}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-300">
                        {isBuy
                          ? `PH ${fmtUsd(alert.previous_high)}`
                          : `PL ${fmtUsd(alert.previous_low)}`}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-300">
                        {fmtIst(alert.event_time)}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-400">
                        {DateTime.fromISO(alert.candle_open_time)
                          .toUTC()
                          .toFormat("yyyy-MM-dd HH:00 'UTC'")}
                      </td>
                      <td className="px-4 py-3">
                        <DeliveryStatusBadge delivery={wa} />
                      </td>
                      <td className="px-4 py-3">
                        <DeliveryStatusBadge delivery={tg} />
                      </td>
                      {userRole === "admin" && (
                        <td className="px-4 py-3 text-right">
                          {retryTarget ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={retryingId === retryTarget.id}
                              onClick={() => onRetryDelivery(retryTarget.id)}
                            >
                              <RefreshCw className="h-3 w-3" />
                              Retry
                            </Button>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
