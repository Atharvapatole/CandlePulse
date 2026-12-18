"use client";

import { DateTime } from "luxon";
import { ArrowDownRight, ArrowUpRight, Radio, WifiOff } from "lucide-react";
import type { MarketTelemetrySnapshot } from "@candlepulse/core";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface MarketMonitorCardProps {
  symbol: string;
  exchange: string;
  workerOnline: boolean;
  telemetry: MarketTelemetrySnapshot | null;
}

function fmtUsd(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(val);
}

function fmtIst(ts: number | null | undefined): string {
  if (!ts) return "—";
  return `${DateTime.fromMillis(ts, { zone: "Asia/Kolkata" }).toFormat(
    "dd LLL, hh:mm:ss a"
  )} IST`;
}

export function MarketMonitorCard({
  symbol,
  exchange,
  workerOnline,
  telemetry,
}: MarketMonitorCardProps) {
  const livePrice = workerOnline ? telemetry?.livePrice ?? null : null;
  const ph = workerOnline ? telemetry?.previousHigh ?? null : null;
  const pl = workerOnline ? telemetry?.previousLow ?? null : null;

  const dataState = !workerOnline
    ? "OFFLINE"
    : telemetry?.marketDataState ?? "INITIALIZING";

  // Calculate visual position within [PL .. PH] range
  let progressPct = 50;
  let proximityLabel = "Waiting for live market telemetry";
  let proximityTone: "neutral" | "buy" | "sell" = "neutral";

  if (livePrice !== null && ph !== null && pl !== null && ph > pl) {
    const rawPct = ((livePrice - pl) / (ph - pl)) * 100;
    progressPct = Math.max(0, Math.min(100, rawPct));

    if (livePrice > ph) {
      proximityLabel = `Trading ${fmtUsd(livePrice - ph)} ABOVE Previous 1H High`;
      proximityTone = "buy";
    } else if (livePrice < pl) {
      proximityLabel = `Trading ${fmtUsd(pl - livePrice)} BELOW Previous 1H Low`;
      proximityTone = "sell";
    } else if (rawPct >= 80) {
      proximityLabel = `Approaching BUY level (${(
        ((ph - livePrice) / ph) *
        100
      ).toFixed(2)}% below High)`;
      proximityTone = "buy";
    } else if (rawPct <= 20) {
      proximityLabel = `Approaching SELL level (${(
        ((livePrice - pl) / pl) *
        100
      ).toFixed(2)}% above Low)`;
      proximityTone = "sell";
    } else {
      proximityLabel = "Trading inside previous 1H candle range";
    }
  }

  return (
    <Card className="col-span-full lg:col-span-2">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-slate-800/70 pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-sky-500/30 bg-sky-500/10 font-mono text-xs font-bold text-sky-300">
            BTC
          </div>
          <div>
            <div className="flex items-center gap-2">
              <CardTitle className="text-base">{symbol}</CardTitle>
              <Badge variant="muted">
                {exchange === "BINANCE_SPOT" ? "Binance Spot" : exchange}
              </Badge>
              <Badge variant="muted">1H</Badge>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              Real-time Spot Trade Trigger vs Previous Completed 1H Candle
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {dataState === "LIVE" ? (
            <Badge variant="success">
              <Radio className="h-3 w-3 animate-pulse" />
              LIVE DATA
            </Badge>
          ) : dataState === "STALE" ? (
            <Badge variant="warning">STALE DATA</Badge>
          ) : (
            <Badge variant="danger">
              <WifiOff className="h-3 w-3" />
              {dataState}
            </Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-5 pt-5">
        {!workerOnline && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            <strong>Persistent Market Worker is OFFLINE.</strong> Live price
            and breakout detection are suspended until the cloud worker connects
            and sends fresh heartbeats.
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
              Live Price
            </div>
            <div className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-white">
              {fmtUsd(livePrice)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              Last trade: {fmtIst(workerOnline ? telemetry?.lastTradeAt : null)}
            </div>
          </div>

          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-4">
            <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-emerald-400">
              <span>Previous 1H High (PH)</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </div>
            <div className="mt-1.5 font-mono text-xl font-bold tabular-nums text-emerald-300">
              {fmtUsd(ph)}
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              BUY trigger when P &gt; PH
            </div>
          </div>

          <div className="rounded-xl border border-rose-500/25 bg-rose-500/5 p-4">
            <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-rose-400">
              <span>Previous 1H Low (PL)</span>
              <ArrowDownRight className="h-3.5 w-3.5" />
            </div>
            <div className="mt-1.5 font-mono text-xl font-bold tabular-nums text-rose-300">
              {fmtUsd(pl)}
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              SELL trigger when P &lt; PL
            </div>
          </div>
        </div>

        {/* Visual Breakout Proximity Gauge */}
        <div className="rounded-xl border border-slate-800/80 bg-slate-950/50 p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-slate-300">
              Breakout Proximity Gauge
            </span>
            <span
              className={
                proximityTone === "buy"
                  ? "font-medium text-emerald-400"
                  : proximityTone === "sell"
                    ? "font-medium text-rose-400"
                    : "text-slate-400"
              }
            >
              {proximityLabel}
            </span>
          </div>

          <div className="relative h-3 w-full overflow-hidden rounded-full bg-slate-800/90">
            <div
              className="absolute inset-y-0 left-0 bg-gradient-to-r from-rose-500/70 via-sky-500/60 to-emerald-500/70 transition-all duration-500"
              style={{ width: `${progressPct}%` }}
            />
            <div
              className="absolute top-0 h-full w-1 bg-white shadow shadow-white/60 transition-all duration-500"
              style={{ left: `calc(${progressPct}% - 2px)` }}
            />
          </div>

          <div className="mt-2 flex justify-between font-mono text-[11px] tabular-nums text-slate-400">
            <span>PL: {fmtUsd(pl)}</span>
            <span>PH: {fmtUsd(ph)}</span>
          </div>
        </div>

        {/* Current Forming 1H Candle Details */}
        <div className="grid grid-cols-1 gap-3 border-t border-slate-800/70 pt-4 text-xs sm:grid-cols-3">
          <div>
            <span className="text-slate-400">Current 1H Candle Open</span>
            <div className="mt-0.5 font-mono tabular-nums text-slate-200">
              {fmtIst(workerOnline ? telemetry?.currentCandleOpenTime : null)}
            </div>
          </div>
          <div>
            <span className="text-slate-400">Current Candle High</span>
            <div className="mt-0.5 font-mono tabular-nums text-slate-200">
              {fmtUsd(workerOnline ? telemetry?.currentCandleHigh : null)}
            </div>
          </div>
          <div>
            <span className="text-slate-400">Current Candle Low</span>
            <div className="mt-0.5 font-mono tabular-nums text-slate-200">
              {fmtUsd(workerOnline ? telemetry?.currentCandleLow : null)}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
