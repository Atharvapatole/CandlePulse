import { query } from "./_generated/server";
import { requireAuthUser } from "./lib/security";

const WORKER_HEARTBEAT_STALE_MS = 45_000;

export const getSystemHealth = query({
  args: {},
  handler: async (ctx) => {
    await requireAuthUser(ctx);
    const rows = await ctx.db.query("systemHealth").collect();
    const nowMs = Date.now();

    return rows.map((row) => {
      let effectiveStatus = row.status;
      let isStale = false;

      if (row.component === "market_worker" || row.component === "binance_ws") {
        const hb = row.lastHeartbeat ?? 0;
        isStale = !hb || nowMs - hb > WORKER_HEARTBEAT_STALE_MS;
        if (isStale) {
          effectiveStatus = "offline";
        }
      }

      return {
        id: String(row._id),
        component: row.component,
        status: row.status,
        effective_status: effectiveStatus,
        is_stale: isStale,
        last_heartbeat: row.lastHeartbeat
          ? new Date(row.lastHeartbeat).toISOString()
          : null,
        last_success_at: row.lastSuccessAt
          ? new Date(row.lastSuccessAt).toISOString()
          : null,
        last_error: row.lastError ?? null,
        metadata: (row.metadata as Record<string, unknown>) ?? {},
        updated_at: new Date(row.updatedAt).toISOString(),
      };
    });
  },
});

export const getPublicHealth = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("systemHealth").collect();
    const nowMs = Date.now();
    const workerRow = rows.find((r) => r.component === "market_worker");
    const binanceRow = rows.find((r) => r.component === "binance_ws");

    let workerStatus: "healthy" | "offline" = "offline";
    if (
      workerRow?.lastHeartbeat &&
      nowMs - workerRow.lastHeartbeat <= WORKER_HEARTBEAT_STALE_MS &&
      workerRow.status === "healthy"
    ) {
      workerStatus = "healthy";
    }

    let binanceStatus: "healthy" | "degraded" | "offline" = "offline";
    if (binanceRow && workerStatus === "healthy") {
      binanceStatus =
        binanceRow.status === "healthy"
          ? "healthy"
          : binanceRow.status === "degraded"
            ? "degraded"
            : "offline";
    }

    return {
      convexDb: "healthy" as const,
      marketWorker: workerStatus,
      binanceWs: binanceStatus,
      workerLastHeartbeat: workerRow?.lastHeartbeat
        ? new Date(workerRow.lastHeartbeat).toISOString()
        : null,
    };
  },
});
