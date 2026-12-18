# CandlePulse Cloud & Appwrite Deployment Guide

CandlePulse uses **Appwrite** (Cloud initially, or self-hosted Appwrite via Docker) as its sole backend platform, with **Vercel** hosting the Next.js frontend/APIs and an independent **Docker / OCI VM** running the persistent Binance market worker.

---

## 1. Appwrite Project & API Key Setup

1. Create a project in [Appwrite Cloud](https://cloud.appwrite.io/) (or your self-hosted Appwrite console).
2. Under **Overview → Platforms**, add a **Web App** platform matching your Vercel domain (and `localhost` for local dev) so **Appwrite Auth** and **Appwrite Realtime** WebSocket connections are permitted.
3. Under **Auth → Settings**, ensure **Email/Password** authentication is enabled.
4. Under **Overview → Integrations → API Keys**, create a server API key (`APPWRITE_API_KEY`) with scopes:
   - `users.read`, `users.write`
   - `sessions.write`
   - `databases.read`, `databases.write`
   - `collections.read`, `collections.write`
   - `attributes.read`, `attributes.write`
   - `indexes.read`, `indexes.write`
   - `documents.read`, `documents.write`
   *(Never expose `APPWRITE_API_KEY` to browser code or `NEXT_PUBLIC_*` variables.)*

---

## 2. Provision Appwrite Collections (Database Name: `candlepulse_db`)

If you already created a database named `candlepulse_db` in the Appwrite Console, copy its **Database ID** from Appwrite Console and set `NEXT_PUBLIC_APPWRITE_DATABASE_ID=<your-database-id>` before running the provisioning script:

```bash
NEXT_PUBLIC_APPWRITE_ENDPOINT=https://cloud.appwrite.io/v1 \
NEXT_PUBLIC_APPWRITE_PROJECT_ID=<your-project-id> \
NEXT_PUBLIC_APPWRITE_DATABASE_ID=<your-database-id> \
APPWRITE_API_KEY=<your-server-api-key> \
npm run appwrite:init
```

The script recognizes your existing database without creating duplicates and verifies/creates only missing collections, attributes, and indexes inside that database:
1. `users` (`documentSecurity: true`, per-user `read(user:<id>)`, unique index on `userId`, indexes on `role`, `email`)
2. `agent_settings` (`documentSecurity: true`, `read(users)`, server-only writes, unique index on `userId`)
3. `integration_credentials` (`documentSecurity: true`, `[]` client permissions — strictly server-only, unique index on `[userId, provider]`)
4. `alerts` (`documentSecurity: true`, per-user `read(user:<id>)`, deterministic `$id = sha256(eventKey)` + unique index on `eventKey`, indexes on `userId`, `symbol`, `eventTime`, `candleOpenTime`, `signal`)
5. `notification_deliveries` (`documentSecurity: true`, per-user `read(user:<id>)`, deterministic `$id = sha256(alertId:channel)`, indexes on `userId`, `alertId`, `channel`, `status`, `providerMessageId`)
6. `webhook_events` (`[]` client permissions — server-only, deterministic `$id` + unique index on `[provider, externalEventId]`)
7. `system_health` (`read(users)`, server-only writes, unique index on `component`)
8. `audit_logs` (`[]` client permissions — server-only, indexes on `userId`, `createdAt`)

---

## 3. Vercel Deployment (Next.js Dashboard + API + Meta Webhook)

1. Push the repository to GitHub and import into **Vercel** (`Framework Preset: Next.js`, Root Directory: `.`).
2. Configure Environment Variables in Vercel:
   - `NEXT_PUBLIC_APPWRITE_ENDPOINT`
   - `NEXT_PUBLIC_APPWRITE_PROJECT_ID`
   - `NEXT_PUBLIC_APPWRITE_DATABASE_ID=<your-appwrite-database-id>`
   - `NEXT_PUBLIC_APPWRITE_USERS_COLLECTION_ID=users`
   - `NEXT_PUBLIC_APPWRITE_SETTINGS_COLLECTION_ID=agent_settings`
   - `NEXT_PUBLIC_APPWRITE_CREDENTIALS_COLLECTION_ID=integration_credentials`
   - `NEXT_PUBLIC_APPWRITE_ALERTS_COLLECTION_ID=alerts`
   - `NEXT_PUBLIC_APPWRITE_DELIVERIES_COLLECTION_ID=notification_deliveries`
   - `NEXT_PUBLIC_APPWRITE_WEBHOOK_EVENTS_COLLECTION_ID=webhook_events`
   - `NEXT_PUBLIC_APPWRITE_HEALTH_COLLECTION_ID=system_health`
   - `NEXT_PUBLIC_APPWRITE_AUDIT_COLLECTION_ID=audit_logs`
   - `APPWRITE_API_KEY` (**Server-only**)
   - `APP_ENCRYPTION_KEY` (64-char hex key — **must match the worker's key**)
   - `NEXT_PUBLIC_APP_URL=https://<your-vercel-domain>`
   - `META_GRAPH_API_VERSION=v22.0`
   - `BINANCE_WS_URL=wss://stream.binance.com:9443/ws/btcusdt@trade`
3. Deploy and verify `https://<your-vercel-domain>/api/health`.

---

## 4. Persistent Market Worker Deployment (Oracle Cloud Always Free / Docker)

1. Provision an **Oracle Cloud Always Free** VM (`VM.Standard.E2.1.Micro` or `VM.Standard.A1.Flex`, Ubuntu 22.04/24.04) — or low-cost alternatives like Hetzner CX22 (~€3.79/mo) / DigitalOcean ($4–$6/mo) if OCI Always Free capacity is unavailable.
2. Allow outbound TCP `443` and `9443` to `stream.binance.com`, `api.binance.com`, `cloud.appwrite.io`, `graph.facebook.com`, and `api.telegram.org`. Keep port `8080` bound to `127.0.0.1`.
3. Install Docker & Docker Compose, clone the repo, create `.env` (`chmod 600 .env`) with Appwrite + `APP_ENCRYPTION_KEY`, and run:
   ```bash
   docker compose up -d --build
   docker compose logs -f candlepulse-worker
   ```
4. Verify local worker health:
   ```bash
   curl http://127.0.0.1:8080/health
   ```
