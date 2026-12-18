# CandlePulse Administrator Setup Guide

## 1. First Admin Account Registration (and Migration from Earlier Accounts)
1. Open your deployed CandlePulse URL (`/login`).
2. Click **Create account** and register your administrator email and password.
3. CandlePulse (`ensureUserProfile`) atomically assigns the **first user** in an empty Firestore `users` collection the `admin` role (and syncs Firebase Custom Claims). Subsequent signups default to `viewer` (read-only).
4. **Migrating earlier accounts**: Password hashes from previous auth systems are not extracted or invented. Existing users should register once with the same email (or use **Forgot password** if already registered in Firebase Auth).

## 2. Configure Meta WhatsApp Cloud API (Primary Channel)
1. Go to **Settings → 4. WhatsApp API**.
2. Enter:
   - **Phone Number ID** (from Meta App Dashboard → WhatsApp → API Setup)
   - **WhatsApp Business Account ID (WABA ID)**
   - **Permanent Access Token** (System User token from Meta Business Settings)
   - **Meta App Secret** (App Settings → Basic → App Secret, used for webhook HMAC-SHA256 verification)
   - **Webhook Verify Token** (any secure random string you define)
   - **Recipient WhatsApp Number** (E.164 format, e.g. `+919876543210`)
   - **Approved Template Name** and **Language Code** (e.g. `en_US`)
3. Map your template's `{{1}}`..`{{N}}` body variables to CandlePulse fields (`Signal Header`, `Symbol`, `Timeframe`, `Previous Candle High`, `Previous Candle Low`, `Breakout Price`, `Event Time`, `Dashboard URL`).
4. Click **Save Credentials** (tokens are encrypted with AES-256-GCM before storage in Firestore `integration_credentials`).
5. Click **Test Connection** — verifies Phone Number ID and lists approved templates from your WABA.
6. Click **Send Test Alert** — sends a test message to verify live delivery.
7. In Meta App Dashboard → **WhatsApp → Configuration → Webhook**:
   - Callback URL: `https://<your-vercel-domain>/api/webhooks/meta-whatsapp`
   - Verify Token: exact value saved in step 2
   - Subscribe to the `messages` webhook field so `sent`, `delivered`, `read`, and `failed` status updates stream back into CandlePulse in real time.

## 3. Configure Telegram Bot API (Backup Channel)
1. Create a bot via `@BotFather` and obtain the **Bot Token**.
2. Obtain your **Chat ID** (message your bot or add it to a group/channel and inspect `getUpdates`).
3. Go to **Settings → 5. Telegram Backup**, enter Bot Token and Chat ID, click **Save Credentials**, then **Test Connection** and **Send Test Alert**.
4. Under **Settings → 7. Notification Prefs**, keep **Always send alerts to Telegram too** OFF (default) to use Telegram purely as a failure fallback, or toggle ON for dual-channel delivery.

## 4. Verify Trading Schedule & Monitoring
1. Check **Settings → 3. Trading Schedule**:
   - Timezone: `Asia/Kolkata`
   - Hours: `08:00` (inclusive) to `19:00` (exclusive)
   - Active days: `Mon–Fri` (`Sat` and `Sun` disabled)
2. Confirm the **Market Worker** badge in the top bar shows **AGENT ACTIVE** and **LIVE DATA** on the Terminal page.
