# CandlePulse Cloud & Firebase Deployment Guide

CandlePulse uses **Google Firebase** (compatible with the **Spark Free Plan**) for Authentication, Cloud Firestore, and Realtime snapshot listeners, with **Vercel** hosting the Next.js frontend/APIs and an independent **Docker / OCI VM** running the persistent Binance market worker.

> **Spark Plan Compatibility**: CandlePulse does **not** require Firebase Cloud Functions or paid extensions. All server-side webhooks, session cookies, and encrypted API routes run on Vercel, and the persistent Binance WebSocket worker runs in Docker on an independent cloud VM.

---

## 1. Firebase Console Setup (Spark Plan)

1. Go to [Firebase Console](https://console.firebase.google.com/) and create (or select) your project.
2. **Enable Firebase Authentication**:
   - Navigate to **Build → Authentication → Get started**.
   - Under **Sign-in method**, enable **Email/Password**.
   - Under **Settings → Authorized domains**, add your Vercel domain (e.g., `candlepulse.vercel.app`) and `localhost`.
3. **Create Cloud Firestore**:
   - Navigate to **Build → Firestore Database → Create database**.
   - Choose **Start in production mode** and select your preferred region.
4. **Register a Web App (Frontend Keys)**:
   - Under **Project Settings → General → Your apps**, click **Add app → Web (`</>`)**.
   - Copy `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, and `appId` into the `NEXT_PUBLIC_FIREBASE_*` environment variables.
5. **Generate a Service Account Key (Server & Worker Keys)**:
   - Under **Project Settings → Service accounts**, click **Generate new private key**.
   - Extract `project_id`, `client_email`, and `private_key` into `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY`.
   - **Never commit the JSON key file to GitHub or expose it to `NEXT_PUBLIC_*` variables.**

---

## 2. Deploy Firestore Rules, Composite Indexes & Baseline Health

1. Run the verification & seed script:
   ```bash
   npm run firebase:init
   ```
2. Deploy Security Rules ([firestore.rules](file:///d:/CANDLE_PULSE/firestore.rules)) and Composite Indexes ([firestore.indexes.json](file:///d:/CANDLE_PULSE/firestore.indexes.json)) via Firebase CLI (or paste them in Firebase Console → Firestore → Rules / Indexes):
   ```bash
   npx firebase-tools deploy --only firestore:rules,firestore:indexes
   ```

### Firestore Collections

| Collection | Document ID | Client Read | Client Write | Purpose |
|---|---|---|---|---|
| `users` | Firebase UID | Own `uid` | Denied (Admin SDK) | User profile & RBAC `role` |
| `agent_settings` | User UID | Own `uid` | Admin owner update only | Trading schedule & channel flags |
| `integration_credentials` | `sha256(uid:provider)` | Denied | Denied (Admin SDK) | AES-256-GCM encrypted WhatsApp/Telegram secrets |
| `alerts` | `sha256(eventKey)` | Own `userId` | Denied (Admin SDK) | Deduplicated BTC 1H BUY/SELL breakouts |
| `notification_deliveries` | `sha256(alertId:channel)` | Own `userId` | Denied (Admin SDK) | Primary WhatsApp & fallback Telegram tracking |
| `webhook_events` | `sha256(provider:eventId)` | Denied | Denied (Admin SDK) | Meta webhook deduplication |
| `system_health` | Component name | Authenticated | Denied (Admin SDK) | Live worker, Binance WS & API health |
| `audit_logs` | Auto ID | Denied | Denied (Admin SDK) | Security & admin change log |

---

## 3. Vercel Deployment (Next.js Dashboard + API + Meta Webhook)

1. Push the repository to GitHub and import into **Vercel** (`Framework Preset: Next.js`, Root Directory: `.`).
2. Add all `NEXT_PUBLIC_FIREBASE_*`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `APP_ENCRYPTION_KEY` (must match worker), `NEXT_PUBLIC_APP_URL`, `META_GRAPH_API_VERSION=v22.0`, and `BINANCE_WS_URL` variables in Vercel.
3. Deploy and verify `https://<your-vercel-domain>/api/health`.

---

## 4. Persistent Market Worker Deployment (Oracle Cloud Always Free / Docker)

1. Provision an **Oracle Cloud Always Free** VM (`VM.Standard.E2.1.Micro` or `VM.Standard.A1.Flex`, Ubuntu 22.04/24.04) — or low-cost alternatives like Hetzner CX22 (~€3.79/mo) / DigitalOcean ($4–$6/mo).
2. Allow outbound TCP `443` and `9443` to `stream.binance.com`, `api.binance.com`, `firestore.googleapis.com`, `identitytoolkit.googleapis.com`, `graph.facebook.com`, and `api.telegram.org`. Keep port `8080` bound to `127.0.0.1`.
3. Create `.env` (`chmod 600 .env`) with `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `APP_ENCRYPTION_KEY`, and `NEXT_PUBLIC_APP_URL`, then run:
   ```bash
   docker compose up -d --build
   docker compose logs -f candlepulse-worker
   ```
4. Verify local worker health:
   ```bash
   curl http://127.0.0.1:8080/health
   ```
