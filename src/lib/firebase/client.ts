"use client";

import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import {
  browserLocalPersistence,
  getAuth,
  setPersistence,
  type Auth,
} from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";

export interface FirebasePublicConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  appUrl: string;
}

export function getFirebasePublicConfig(): FirebasePublicConfig {
  return {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() || "",
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() || "",
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() || "",
    storageBucket:
      process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET?.trim() || "",
    messagingSenderId:
      process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID?.trim() || "",
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID?.trim() || "",
    appUrl:
      process.env.NEXT_PUBLIC_APP_URL?.trim()?.replace(/\/+$/, "") ||
      "https://candlepulse.vercel.app",
  };
}

export function isFirebaseClientConfigured(): boolean {
  const cfg = getFirebasePublicConfig();
  return Boolean(cfg.apiKey && cfg.authDomain && cfg.projectId && cfg.appId);
}

/**
 * Singleton Firebase Client App initialization for browser components.
 * Never imports or accesses Firebase Admin SDK credentials.
 */
export function getFirebaseClientApp(): FirebaseApp {
  const cfg = getFirebasePublicConfig();
  if (!cfg.apiKey || !cfg.projectId || !cfg.appId) {
    throw new Error(
      "Missing NEXT_PUBLIC_FIREBASE_API_KEY, NEXT_PUBLIC_FIREBASE_PROJECT_ID, or NEXT_PUBLIC_FIREBASE_APP_ID"
    );
  }

  return getApps().length > 0
    ? getApp()
    : initializeApp({
        apiKey: cfg.apiKey,
        authDomain: cfg.authDomain,
        projectId: cfg.projectId,
        storageBucket: cfg.storageBucket || undefined,
        messagingSenderId: cfg.messagingSenderId || undefined,
        appId: cfg.appId,
      });
}

let persistenceInitialized = false;

export function getFirebaseClientAuth(): Auth {
  const auth = getAuth(getFirebaseClientApp());
  if (!persistenceInitialized && typeof window !== "undefined") {
    persistenceInitialized = true;
    void setPersistence(auth, browserLocalPersistence).catch(() => {});
  }
  return auth;
}

export function getFirebaseFirestoreClient(): Firestore {
  return getFirestore(getFirebaseClientApp());
}
