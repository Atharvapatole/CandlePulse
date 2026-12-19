import { redirect } from "next/navigation";
import { evaluateTradingSchedule } from "@candlepulse/core";
import { api } from "@convex/_generated/api";
import { getAuthenticatedContext } from "@/lib/convex/auth";
import { fetchQuery } from "@/lib/convex/server";
import { HealthClient } from "@/components/health/HealthClient";
import type { DashboardMarketPayload } from "@/components/dashboard/types";

export const dynamic = "force-dynamic";

export default async function HealthPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) redirect("/login");

  const nowMs = Date.now();
  const [settings, systemHealth] = await Promise.all([
    fetchQuery(api.settings.getAgentSettings, {}, { token: ctx.token }),
    fetchQuery(api.health.getSystemHealth, {}, { token: ctx.token }),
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

  return (
    <HealthClient
      userEmail={ctx.email}
      userRole={ctx.role}
      initialMarket={initialMarket}
    />
  );
}
