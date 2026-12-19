import { redirect } from "next/navigation";
import { evaluateTradingSchedule } from "@candlepulse/core";
import { api } from "@convex/_generated/api";
import { getAuthenticatedContext } from "@/lib/convex/auth";
import { fetchQuery, getAppPublicUrl } from "@/lib/convex/server";
import {
  buildMaskedTelegramSummary,
  buildMaskedWhatsAppSummary,
  getDecryptedTelegramConfig,
  getDecryptedWhatsAppConfig,
} from "@/lib/credentials";
import { SettingsClient } from "@/components/settings/SettingsClient";
import type { DashboardMarketPayload } from "@/components/dashboard/types";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) redirect("/login");

  const nowMs = Date.now();
  const [settings, systemHealth, wa, tg] = await Promise.all([
    fetchQuery(api.settings.getAgentSettings, {}, { token: ctx.token }),
    fetchQuery(api.health.getSystemHealth, {}, { token: ctx.token }),
    ctx.role === "admin"
      ? getDecryptedWhatsAppConfig(ctx.userId)
      : Promise.resolve({ connected: false, credentials: null, row: null }),
    ctx.role === "admin"
      ? getDecryptedTelegramConfig(ctx.userId)
      : Promise.resolve({ connected: false, credentials: null, row: null }),
  ]);

  const schedule = evaluateTradingSchedule(nowMs, settings);
  const workerHealth = systemHealth.find(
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
    systemHealth,
    serverTimeMs: nowMs,
  };

  const publicUrl = getAppPublicUrl();

  return (
    <SettingsClient
      userEmail={ctx.email}
      userRole={ctx.role}
      initialMarket={initialMarket}
      initialWhatsApp={buildMaskedWhatsAppSummary(
        wa.credentials,
        wa.connected,
        wa.row
      )}
      initialTelegram={buildMaskedTelegramSummary(
        tg.credentials,
        tg.connected,
        tg.row
      )}
      binanceWsUrl={
        process.env.BINANCE_WS_URL ||
        "wss://stream.binance.com:9443/ws/btcusdt@trade"
      }
      webhookCallbackUrl={`${publicUrl}/api/webhooks/meta-whatsapp`}
    />
  );
}
