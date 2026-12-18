import { NextResponse } from "next/server";
import { Timestamp } from "firebase-admin/firestore";
import { DateTime } from "luxon";
import { getFirebaseAdminFirestore } from "@/lib/firebase/admin";
import { FIRESTORE_COLLECTIONS, requireUser } from "@/lib/firebase/auth";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const db = getFirebaseAdminFirestore();
  const istStartDate = DateTime.now()
    .setZone("Asia/Kolkata")
    .startOf("day")
    .toUTC()
    .toJSDate();
  const istStartTs = Timestamp.fromDate(istStartDate);

  const alertsCol = db.collection(FIRESTORE_COLLECTIONS.alerts);
  const delCol = db.collection(FIRESTORE_COLLECTIONS.deliveries);

  const [
    todayBuySnap,
    todaySellSnap,
    totalAlertsSnap,
    waDeliveredSnap,
    tgFallbackSnap,
    failedSnap,
  ] = await Promise.all([
    alertsCol
      .where("userId", "==", auth.ctx.userId)
      .where("signal", "==", "BUY")
      .where("eventTime", ">=", istStartTs)
      .count()
      .get(),
    alertsCol
      .where("userId", "==", auth.ctx.userId)
      .where("signal", "==", "SELL")
      .where("eventTime", ">=", istStartTs)
      .count()
      .get(),
    alertsCol.where("userId", "==", auth.ctx.userId).count().get(),
    delCol
      .where("userId", "==", auth.ctx.userId)
      .where("channel", "==", "whatsapp")
      .where("status", "in", ["api_accepted", "sent", "delivered", "read"])
      .count()
      .get(),
    delCol
      .where("userId", "==", auth.ctx.userId)
      .where("channel", "==", "telegram")
      .where("isFallback", "==", true)
      .count()
      .get(),
    delCol
      .where("userId", "==", auth.ctx.userId)
      .where("status", "in", ["failed", "unknown"])
      .count()
      .get(),
  ]);

  return NextResponse.json({
    todayBuySignals: todayBuySnap.data().count,
    todaySellSignals: todaySellSnap.data().count,
    totalAlerts: totalAlertsSnap.data().count,
    whatsappDelivered: waDeliveredSnap.data().count,
    telegramFallbackCount: tgFallbackSnap.data().count,
    failedDeliveriesCount: failedSnap.data().count,
  });
}
