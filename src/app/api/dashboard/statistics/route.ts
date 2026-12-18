import { NextResponse } from "next/server";
import { DateTime } from "luxon";
import { Query } from "node-appwrite";
import { requireUser } from "@/lib/appwrite/auth";
import { getAppwritePublicConfig } from "@/lib/appwrite/config";
import { getAppwriteAdminServices } from "@/lib/appwrite/server";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();

  const istStartOfDay =
    DateTime.now().setZone("Asia/Kolkata").startOf("day").toUTC().toISO() ??
    new Date().toISOString();

  const [
    todayBuyRes,
    todaySellRes,
    totalAlertsRes,
    waDeliveredRes,
    tgFallbackRes,
    failedRes,
  ] = await Promise.all([
    databases.listDocuments(cfg.databaseId, cfg.collections.alerts, [
      Query.equal("userId", auth.ctx.userId),
      Query.equal("signal", "BUY"),
      Query.greaterThanEqual("eventTime", istStartOfDay),
      Query.limit(1),
    ]),
    databases.listDocuments(cfg.databaseId, cfg.collections.alerts, [
      Query.equal("userId", auth.ctx.userId),
      Query.equal("signal", "SELL"),
      Query.greaterThanEqual("eventTime", istStartOfDay),
      Query.limit(1),
    ]),
    databases.listDocuments(cfg.databaseId, cfg.collections.alerts, [
      Query.equal("userId", auth.ctx.userId),
      Query.limit(1),
    ]),
    databases.listDocuments(cfg.databaseId, cfg.collections.deliveries, [
      Query.equal("userId", auth.ctx.userId),
      Query.equal("channel", "whatsapp"),
      Query.equal("status", ["api_accepted", "sent", "delivered", "read"]),
      Query.limit(1),
    ]),
    databases.listDocuments(cfg.databaseId, cfg.collections.deliveries, [
      Query.equal("userId", auth.ctx.userId),
      Query.equal("channel", "telegram"),
      Query.equal("isFallback", true),
      Query.limit(1),
    ]),
    databases.listDocuments(cfg.databaseId, cfg.collections.deliveries, [
      Query.equal("userId", auth.ctx.userId),
      Query.equal("status", ["failed", "unknown"]),
      Query.limit(1),
    ]),
  ]);

  return NextResponse.json({
    todayBuySignals: todayBuyRes.total,
    todaySellSignals: todaySellRes.total,
    totalAlerts: totalAlertsRes.total,
    whatsappDelivered: waDeliveredRes.total,
    telegramFallbackCount: tgFallbackRes.total,
    failedDeliveriesCount: failedRes.total,
  });
}
