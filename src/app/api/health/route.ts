import { NextResponse } from "next/server";
import { getAppwritePublicConfig } from "@/lib/appwrite/config";
import { getAppwriteAdminServices } from "@/lib/appwrite/server";

export const dynamic = "force-dynamic";

const WORKER_HEARTBEAT_STALE_MS = 45_000;

export async function GET(): Promise<Response> {
  const nowMs = Date.now();
  let dbStatus: "healthy" | "offline" | "not_initialized" = "offline";
  let workerStatus: "healthy" | "offline" = "offline";
  let binanceStatus: "healthy" | "degraded" | "offline" = "offline";
  let workerLastHeartbeat: string | null = null;
  let dbError: string | null = null;

  try {
    const cfg = getAppwritePublicConfig();
    const { databases } = getAppwriteAdminServices();
    const db = await databases.get(cfg.databaseId);
    if (db.$id) {
      dbStatus = "healthy";
      const res = await databases.listDocuments(
        cfg.databaseId,
        cfg.collections.health
      );
      const docs = res.documents;
      const workerRow = docs.find((r) => r.component === "market_worker");
      if (workerRow?.lastHeartbeat) {
        workerLastHeartbeat = String(workerRow.lastHeartbeat);
        const age = nowMs - new Date(workerLastHeartbeat).getTime();
        if (age <= WORKER_HEARTBEAT_STALE_MS && workerRow.status === "healthy") {
          workerStatus = "healthy";
        }
      }

      const binanceRow = docs.find((r) => r.component === "binance_ws");
      if (binanceRow && workerStatus === "healthy") {
        binanceStatus =
          binanceRow.status === "healthy"
            ? "healthy"
            : binanceRow.status === "degraded"
              ? "degraded"
              : "offline";
      }
    }
  } catch (err) {
    const e = err as { code?: number; type?: string; message?: string };
    if (e?.code === 404) {
      dbStatus = "not_initialized";
    }
    dbError = e?.message || "Failed to connect to Appwrite database";
  }

  return NextResponse.json({
    status: dbStatus === "healthy" ? "ok" : "degraded",
    dashboardBackend: "healthy",
    appwriteDb: dbStatus,
    ...(dbError ? { dbError } : {}),
    marketWorker: workerStatus,
    binanceWs: binanceStatus,
    workerLastHeartbeat,
    timestamp: new Date(nowMs).toISOString(),
  });
}
