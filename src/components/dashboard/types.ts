import type {
  AgentSettingsConfig,
  DeliveryStatus,
  MarketTelemetrySnapshot,
  NotificationChannel,
  SignalDirection,
} from "@candlepulse/core";

export interface DeliveryRow {
  id: string;
  alert_id: string;
  channel: NotificationChannel;
  provider_message_id: string | null;
  status: DeliveryStatus;
  attempt_count: number;
  max_attempts: number;
  is_fallback: boolean;
  fallback_reason: string | null;
  error_code: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface AlertRow {
  id: string;
  event_key: string;
  symbol: string;
  exchange: string;
  timeframe: string;
  signal: SignalDirection;
  price: number;
  previous_high: number;
  previous_low: number;
  candle_open_time: string;
  event_time: string;
  created_at: string;
  deliveries: DeliveryRow[];
}

export interface SystemHealthRow {
  id: string;
  component: string;
  status: "healthy" | "degraded" | "offline" | "not_configured";
  effective_status?: "healthy" | "degraded" | "offline" | "not_configured";
  is_stale?: boolean;
  last_heartbeat: string | null;
  last_success_at: string | null;
  last_error: string | null;
  metadata: Record<string, unknown>;
  updated_at: string;
}

export interface DashboardMarketPayload {
  settings: AgentSettingsConfig;
  schedule: {
    isOpen: boolean;
    reason: string;
    sessionStatus: "SESSION OPEN" | "SESSION CLOSED";
    localTimeFormatted: string;
    localDateFormatted: string;
    timezone: string;
  };
  workerOnline: boolean;
  telemetry: MarketTelemetrySnapshot | null;
  systemHealth: SystemHealthRow[];
  serverTimeMs: number;
}

export interface DashboardStatisticsPayload {
  todayBuySignals: number;
  todaySellSignals: number;
  totalAlerts: number;
  whatsappDelivered: number;
  telegramFallbackCount: number;
  failedDeliveriesCount: number;
}
