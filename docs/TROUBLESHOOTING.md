# CandlePulse Troubleshooting Guide

## 1. Dashboard shows `WORKER OFFLINE`
- **Cause**: The persistent market worker is not running, crashed, or cannot reach Convex (`market_worker.lastHeartbeat` is >45s old).
- **Check**:
  - On the worker VM: `docker compose ps` and `docker compose logs --tail=100 candlepulse-worker`.
  - Confirm `NEXT_PUBLIC_CONVEX_URL`, `WORKER_SECRET`, and `APP_ENCRYPTION_KEY` are set in `.env`.
  - Confirm `WORKER_SECRET` matches the value set in your Convex deployment (`npx convex env list`).

## 2. Convex Auth or queries fail after Vercel deployment
- **Cause**: `NEXT_PUBLIC_CONVEX_URL` is missing, `npx convex deploy` has not pushed `convex/` functions/schema, or `JWT_PRIVATE_KEY` / `JWKS` / `SITE_URL` are not configured on the Convex deployment.
- **Fix**:
  - Deploy Convex schema & functions: `npm run convex:deploy`.
  - Configure auth env vars on your Convex deployment:
    - `npx @convex-dev/auth` (sets `JWT_PRIVATE_KEY` and `JWKS`)
    - `npx convex env set SITE_URL "https://<your-vercel-domain>"`
    - `npx convex env set WORKER_SECRET "<matching-secret>"`

## 3. Binance WebSocket shows `DISCONNECTED` or `STALE DATA`
- **Cause**: Regional network block, Binance maintenance disconnect, or `api.binance.com` REST restriction.
- **Check**:
  - Inspect worker logs for `Binance REST klines failed` or `WebSocket error`.
  - Verify outbound TCP port `9443` (`wss://stream.binance.com:9443`) and `443` (`https://api.binance.com`) are allowed.
  - Deploy the persistent worker in a Binance-supported region (e.g., Frankfurt, Amsterdam, Mumbai, or Singapore).

## 4. WhatsApp shows `failed` and triggers Telegram fallback
- **Permanent error codes**:
  - `190`: Expired or invalid System User access token. Update in **Settings → 4. WhatsApp API**.
  - `100`: Wrong Phone Number ID.
  - `132001` / `132000`: Template name/language mismatch or wrong number of body parameters mapped.
- **Webhook not updating `delivered` / `read` status**:
  - Verify Meta App Secret matches what is saved in CandlePulse (`X-Hub-Signature-256` fails with HTTP 401 if mismatched).
  - Verify the Meta App webhook is subscribed to the `messages` field and `WORKER_SECRET` matches between Vercel and Convex.

## 5. Credential decryption error (`Unsupported state or unable to authenticate data`)
- **Cause**: `APP_ENCRYPTION_KEY` differs between Vercel and the persistent worker.
- **Fix**: Ensure the exact same `APP_ENCRYPTION_KEY` is configured in both Vercel and the worker `.env`, then re-save credentials in Settings.
