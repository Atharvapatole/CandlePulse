# CandlePulse Cloud, Convex & Vercel Deployment Guide

CandlePulse uses **Convex** as its sole database, backend function engine, real-time subscription layer, and authentication backend (`@convex-dev/auth`), with **Vercel** hosting the Next.js frontend/API routes and an independent **Docker / OCI VM** running the persistent Binance market worker.

---

## 1. Create and Configure Your Convex Project

1. Install dependencies locally:
   ```bash
   npm install
   ```
2. Log in and link/create a Convex project:
   ```bash
   npx convex login
   npx convex dev --once
   ```
   Or create a project at [dashboard.convex.dev](https://dashboard.convex.dev) and deploy production functions later using `CONVEX_DEPLOY_KEY` (`npx convex deploy`).
3. **Generate `@convex-dev/auth` JWT Signing Keys**:
   Run the helper inside your Convex project (or `@convex-dev/auth` key generator):
   ```bash
   npx @convex-dev/auth
   ```
   This configures `JWT_PRIVATE_KEY` and `JWKS` in your Convex environment. Also set `SITE_URL` and `WORKER_SECRET` on your Convex deployment:
   ```bash
   npx convex env set SITE_URL "https://your-candlepulse-domain.vercel.app"
   npx convex env set WORKER_SECRET "<your-32+-char-random-worker-secret>"
   # Optional: Resend API key for password reset verification codes
   npx convex env set AUTH_RESEND_KEY "<re_...>"
   ```
4. **Deploy Convex schema and functions to production**:
   ```bash
   npm run convex:deploy
   ```

### Convex Schema Tables (`convex/schema.ts`)

| Table | Purpose | Access Pattern |
|---|---|---|
| `...authTables` (`users`, `authSessions`, etc.) | `@convex-dev/auth` identities, sessions, roles (`admin` / `viewer`) | Authenticated viewer / first-user admin assignment |
| `agentSettings` | Symbol, exchange, IST schedule, monitoring & channel toggles | Read authenticated; admin mutation |
| `integrationCredentials` | AES-256-GCM encrypted WhatsApp & Telegram secrets | Server-only (`WORKER_SECRET`), never sent to browser |
| `alerts` | Deduplicated BTC 1H BUY/SELL breakout records (`by_eventKey`) | User-scoped queries; atomic worker mutation |
| `notificationDeliveries` | WhatsApp & Telegram fallback queue, retries, statuses | User-scoped queries; worker & Meta webhook updates |
| `webhookEvents` | Meta WhatsApp webhook event deduplication | Server-only (`WORKER_SECRET`) |
| `systemHealth` | Live status & heartbeats for `market_worker`, `binance_ws`, `convex_db`, APIs | Reactive dashboard query; worker heartbeat mutation |
| `auditLogs` | Security & admin change audit trail | Server audit log helper |

---

## 2. Fresh Vercel Deployment (Next.js Dashboard + API + Meta Webhook)

1. Push the updated repository to GitHub (`main` branch).
2. In **Vercel**, create a **New Project** and import your GitHub repository (`Framework Preset: Next.js`, **Root Directory**: `.` — never `worker`, Build Command: `npm run build` or `npx convex deploy --cmd 'npm run build'` if deploying Convex from Vercel). CandlePulse includes `vercel.json` and `.vercelignore` so Vercel deploys only the Next.js app (never the persistent worker container).
3. Configure these **Environment Variables** in Vercel:
   - `NEXT_PUBLIC_CONVEX_URL` — your production Convex URL (e.g. `https://<deployment>.convex.cloud`)
   - `NEXT_PUBLIC_APP_URL` — your new Vercel production URL (e.g. `https://candlepulse-xxx.vercel.app`)
   - `APP_ENCRYPTION_KEY` — 32-byte hex or base64 master key (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
   - `WORKER_SECRET` — **exact same** `WORKER_SECRET` configured in your Convex deployment (`npx convex env set WORKER_SECRET ...`)
   - `CONVEX_DEPLOY_KEY` — *(only if running `npx convex deploy` inside Vercel CI builds; keep secret, never `NEXT_PUBLIC_*`)*
   - `BINANCE_WS_URL=wss://stream.binance.com:9443/ws/btcusdt@trade`
   - `BINANCE_REST_URL=https://api.binance.com`
   - `META_GRAPH_API_VERSION=v22.0`
4. Deploy and verify `https://<your-vercel-domain>/api/health`.
5. Update `SITE_URL` in your Convex deployment (`npx convex env set SITE_URL "https://<your-vercel-domain>"`) so `@convex-dev/auth` tokens match your production origin.

---

## 3. Persistent Market Worker Deployment (Oracle Cloud Always Free / Docker)

1. Provision an **Oracle Cloud Always Free** VM (`VM.Standard.E2.1.Micro` or `VM.Standard.A1.Flex`, Ubuntu 22.04/24.04) — or low-cost alternatives like Hetzner CX22 (~€3.79/mo) / DigitalOcean (\$4–\$6/mo).
2. Allow outbound TCP `443` and `9443` to `stream.binance.com`, `api.binance.com`, `*.convex.cloud`, `graph.facebook.com`, and `api.telegram.org`. Keep port `8080` bound to `127.0.0.1`.
3. Create `.env` (`chmod 600 .env`) in the repo root on the VM with:
   - `NEXT_PUBLIC_CONVEX_URL`
   - `WORKER_SECRET` (must match Convex deployment & Vercel)
   - `APP_ENCRYPTION_KEY` (must match Vercel)
   - `NEXT_PUBLIC_APP_URL`
   - `BINANCE_WS_URL=wss://stream.binance.com:9443/ws/btcusdt@trade`
   - `BINANCE_REST_URL=https://api.binance.com`
4. Start with Docker Compose:
   ```bash
   docker compose up -d --build
   docker compose logs -f candlepulse-worker
   ```
5. Verify local worker health:
   ```bash
   curl http://127.0.0.1:8080/health
   ```
