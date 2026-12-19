import { NextResponse } from "next/server";
import { evaluateTradingSchedule } from "@candlepulse/core";
import { api } from "@convex/_generated/api";
import { requireUser } from "@/lib/convex/auth";
import { fetchQuery } from "@/lib/convex/server";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const [settings, systemHealth] = await Promise.all([
    fetchQuery(api.settings.getAgentSettings, {}, { token: auth.ctx.token }),
    fetchQuery(api.health.getSystemHealth, {}, { token: auth.ctx.token }),
  ]);

  const nowMs = Date.now();
  const schedule = evaluateTradingSchedule(nowMs, settings);

  const workerHealth = systemHealth.find(
    (h) => h.component === "market_worker"
  );
  const workerOnline = workerHealth?.effective_status === "healthy";

  return NextResponse.json({
    settings,
    schedule,
    workerOnline,
    telemetry: workerOnline ? (workerHealth?.metadata ?? null) : null,
    systemHealth,
    serverTimeMs: nowMs,
  });
}
