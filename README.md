# CandlePulse — Cloud-Based BTCUSDT 1H Breakout Alert Platform

CandlePulse monitors **BTCUSDT** on **Binance Spot** in real time using Binance's free public WebSocket and REST klines API, detects live price crossings above the previous completed 1-hour candle high (**BUY**) or below the previous completed 1-hour candle low (**SELL**), persists events in **Appwrite Databases**, updates the **Next.js** dashboard via **Appwrite Realtime**, and dispatches alerts primarily via **Meta WhatsApp Cloud API** with automatic **Telegram Bot API** fallback.

> **Alert-Only Architecture**: CandlePulse never connects to exchange trading accounts, never requests Binance API keys, and never executes trades, orders, deposits, or withdrawals.

---

## Architecture

- **Frontend & Dashboard API (`src/`)**: Next.js (App Router, TypeScript, Tailwind CSS), deployed on **Vercel**.
- **Shared Engine (`packages/core/`)**: Deterministic 1H UTC candle boundary engine, breakout crossing detector, IST trading schedule (`Asia/Kolkata`, Mon–Fri `08:00` inclusive to `19:00` exclusive), AES-256-GCM encryption, Meta HMAC-SHA256 webhook verification, and notification clients.
- **Persistent Market Worker (`worker/`)**: Standalone Node.js service running independently on a cloud VM / Docker container (e.g., **Oracle Cloud Always Free VM**). Connects to `wss://stream.binance.com:9443/ws/btcusdt@trade`, initializes/reconciles via `GET /api/v3/klines`, and writes alerts, deliveries, and heartbeats via the **Appwrite Node.js Server SDK**.
- **Backend Platform (`src/lib/appwrite/`, `scripts/appwrite-init.mjs`)**: Appwrite Auth, Appwrite Databases (`candlepulse_db`), Appwrite Realtime, and document-level permission isolation.

---

## Quick Local Setup

1. **Install dependencies**:
   ```bash
   npm install
   ```
2. **Configure environment**:
   Copy `.env.example` to `.env.local` (for Next.js) and `.env` (for Worker). Generate a 32-byte `APP_ENCRYPTION_KEY`:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
3. **Provision Appwrite database, collections, indexes & seed**:
   ```bash
   npm run appwrite:init
   ```
4. **Run tests & builds**:
   ```bash
   npm test
   npm run typecheck
   npm run lint
   npm run build
   npm run worker:build
   ```
5. **Start locally**:
   ```bash
   npm run dev          # Terminal 1: Next.js dashboard (http://localhost:3000)
   npm run worker:dev   # Terminal 2: Persistent Binance market worker
   ```

---

## Documentation

- [Cloud, Appwrite & Vercel Deployment Guide](docs/DEPLOYMENT.md)
- [Administrator Setup Guide (WhatsApp, Telegram, Auth)](docs/ADMIN_SETUP.md)
- [Troubleshooting Guide](docs/TROUBLESHOOTING.md)
