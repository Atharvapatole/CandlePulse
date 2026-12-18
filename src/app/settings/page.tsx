import { redirect } from "next/navigation";
import { evaluateTradingSchedule } from "@candlepulse/core";
import { getAuthenticatedContext } from "@/lib/appwrite/auth";
import { getAppwritePublicConfig } from "@/lib/appwrite/config";
import {
  getAgentSettingsForUser,
  listSystemHealthDocs,
} from "@/lib/appwrite/database";
import {
  buildMaskedTelegramSummary,
  buildMaskedWhatsAppSummary,
  getDecryptedTelegramConfig,
  getDecryptedWhatsAppConfig,
} from "@/lib/credentials";
import { SettingsClient } from "@/components/settings/SettingsClient";
import type {
  DashboardMarketPayload,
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

export default async function SettingsPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) redirect("/login");

  const nowMs = Date.now();
  const [{ settings }, healthDocs, wa, tg] = await Promise.all([
    getAgentSettingsForUser(ctx.userId),
    listSystemHealthDocs(),
    ctx.role === "admin"
      ? getDecryptedWhatsAppConfig(ctx.userId)
      : Promise.resolve({ connected: false, credentials: null, row: null }),
    ctx.role === "admin"
      ? getDecryptedTelegramConfig(ctx.userId)
      : Promise.resolve({ connected: false, credentials: null, row: null }),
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

  const publicUrl = getAppwritePublicConfig().appUrl;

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
