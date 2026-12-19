import { redirect } from "next/navigation";
import { evaluateTradingSchedule } from "@candlepulse/core";
import { api } from "@convex/_generated/api";
import { getAuthenticatedContext } from "@/lib/convex/auth";
import { fetchQuery } from "@/lib/convex/server";
import { TerminalClient } from "@/components/dashboard/TerminalClient";
import type { DashboardMarketPayload } from "@/components/dashboard/types";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    redirect("/login");
  }

  const nowMs = Date.now();
  const [settings, systemHealth, initialAlerts, initialStats] =
    await Promise.all([
      fetchQuery(api.settings.getAgentSettings, {}, { token: ctx.token }),
      fetchQuery(api.health.getSystemHealth, {}, { token: ctx.token }),
      fetchQuery(api.alerts.listAlerts, { limit: 50 }, { token: ctx.token }),
      fetchQuery(api.alerts.getStatistics, {}, { token: ctx.token }),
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
    <TerminalClient
      userEmail={ctx.email}
      userRole={ctx.role}
      initialMarket={initialMarket}
      initialAlerts={initialAlerts}
      initialStats={initialStats}
    />
  );
}
