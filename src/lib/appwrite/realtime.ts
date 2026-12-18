"use client";

import type { RealtimeSubscription } from "appwrite";
import { getAppwriteBrowserRealtime } from "./client";
import { getAppwritePublicConfig } from "./config";

export interface DashboardRealtimeHandlers {
  onAlertEvent?: () => void;
  onDeliveryEvent?: () => void;
  onHealthEvent?: () => void;
  onSettingsEvent?: () => void;
  onConnectionChange?: (connected: boolean) => void;
}

/**
 * Manages a single clean Appwrite Realtime subscription across dashboard collections.
 * Automatically unsubscribes on unmount / navigation to avoid duplicate listeners.
 */
export function subscribeToDashboardRealtime(
  handlers: DashboardRealtimeHandlers
): () => void {
  const cfg = getAppwritePublicConfig();
  if (!cfg.projectId || !cfg.databaseId) {
    return () => {};
  }

  const realtime = getAppwriteBrowserRealtime();

  const alertsChannel = `databases.${cfg.databaseId}.collections.${cfg.collections.alerts}.documents`;
  const deliveriesChannel = `databases.${cfg.databaseId}.collections.${cfg.collections.deliveries}.documents`;
  const healthChannel = `databases.${cfg.databaseId}.collections.${cfg.collections.health}.documents`;
  const settingsChannel = `databases.${cfg.databaseId}.collections.${cfg.collections.settings}.documents`;

  const channels = [
    alertsChannel,
    deliveriesChannel,
    healthChannel,
    settingsChannel,
  ];

  let disposed = false;
  let activeSub: RealtimeSubscription | null = null;

  realtime.onOpen(() => {
    if (!disposed) handlers.onConnectionChange?.(true);
  });

  realtime.onClose(() => {
    if (!disposed) handlers.onConnectionChange?.(false);
  });

  realtime.onError(() => {
    if (!disposed) handlers.onConnectionChange?.(false);
  });

  void realtime
    .subscribe(channels, (event) => {
      if (disposed) return;
      const eventChannels = event.channels ?? [];

      if (eventChannels.includes(alertsChannel)) {
        handlers.onAlertEvent?.();
      }
      if (eventChannels.includes(deliveriesChannel)) {
        handlers.onDeliveryEvent?.();
      }
      if (eventChannels.includes(healthChannel)) {
        handlers.onHealthEvent?.();
      }
      if (eventChannels.includes(settingsChannel)) {
        handlers.onSettingsEvent?.();
      }
    })
    .then((sub) => {
      if (disposed) {
        void sub.unsubscribe();
      } else {
        activeSub = sub;
      }
    })
    .catch(() => {
      handlers.onConnectionChange?.(false);
    });

  return () => {
    disposed = true;
    if (activeSub) {
      void activeSub.unsubscribe();
      activeSub = null;
    }
  };
}
