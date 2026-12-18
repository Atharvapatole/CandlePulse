import { z } from "zod";

export type SignalDirection = "BUY" | "SELL";

export type DeliveryStatus =
  | "pending"
  | "api_accepted"
  | "sent"
  | "delivered"
  | "read"
  | "failed"
  | "unknown";

export type NotificationChannel = "whatsapp" | "telegram";

export type SystemComponent =
  | "binance_ws"
  | "market_worker"
  | "appwrite_db"
  | "whatsapp_api"
  | "telegram_api"
  | "dashboard_backend";

export type ComponentHealthStatus =
  | "healthy"
  | "degraded"
  | "offline"
  | "not_configured";

export interface Candle {
  openTime: number; // UTC ms
  closeTime: number; // UTC ms
  open: number;
  high: number;
  low: number;
  close: number;
  isClosed: boolean;
}

export interface BinanceTradeEvent {
  symbol: string;
  tradeId: number;
  price: number;
  quantity: number;
  tradeTime: number; // Exchange trade timestamp (ms)
  eventTime: number; // Exchange event timestamp (ms)
}

export interface BreakoutSignal {
  eventKey: string;
  symbol: string;
  exchange: string;
  timeframe: string;
  signal: SignalDirection;
  price: number;
  previousHigh: number;
  previousLow: number;
  candleOpenTime: number; // Current 1H candle open time (ms)
  referenceCandleOpenTime: number; // Previous completed 1H candle open time (ms)
  eventTime: number; // Exchange trade timestamp (ms)
}

export interface TradingScheduleConfig {
  timezone: string;
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  tradingDays: number[]; // ISO weekdays: 1=Mon .. 7=Sun
}

export interface AgentSettingsConfig extends TradingScheduleConfig {
  id?: string;
  symbol: string;
  exchange: string;
  marketType: string;
  timeframe: string;
  monitoringEnabled: boolean;
  whatsappEnabled: boolean;
  telegramEnabled: boolean;
  alwaysSendTelegram: boolean;
}

export const templateParamSourceEnum = z.enum([
  "symbol",
  "signal",
  "signal_label",
  "price",
  "previous_high",
  "previous_low",
  "exchange",
  "timeframe",
  "event_time",
  "candle_open_time",
  "dashboard_url",
  "static_text",
]);

export type TemplateParamSource = z.infer<typeof templateParamSourceEnum>;

export const templateParamMappingSchema = z.object({
  position: z.number().int().min(1).max(20),
  source: templateParamSourceEnum,
  staticValue: z.string().max(200).optional(),
  label: z.string().max(80).optional(),
});

export type TemplateParamMapping = z.infer<typeof templateParamMappingSchema>;

export const whatsappCredentialsSchema = z.object({
  phoneNumberId: z.string().trim().min(5, "Phone Number ID is required"),
  wabaId: z.string().trim().min(5, "WABA ID is required"),
  accessToken: z.string().trim().min(10, "Access Token is required"),
  webhookVerifyToken: z.string().trim().min(6, "Webhook Verify Token is required"),
  appSecret: z.string().trim().min(8, "Meta App Secret is required"),
  recipientNumber: z
    .string()
    .trim()
    .regex(/^\+?[1-9]\d{7,14}$/, "Recipient must be a valid E.164 phone number"),
  graphApiVersion: z
    .string()
    .trim()
    .regex(/^v\d+\.\d+$/, "Graph API Version must look like v22.0")
    .default("v22.0"),
  templateName: z.string().trim().min(1, "Approved Template Name is required"),
  templateLanguage: z.string().trim().min(2, "Template Language code is required").default("en_US"),
  templateCategory: z.string().trim().optional(),
  templateParams: z.array(templateParamMappingSchema).default([]),
});

export type WhatsAppCredentials = z.infer<typeof whatsappCredentialsSchema>;

export const telegramCredentialsSchema = z.object({
  botToken: z
    .string()
    .trim()
    .regex(/^\d{6,}:[A-Za-z0-9_-]{20,}$/, "Invalid Telegram Bot Token format"),
  chatId: z.string().trim().min(1, "Telegram Chat ID is required"),
});

export type TelegramCredentials = z.infer<typeof telegramCredentialsSchema>;

export const tradingScheduleSchema = z.object({
  timezone: z.string().trim().min(1).default("Asia/Kolkata"),
  startTime: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
  endTime: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
  tradingDays: z.array(z.number().int().min(1).max(7)).min(1),
});

export const agentSettingsUpdateSchema = z.object({
  symbol: z.string().trim().toUpperCase().min(3).max(20).optional(),
  exchange: z.string().trim().toUpperCase().min(2).max(30).optional(),
  timeframe: z.enum(["1h"]).optional(),
  timezone: z.string().trim().min(1).optional(),
  startTime: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).optional(),
  endTime: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).optional(),
  tradingDays: z.array(z.number().int().min(1).max(7)).min(1).optional(),
  monitoringEnabled: z.boolean().optional(),
  whatsappEnabled: z.boolean().optional(),
  telegramEnabled: z.boolean().optional(),
  alwaysSendTelegram: z.boolean().optional(),
});

export interface MarketTelemetrySnapshot {
  symbol: string;
  exchange: string;
  livePrice: number | null;
  previousHigh: number | null;
  previousLow: number | null;
  previousCandleOpenTime: number | null;
  currentCandleOpenTime: number | null;
  currentCandleHigh: number | null;
  currentCandleLow: number | null;
  lastTradeAt: number | null;
  lastSignalAt: number | null;
  reconnectCount: number;
  marketDataState: "LIVE" | "STALE" | "DISCONNECTED" | "INITIALIZING";
  sessionState: "SESSION OPEN" | "SESSION CLOSED";
  monitoringEnabled: boolean;
}

export const DEFAULT_APPWRITE_DATABASE_ID = "6b2522970033e7d4a268";
export const DEFAULT_APPWRITE_DATABASE_NAME = "candlepulse_db";

export const DEFAULT_AGENT_SETTINGS: AgentSettingsConfig = {
  symbol: "BTCUSDT",
  exchange: "BINANCE_SPOT",
  marketType: "SPOT",
  timeframe: "1h",
  timezone: "Asia/Kolkata",
  startTime: "08:00",
  endTime: "19:00",
  tradingDays: [1, 2, 3, 4, 5],
  monitoringEnabled: true,
  whatsappEnabled: true,
  telegramEnabled: true,
  alwaysSendTelegram: false,
};

export const DEFAULT_WHATSAPP_TEMPLATE_PARAMS: TemplateParamMapping[] = [
  { position: 1, source: "signal_label", label: "Signal Header" },
  { position: 2, source: "symbol", label: "Asset Symbol" },
  { position: 3, source: "timeframe", label: "Timeframe" },
  { position: 4, source: "previous_high", label: "Previous Candle High" },
  { position: 5, source: "previous_low", label: "Previous Candle Low" },
  { position: 6, source: "price", label: "Breakout Price" },
  { position: 7, source: "event_time", label: "Event Time (IST)" },
  { position: 8, source: "dashboard_url", label: "Dashboard URL" },
];
