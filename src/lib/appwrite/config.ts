import {
  DEFAULT_APPWRITE_DATABASE_ID,
  DEFAULT_APPWRITE_DATABASE_NAME,
} from "@candlepulse/core/client";

export interface AppwritePublicConfig {
  endpoint: string;
  projectId: string;
  databaseId: string;
  databaseName: string;
  collections: {
    users: string;
    settings: string;
    credentials: string;
    alerts: string;
    deliveries: string;
    webhookEvents: string;
    health: string;
    audit: string;
  };
  appUrl: string;
}

export function getAppwritePublicConfig(): AppwritePublicConfig {
  return {
    endpoint:
      process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT?.trim() ||
      "https://cloud.appwrite.io/v1",
    projectId: process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID?.trim() || "",
    databaseId:
      process.env.NEXT_PUBLIC_APPWRITE_DATABASE_ID?.trim() ||
      DEFAULT_APPWRITE_DATABASE_ID,
    databaseName: DEFAULT_APPWRITE_DATABASE_NAME,
    collections: {
      users:
        process.env.NEXT_PUBLIC_APPWRITE_USERS_COLLECTION_ID?.trim() || "users",
      settings:
        process.env.NEXT_PUBLIC_APPWRITE_SETTINGS_COLLECTION_ID?.trim() ||
        "agent_settings",
      credentials:
        process.env.NEXT_PUBLIC_APPWRITE_CREDENTIALS_COLLECTION_ID?.trim() ||
        "integration_credentials",
      alerts:
        process.env.NEXT_PUBLIC_APPWRITE_ALERTS_COLLECTION_ID?.trim() ||
        "alerts",
      deliveries:
        process.env.NEXT_PUBLIC_APPWRITE_DELIVERIES_COLLECTION_ID?.trim() ||
        "notification_deliveries",
      webhookEvents:
        process.env.NEXT_PUBLIC_APPWRITE_WEBHOOK_EVENTS_COLLECTION_ID?.trim() ||
        "webhook_events",
      health:
        process.env.NEXT_PUBLIC_APPWRITE_HEALTH_COLLECTION_ID?.trim() ||
        "system_health",
      audit:
        process.env.NEXT_PUBLIC_APPWRITE_AUDIT_COLLECTION_ID?.trim() ||
        "audit_logs",
    },
    appUrl:
      process.env.NEXT_PUBLIC_APP_URL?.trim()?.replace(/\/+$/, "") ||
      "https://candlepulse.vercel.app",
  };
}

export function isAppwriteConfigured(): boolean {
  const cfg = getAppwritePublicConfig();
  return Boolean(cfg.endpoint && cfg.projectId && cfg.databaseId);
}

export const SESSION_COOKIE_NAME = "cp_appwrite_session";
