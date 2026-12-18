import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/firebase/auth";
import {
  buildMaskedTelegramSummary,
  buildMaskedWhatsAppSummary,
  getDecryptedTelegramConfig,
  getDecryptedWhatsAppConfig,
} from "@/lib/credentials";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const [wa, tg] = await Promise.all([
    getDecryptedWhatsAppConfig(auth.ctx.userId),
    getDecryptedTelegramConfig(auth.ctx.userId),
  ]);

  return NextResponse.json({
    whatsapp: buildMaskedWhatsAppSummary(wa.credentials, wa.connected, wa.row),
    telegram: buildMaskedTelegramSummary(tg.credentials, tg.connected, tg.row),
    binance: {
      wsUrl:
        process.env.BINANCE_WS_URL ||
        "wss://stream.binance.com:9443/ws/btcusdt@trade",
      requiresApiKey: false,
    },
  });
}
