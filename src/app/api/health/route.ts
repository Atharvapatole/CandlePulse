import { NextResponse } from "next/server";
import { listSystemHealthDocs } from "@/lib/firebase/firestore";

export const dynamic = "force-dynamic";

const WORKER_HEARTBEAT_STALE_MS = 45_000;

export async function GET(): Promise<Response> {
  const nowMs = Date.now();
  let dbStatus: "healthy" | "offline" = "offline";
  let workerStatus: "healthy" | "offline" = "offline";
  let binanceStatus: "healthy" | "degraded" | "offline" = "offline";
  let workerLastHeartbeat: string | null = null;
  let dbError: string | null = null;

  try {
    const docs = await listSystemHealthDocs();
    dbStatus = "healthy";

    const workerRow = docs.find((r) => r.component === "market_worker");
    if (workerRow?.lastHeartbeat) {
      workerLastHeartbeat = workerRow.lastHeartbeat;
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
  } catch (err) {
    dbError =
      err instanceof Error ? err.message : "Failed to connect to Cloud Firestore";
  }

  return NextResponse.json({
    status: dbStatus === "healthy" ? "ok" : "degraded",
    dashboardBackend: "healthy",
    firestoreDb: dbStatus,
    ...(dbError ? { dbError } : {}),
    marketWorker: workerStatus,
    binanceWs: binanceStatus,
    workerLastHeartbeat,
    timestamp: new Date(nowMs).toISOString(),
  });
}
