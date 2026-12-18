#!/usr/bin/env node
/**
 * Idempotent Firebase / Cloud Firestore Verification & Seed Script.
 * Compatible with Firebase Spark Plan (no Cloud Functions or paid extensions).
 *
 * - Loads .env and .env.local automatically (without overwriting explicit env vars)
 * - Connects via Firebase Admin SDK using FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY
 * - Verifies Firestore read/write connectivity
 * - Seeds baseline `system_health` documents if missing (never overwrites existing data)
 *
 * Usage:
 *   npm run firebase:init
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined || process.env[key] === "") {
      process.env[key] = val;
    }
  }
}

loadEnvFile(path.join(ROOT_DIR, ".env"));
loadEnvFile(path.join(ROOT_DIR, ".env.local"));

const projectId =
  process.env.FIREBASE_PROJECT_ID?.trim() ||
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim();
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
const rawKey = process.env.FIREBASE_PRIVATE_KEY?.trim() || "";
const privateKey = rawKey.replace(/\\n/g, "\n");

if (!projectId || !clientEmail || !privateKey) {
  console.error(
    "[error] Missing FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, or FIREBASE_PRIVATE_KEY.\n" +
      "Set them in .env.local, .env, or shell environment variables before running npm run firebase:init."
  );
  process.exit(1);
}

if (getApps().length === 0) {
  initializeApp({
    credential: cert({ projectId, clientEmail, privateKey }),
    projectId,
  });
}

const db = getFirestore();

async function seedHealthBaseline() {
  const components = [
    ["binance_ws", "offline"],
    ["market_worker", "offline"],
    ["firestore_db", "healthy"],
    ["whatsapp_api", "not_configured"],
    ["telegram_api", "not_configured"],
    ["dashboard_backend", "healthy"],
  ];

  const now = Timestamp.now();
  for (const [component, status] of components) {
    const ref = db.collection("system_health").doc(component);
    try {
      await ref.create({
        component,
        status,
        lastHeartbeat: null,
        lastSuccessAt: status === "healthy" ? now : null,
        lastError: null,
        metadata: {},
        updatedAt: now,
      });
      console.log(`[seeded]  system_health/${component}`);
    } catch (err) {
      if (err?.code === 6 || String(err?.message || "").includes("ALREADY_EXISTS")) {
        console.log(`[exists]  system_health/${component}`);
      } else {
        throw err;
      }
    }
  }
}

async function main() {
  console.log(`Connecting to Cloud Firestore for Firebase project '${projectId}'...`);
  await seedHealthBaseline();

  const collections = [
    "users",
    "agent_settings",
    "integration_credentials",
    "alerts",
    "notification_deliveries",
    "webhook_events",
    "system_health",
    "audit_logs",
  ];
  for (const col of collections) {
    const snap = await db.collection(col).limit(1).get();
    console.log(
      `[checked] collection '${col}' (${snap.empty ? "0 docs sampled" : "has documents"})`
    );
  }

  console.log(
    "\nFirebase Firestore verification completed. Deploy rules and indexes with:\n" +
      "  firebase deploy --only firestore:rules,firestore:indexes"
  );
}

main().catch((err) => {
  console.error("[error] Firebase initialization failed:", err?.message || err);
  process.exit(1);
});
