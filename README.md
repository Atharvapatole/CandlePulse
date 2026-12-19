# CandlePulse — Cloud-Based BTCUSDT 1H Breakout Alert Platform

CandlePulse monitors **BTCUSDT** on **Binance Spot** in real time using Binance's free public WebSocket and REST klines API, detects live price crossings above the previous completed 1-hour candle high (**BUY**) or below the previous completed 1-hour candle low (**SELL**), persists events in **Convex**, updates the **Next.js** dashboard via **Convex reactive subscriptions**, and dispatches alerts primarily via **Meta WhatsApp Cloud API** with automatic **Telegram Bot API** fallback.

> **Alert-Only Architecture**: CandlePulse never connects to exchange trading accounts, never requests Binance API keys, and never executes trades, orders, deposits, or withdrawals.

---

## Architecture (Convex + Vercel + Persistent Cloud Worker)

- **Frontend & Dashboard API (`src/`)**: Next.js 15 (App Router, TypeScript, Tailwind CSS), deployed on **Vercel**.
- **Backend Platform (`convex/`)**: **Convex** Database, TypeScript queries/mutations/actions, **Convex Auth** (`@convex-dev/auth` Password provider), and real-time reactive subscriptions (`useQuery`).
- **Shared Engine (`packages/core/`)**: Deterministic 1H UTC candle boundary engine, breakout crossing detector, IST trading schedule (`Asia/Kolkata`, Mon–Fri `08:00` inclusive to `19:00` exclusive), AES-256-GCM encryption, Meta HMAC-SHA256 webhook verification, and notification clients.
- **Persistent Market Worker (`worker/`)**: Standalone Node.js service running independently on a cloud VM / Docker container (e.g., **Oracle Cloud Always Free VM**). Connects to `wss://stream.binance.com:9443/ws/btcusdt@trade`, initializes/reconciles via `GET /api/v3/klines`, and writes alerts, deliveries, and heartbeats into Convex via `ConvexHttpClient` authenticated with `WORKER_SECRET`.

---

## Quick Local Setup

1. **Install dependencies**:
   ```bash
   npm install
   ```
2. **Initialize your Convex project**:
   ```bash
   npm run convex:dev
   ```
   Follow the CLI prompt to create/link a Convex project (writes `NEXT_PUBLIC_CONVEX_URL` to `.env.local`).
3. **Configure Convex Authentication keys & environment variables**:
   Generate an `APP_ENCRYPTION_KEY` and `WORKER_SECRET`, generate `@convex-dev/auth` JWT keys, and set them in your Convex deployment (see [Deployment Guide](docs/DEPLOYMENT.md)).
4. **Configure local environment**:
   Copy `.env.example` to `.env.local` (for Next.js) and `.env` (for Worker) and fill in your real values.
5. **Run tests & builds**:
   ```bash
   npm test
   npm run typecheck
   npm run lint
   npm run build
   npm run worker:build
   ```
6. **Start locally**:
   ```bash
   npm run dev          # Terminal 1: Next.js dashboard (http://localhost:3000)
   npm run worker:dev   # Terminal 2: Persistent Binance market worker
   ```

---

## Documentation

- [Cloud, Convex & Vercel Deployment Guide](docs/DEPLOYMENT.md)
- [Administrator Setup Guide (WhatsApp, Telegram, Auth)](docs/ADMIN_SETUP.md)
- [Troubleshooting Guide](docs/TROUBLESHOOTING.md)
