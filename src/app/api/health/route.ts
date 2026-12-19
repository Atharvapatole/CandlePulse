import { NextResponse } from "next/server";
import { api } from "@convex/_generated/api";
import { fetchQuery } from "@/lib/convex/server";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const nowMs = Date.now();
  let dbStatus: "healthy" | "offline" = "offline";
  let workerStatus: "healthy" | "offline" = "offline";
  let binanceStatus: "healthy" | "degraded" | "offline" = "offline";
  let workerLastHeartbeat: string | null = null;
  let dbError: string | null = null;

  try {
    const health = await fetchQuery(api.health.getPublicHealth, {});
    dbStatus = health.convexDb;
    workerStatus = health.marketWorker;
    binanceStatus = health.binanceWs;
    workerLastHeartbeat = health.workerLastHeartbeat;
  } catch (err) {
    dbError =
      err instanceof Error ? err.message : "Failed to connect to Convex backend";
  }

  return NextResponse.json({
    status: dbStatus === "healthy" ? "ok" : "degraded",
    dashboardBackend: "healthy",
    convexDb: dbStatus,
    ...(dbError ? { dbError } : {}),
    marketWorker: workerStatus,
    binanceWs: binanceStatus,
    workerLastHeartbeat,
    timestamp: new Date(nowMs).toISOString(),
  });
}
