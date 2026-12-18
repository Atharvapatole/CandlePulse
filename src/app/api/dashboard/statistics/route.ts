import { NextResponse } from "next/server";
import { DateTime } from "luxon";
import { Query } from "node-appwrite";
import {
  isDatabaseOrCollectionMissingError,
  requireUser,
} from "@/lib/appwrite/auth";
import { getAppwritePublicConfig } from "@/lib/appwrite/config";
import { getAppwriteAdminServices } from "@/lib/appwrite/server";

export const dynamic = "force-dynamic";

async function safeCount(
  fn: () => Promise<{ total: number }>,
  warnings: string[]
): Promise<number> {
  try {
    const res = await fn();
    return res.total;
  } catch (err) {
    if (isDatabaseOrCollectionMissingError(err)) {
      if (err instanceof Error) warnings.push(err.message);
      return 0;
    }
    throw err;
  }
}

export async function GET(): Promise<Response> {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();

  const istStartOfDay =
    DateTime.now().setZone("Asia/Kolkata").startOf("day").toUTC().toISO() ??
    new Date().toISOString();

  const warnings: string[] = [];
  if (auth.ctx.dbWarning) warnings.push(auth.ctx.dbWarning);

  const [
    todayBuySignals,
    todaySellSignals,
    totalAlerts,
    whatsappDelivered,
    telegramFallbackCount,
    failedDeliveriesCount,
  ] = await Promise.all([
    safeCount(
      () =>
        databases.listDocuments(cfg.databaseId, cfg.collections.alerts, [
          Query.equal("userId", auth.ctx.userId),
          Query.equal("signal", "BUY"),
          Query.greaterThanEqual("eventTime", istStartOfDay),
          Query.limit(1),
        ]),
      warnings
    ),
    safeCount(
      () =>
        databases.listDocuments(cfg.databaseId, cfg.collections.alerts, [
          Query.equal("userId", auth.ctx.userId),
          Query.equal("signal", "SELL"),
          Query.greaterThanEqual("eventTime", istStartOfDay),
          Query.limit(1),
        ]),
      warnings
    ),
    safeCount(
      () =>
        databases.listDocuments(cfg.databaseId, cfg.collections.alerts, [
          Query.equal("userId", auth.ctx.userId),
          Query.limit(1),
        ]),
      warnings
    ),
    safeCount(
      () =>
        databases.listDocuments(cfg.databaseId, cfg.collections.deliveries, [
          Query.equal("userId", auth.ctx.userId),
          Query.equal("channel", "whatsapp"),
          Query.equal("status", ["api_accepted", "sent", "delivered", "read"]),
          Query.limit(1),
        ]),
      warnings
    ),
    safeCount(
      () =>
        databases.listDocuments(cfg.databaseId, cfg.collections.deliveries, [
          Query.equal("userId", auth.ctx.userId),
          Query.equal("channel", "telegram"),
          Query.equal("isFallback", true),
          Query.limit(1),
        ]),
      warnings
    ),
    safeCount(
      () =>
        databases.listDocuments(cfg.databaseId, cfg.collections.deliveries, [
          Query.equal("userId", auth.ctx.userId),
          Query.equal("status", ["failed", "unknown"]),
          Query.limit(1),
        ]),
      warnings
    ),
  ]);

  return NextResponse.json({
    todayBuySignals,
    todaySellSignals,
    totalAlerts,
    whatsappDelivered,
    telegramFallbackCount,
    failedDeliveriesCount,
    ...(warnings[0] ? { databaseWarning: warnings[0] } : {}),
  });
}
