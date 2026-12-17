# Meta WhatsApp Cloud API, Telegram Bot API & Redis Setup Guide

## 1. Required Meta WhatsApp Cloud API Credentials
1. Create a Meta App in **Meta for Developers** (`https://developers.facebook.com/`) and add the **WhatsApp** product.
2. In **Meta Business Suite -> System Users**, create a System User with `whatsapp_business_messaging` and `whatsapp_business_management` permissions and generate a **permanent System User Access Token** (never use a 24-hour temporary token in production).
3. Collect:
   - `WHATSAPP_PHONE_NUMBER_ID` (from WhatsApp -> API Setup)
   - `WHATSAPP_BUSINESS_ACCOUNT_ID` (WABA ID)
   - `WHATSAPP_ACCESS_TOKEN` (permanent System User token)
   - `WHATSAPP_APP_SECRET` (App Settings -> Basic -> App Secret, used for `X-Hub-Signature-256` verification)
   - `WHATSAPP_WEBHOOK_VERIFY_TOKEN` (your chosen random string)
   - `WHATSAPP_GRAPH_API_VERSION` (e.g. `v22.0`)
4. Set `WHATSAPP_ENABLED=true` in `backend/.env` (or Render environment variables), then enable **Guest WhatsApp Notifications** in the app's **Notifications** page.

## 2. Meta Webhook Configuration
1. Expose your backend over HTTPS (e.g. `https://your-backend.onrender.com/api/v1/webhooks/whatsapp`).
2. In Meta App Dashboard -> WhatsApp -> Configuration -> Webhook:
   - **Callback URL**: `https://your-backend.onrender.com/api/v1/webhooks/whatsapp`
   - **Verify Token**: exact value of `WHATSAPP_WEBHOOK_VERIFY_TOKEN`
   - Click **Verify and Save**.
3. Under **Webhook fields**, subscribe to **`messages`** (delivers `sent`, `delivered`, `read`, `failed` status callbacks).

## 3. Required WhatsApp Manager Templates (Create & Approve Before Enabling)
Create the following 5 **Utility** templates in **Meta WhatsApp Manager -> Message Templates** with exact names and positional variables (`{{1}}`, `{{2}}`, ...):

1. **`booking_confirmation`** (7 body variables)
   - Example body: `Hello {{1}}, your booking {{2}} for Room {{3}} ({{4}}) is confirmed. Check-in: {{5}}, Expected Check-out: {{6}}. - {{7}}`
2. **`checkin_confirmation`** (5 body variables)
   - Example body: `Welcome {{1}}! You are checked in for booking {{2}} in Room {{3}} at {{4}}. Expected check-out: {{5}}.`
3. **`payment_receipt`** (7 body variables)
   - Example body: `Dear {{1}}, payment received for booking {{2}}. Amount: {{3}} via {{4}} (Ref: {{5}}) on {{6}}. Remaining balance: {{7}}.`
4. **`checkout_reminder`** (5 body variables)
   - Example body: `Hello {{1}}, reminder for booking {{2}} (Room {{3}}): your scheduled check-out is at {{4}}. Please contact front desk if you need an extension. - {{5}}`
5. **`checkout_thankyou`** (5 body variables)
   - Example body: `Thank you {{1}} for staying in Room {{2}} (Booking {{3}}). Checked out at {{4}}. We hope to host you again at {{5}}!`

Once Meta approves each template, open **Notifications -> Channel Settings & Templates** in the app, click **Configure**, verify language code (e.g. `en`), and check **Approved in Meta WhatsApp Manager**. Unapproved or disabled templates are never sent or substituted.

## 4. Telegram Staff Group Setup
1. Open `@BotFather` in Telegram, run `/newbot`, and copy the bot token (`TELEGRAM_BOT_TOKEN`).
2. Create a private Telegram group for hotel staff and add the bot to that group.
3. Send any message in the group and fetch the group chat ID (negative integer such as `-1001234567890`) via `https://api.telegram.org/bot<TOKEN>/getUpdates`.
4. Set `TELEGRAM_ENABLED=true`, `TELEGRAM_BOT_TOKEN`, and `TELEGRAM_CHAT_ID` in `backend/.env`, enable **Telegram Staff Alerts** in the **Notifications** page, and click **Test Connection**.

## 5. Redis & BullMQ Configuration
1. Provision Redis 6.2+ (local Redis, Docker `redis:7-alpine`, or Render Key Value / Upstash Redis with TLS).
2. Set in `backend/.env`:
   ```env
   REDIS_ENABLED=true
   REDIS_URL=redis://localhost:6379
   NOTIFICATION_WORKER_ENABLED=true
   ```
3. Scheduled checkout reminders are stored in PostgreSQL (`notification_events`) AND enqueued into BullMQ (`homestay-stay-reminders`). A reconciliation worker runs every 60 seconds (and on startup) to recover any missing delayed jobs after server or Redis restarts.
