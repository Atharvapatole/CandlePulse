import {
  computeRetryDelayMs,
  formatTelegramAlertMessage,
  redactForLogs,
  sendTelegramMessage,
  sendWhatsAppTemplateMessage,
  type BreakoutSignal,
  type TelegramCredentials,
} from "@candlepulse/core";
import type { PendingDeliveryRecord, WorkerDatabase } from "./database.js";

export class WorkerNotificationDispatcher {
  private isProcessing = false;

  constructor(
    private readonly db: WorkerDatabase,
    private readonly dashboardUrl: string,
    private readonly log: (level: "info" | "warn" | "error", msg: string, meta?: unknown) => void
  ) {}

  public async processDueDeliveries(): Promise<void> {
    if (this.isProcessing) return;
    this.isProcessing = true;

    try {
      const due = await this.db.fetchDueDeliveries(new Date().toISOString());
      for (const item of due) {
        await this.deliverSingle(item);
      }
    } catch (err) {
      this.log("error", "Notification queue processing failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      this.isProcessing = false;
    }
  }

  private toSignal(record: PendingDeliveryRecord): BreakoutSignal {
    return {
      eventKey: record.alert.event_key,
      symbol: record.alert.symbol,
      exchange: record.alert.exchange,
      timeframe: record.alert.timeframe,
      signal: record.alert.signal,
      price: Number(record.alert.price),
      previousHigh: Number(record.alert.previous_high),
      previousLow: Number(record.alert.previous_low),
      candleOpenTime: new Date(record.alert.candle_open_time).getTime(),
      referenceCandleOpenTime:
        new Date(record.alert.candle_open_time).getTime() - 3_600_000,
      eventTime: new Date(record.alert.event_time).getTime(),
    };
  }

  private async deliverSingle(item: PendingDeliveryRecord): Promise<void> {
    const signal = this.toSignal(item);
    const nextAttempt = item.attempt_count + 1;

    if (item.channel === "whatsapp") {
      await this.handleWhatsAppDelivery(item, signal, nextAttempt);
    } else {
      await this.handleTelegramDelivery(item, signal, nextAttempt);
    }
  }

  private async handleWhatsAppDelivery(
    item: PendingDeliveryRecord,
    signal: BreakoutSignal,
    attemptCount: number
  ): Promise<void> {
    const { credentials } = await this.db.getDecryptedWhatsAppCredentials();
    if (!credentials) {
      const reason = "WhatsApp credentials are not configured";
      await this.db.updateDeliveryStatus({
        id: item.id,
        status: "failed",
        attemptCount,
        errorCode: "NOT_CONFIGURED",
        lastError: reason,
      });
      await this.triggerTelegramFallbackIfEnabled(item.alert_id, reason);
      return;
    }

    const res = await sendWhatsAppTemplateMessage({
      credentials,
      signal,
      dashboardUrl: this.dashboardUrl,
    });

    if (res.ok) {
      await this.db.updateDeliveryStatus({
        id: item.id,
        status: "api_accepted",
        attemptCount,
        providerMessageId: res.providerMessageId ?? null,
        lastError: null,
      });
      await this.db.markProviderDeliverySuccess("whatsapp");
      await this.db.upsertSystemHealth({
        component: "whatsapp_api",
        status: "healthy",
        lastSuccessAt: new Date().toISOString(),
        lastError: null,
      });
      this.log("info", "WhatsApp alert accepted by Meta API", {
        alertId: item.alert_id,
        messageId: res.providerMessageId,
      });
      return;
    }

    // Timeout / unknown outcome: never blindly resend WhatsApp duplicates
    if (res.uncertainOutcome) {
      await this.db.updateDeliveryStatus({
        id: item.id,
        status: "unknown",
        attemptCount,
        errorCode: res.errorCode ?? "REQUEST_TIMEOUT",
        lastError: res.errorMessage ?? "WhatsApp request timed out; awaiting reconciliation",
      });
      await this.triggerTelegramFallbackIfEnabled(
        item.alert_id,
        `WhatsApp timeout (${res.errorMessage ?? "unknown outcome"})`
      );
      return;
    }

    const exhausted = res.permanentFailure || attemptCount >= item.max_attempts;
    if (exhausted) {
      await this.db.updateDeliveryStatus({
        id: item.id,
        status: "failed",
        attemptCount,
        errorCode: res.errorCode ?? "DELIVERY_FAILED",
        lastError: res.errorMessage ?? "WhatsApp delivery failed",
      });
      await this.db.upsertSystemHealth({
        component: "whatsapp_api",
        status: "degraded",
        lastError: res.errorMessage ?? "WhatsApp delivery failed",
      });
      await this.triggerTelegramFallbackIfEnabled(
        item.alert_id,
        res.errorMessage ?? "WhatsApp delivery failed"
      );
      return;
    }

    const retryAt = new Date(Date.now() + computeRetryDelayMs(attemptCount)).toISOString();
    await this.db.updateDeliveryStatus({
      id: item.id,
      status: "pending",
      attemptCount,
      nextRetryAt: retryAt,
      errorCode: res.errorCode ?? null,
      lastError: res.errorMessage ?? null,
    });
  }

  private async handleTelegramDelivery(
    item: PendingDeliveryRecord,
    signal: BreakoutSignal,
    attemptCount: number
  ): Promise<void> {
    const { credentials: dbCreds } = await this.db.getDecryptedTelegramCredentials();
    const envBotToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
    const envChatId = process.env.TELEGRAM_CHAT_ID?.trim();

    const credentials: TelegramCredentials | null =
      dbCreds ??
      (envBotToken && envChatId ? { botToken: envBotToken, chatId: envChatId } : null);

    if (!credentials) {
      await this.db.updateDeliveryStatus({
        id: item.id,
        status: "failed",
        attemptCount,
        errorCode: "NOT_CONFIGURED",
        lastError: "Telegram credentials are not configured",
      });
      return;
    }

    const text = formatTelegramAlertMessage(
      signal,
      this.dashboardUrl,
      item.is_fallback ? item.fallback_reason ?? "WhatsApp delivery failed" : undefined
    );

    const res = await sendTelegramMessage({ credentials, text });

    if (res.ok) {
      await this.db.updateDeliveryStatus({
        id: item.id,
        status: "sent",
        attemptCount,
        providerMessageId: res.providerMessageId ?? null,
        lastError: null,
      });
      await this.db.markProviderDeliverySuccess("telegram");
      await this.db.upsertSystemHealth({
        component: "telegram_api",
        status: "healthy",
        lastSuccessAt: new Date().toISOString(),
        lastError: null,
      });
      this.log("info", "Telegram notification sent", {
        alertId: item.alert_id,
        isFallback: item.is_fallback,
      });
      return;
    }

    const exhausted = res.permanentFailure || attemptCount >= item.max_attempts;
    if (exhausted) {
      await this.db.updateDeliveryStatus({
        id: item.id,
        status: "failed",
        attemptCount,
        errorCode: res.errorCode ?? "TELEGRAM_FAILED",
        lastError: res.errorMessage ?? "Telegram delivery failed",
      });
      await this.db.upsertSystemHealth({
        component: "telegram_api",
        status: "degraded",
        lastError: redactForLogs(res.errorMessage) as string,
      });
      return;
    }

    const retryAt = new Date(Date.now() + computeRetryDelayMs(attemptCount)).toISOString();
    await this.db.updateDeliveryStatus({
      id: item.id,
      status: "pending",
      attemptCount,
      nextRetryAt: retryAt,
      errorCode: res.errorCode ?? null,
      lastError: res.errorMessage ?? null,
    });
  }

  private async triggerTelegramFallbackIfEnabled(alertId: string, reason: string): Promise<void> {
    const settings = await this.db.loadAgentSettings();
    if (!settings.telegramEnabled) return;

    const queued = await this.db.queueTelegramFallback(alertId, reason);
    if (queued) {
      this.log("warn", "Queued Telegram fallback after WhatsApp failure", {
        alertId,
        reason,
      });
      // Immediately attempt fallback delivery
      const due = await this.db.fetchDueDeliveries(new Date().toISOString());
      for (const item of due.filter((d) => d.alert_id === alertId && d.channel === "telegram")) {
        await this.deliverSingle(item);
      }
    }
  }
}
