import { NextResponse } from "next/server";
import { evaluateTradingSchedule } from "@candlepulse/core";
import { requireUser } from "@/lib/appwrite/auth";
import {
  getAgentSettingsForUser,
  listSystemHealthDocs,
} from "@/lib/appwrite/database";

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

export async function GET(): Promise<Response> {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const [settingsResult, healthDocs] = await Promise.all([
    getAgentSettingsForUser(auth.ctx.userId),
    listSystemHealthDocs(),
  ]);
  const { settings, dbWarning } = settingsResult;

  const nowMs = Date.now();
  const schedule = evaluateTradingSchedule(nowMs, settings);

  const normalizedHealth = healthDocs.map((doc) => {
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

  const warning = auth.ctx.dbWarning || dbWarning;

  return NextResponse.json({
    settings,
    schedule,
    workerOnline,
    telemetry: workerOnline ? (workerHealth?.metadata ?? null) : null,
    systemHealth: normalizedHealth,
    serverTimeMs: nowMs,
    ...(warning ? { databaseWarning: warning } : {}),
  });
}
