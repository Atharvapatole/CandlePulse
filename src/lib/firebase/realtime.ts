"use client";

import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
  type Unsubscribe,
} from "firebase/firestore";
import {
  getFirebaseFirestoreClient,
  isFirebaseClientConfigured,
} from "./client";

export interface DashboardRealtimeHandlers {
  userId?: string;
  onAlertEvent?: () => void;
  onDeliveryEvent?: () => void;
  onHealthEvent?: () => void;
  onSettingsEvent?: () => void;
  onError?: (error: Error) => void;
}

/**
 * Manages scoped Firestore Realtime snapshot listeners for authorized user data.
 * Avoids duplicate subscriptions, skips initial snapshot storms cleanly, and
 * unsubscribes all listeners when components unmount.
 */
export function subscribeToDashboardRealtime(
  handlers: DashboardRealtimeHandlers
): () => void {
  if (!isFirebaseClientConfigured()) {
    return () => {};
  }

  const db = getFirebaseFirestoreClient();
  const unsubscribes: Unsubscribe[] = [];
  let disposed = false;

  const handleSnapshotError = (err: Error) => {
    if (!disposed) {
      handlers.onError?.(err);
    }
  };

  if (handlers.userId) {
    let alertsInitialized = false;
    const alertsQ = query(
      collection(db, "alerts"),
      where("userId", "==", handlers.userId),
      orderBy("eventTime", "desc"),
      limit(50)
    );
    unsubscribes.push(
      onSnapshot(
        alertsQ,
        () => {
          if (disposed) return;
          if (!alertsInitialized) {
            alertsInitialized = true;
            return;
          }
          handlers.onAlertEvent?.();
        },
        handleSnapshotError
      )
    );

    let deliveriesInitialized = false;
    const deliveriesQ = query(
      collection(db, "notification_deliveries"),
      where("userId", "==", handlers.userId),
      orderBy("createdAt", "desc"),
      limit(100)
    );
    unsubscribes.push(
      onSnapshot(
        deliveriesQ,
        () => {
          if (disposed) return;
          if (!deliveriesInitialized) {
            deliveriesInitialized = true;
            return;
          }
          handlers.onDeliveryEvent?.();
        },
        handleSnapshotError
      )
    );

    let settingsInitialized = false;
    const settingsDoc = doc(db, "agent_settings", handlers.userId);
    unsubscribes.push(
      onSnapshot(
        settingsDoc,
        () => {
          if (disposed) return;
          if (!settingsInitialized) {
            settingsInitialized = true;
            return;
          }
          handlers.onSettingsEvent?.();
        },
        handleSnapshotError
      )
    );
  }

  let healthInitialized = false;
  const healthQ = query(collection(db, "system_health"), limit(20));
  unsubscribes.push(
    onSnapshot(
      healthQ,
      () => {
        if (disposed) return;
        if (!healthInitialized) {
          healthInitialized = true;
          return;
        }
        handlers.onHealthEvent?.();
      },
      handleSnapshotError
    )
  );

  return () => {
    disposed = true;
    for (const unsub of unsubscribes.splice(0)) {
      try {
        unsub();
      } catch {
        // ignore teardown errors
      }
    }
  };
}
