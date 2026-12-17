# REST API Documentation (`/api/v1`)

All endpoints (except `/health`, `/auth/login`, `/auth/refresh`, `/auth/forgot-password`, `/auth/reset-password`) require `Authorization: Bearer <accessToken>`.

Responses follow a consistent envelope:
- Success: `{ "success": true, "message": "...", "data": ... }`
- Paginated: `{ "success": true, "message": "...", "data": [...], "meta": { "page", "limit", "total", "totalPages" } }`
- Error: `{ "success": false, "error": { "code": "...", "message": "...", "details"?: ... } }`

## Modules

### 1. Authentication (`/api/v1/auth`)
- `POST /login` — Authenticate with email & password; returns access token + sets HTTP-only refresh cookie.
- `POST /refresh` — Rotate refresh token cookie and issue a fresh access token.
- `POST /logout` — Revoke refresh token and clear cookie.
- `GET /me` — Current authenticated user profile and permissions.
- `POST /change-password` — Update password (revokes active refresh sessions).
- `POST /forgot-password` — Generate password reset token.
- `POST /reset-password` — Reset password using token.
- `GET /sessions` / `DELETE /sessions/:id` — List or revoke active sessions.

### 2. Staff Users (`/api/v1/users`)
- `GET /roles` — List available roles (`ADMIN`, `RECEPTIONIST`, `ACCOUNTANT`).
- `GET /` — Paginated staff list with search.
- `POST /` — Create staff account.
- `PATCH /:id` — Update staff details, role, or active status.
- `POST /:id/reset-password` — Admin password reset.

### 3. Property, Settings & GST (`/api/v1/properties`, `/api/v1/settings`)
- `GET /properties` / `PUT /properties` — Read or update property address, phone, email.
- `POST /properties/logo` — Upload property logo image (`multipart/form-data`, field `logo`).
- `GET /settings` / `PUT /settings` — Read or update operational & invoice settings (`isGstRegistered`, `gstin`, prefixes, check-in/out times).
- `GET /settings/taxes` / `POST /settings/taxes` / `PUT /settings/taxes/:id` — Manage GST tax slabs (`ACCOMMODATION`, `FOOD`, `SERVICE`, `GENERAL`).

### 4. Room Types, Rooms, Blocks & Rate Plans
- `GET /room-types`, `POST /room-types`, `PUT /room-types/:id`, `DELETE /room-types/:id`
- `GET /rooms` — Returns rooms with dynamically computed `liveOccupancyStatus` (`AVAILABLE`, `OCCUPIED`, `RESERVED`, `MAINTENANCE`, `INACTIVE`).
- `POST /rooms`, `PUT /rooms/:id`, `DELETE /rooms/:id` (safe delete only when unused).
- `GET /rooms/blocks`, `POST /rooms/blocks`, `POST /rooms/blocks/:id/release` — Maintenance & hold blocks.
- `GET /rate-plans`, `POST /rate-plans`, `PUT /rate-plans/:id` — Hourly/nightly rates, grace minutes, rounding policy, early/late rules, effective dates.

### 5. Guests (`/api/v1/guests`)
- `GET /guests` — Search & paginate guests (ID numbers masked unless user has `guests:view_id`).
- `GET /guests/:id` — Guest details, booking/stay history, and financial balance summary.
- `POST /guests` / `PUT /guests/:id` — Register or update guest (audit logged).

### 6. Availability & Bookings (`/api/v1/availability`, `/api/v1/bookings`)
- `GET /availability?checkIn=...&checkOut=...&bookingType=...` — Find available rooms with backend price estimate.
- `GET /availability/check-room` — Check single room availability.
- `GET /availability/calendar?start=...&end=...` — Rooms × dates calendar timeline payload.
- `GET /bookings`, `GET /bookings/:id`, `POST /bookings`, `PUT /bookings/:id`
- `POST /bookings/:id/override-price` — Admin price override with mandatory reason.
- `POST /bookings/:id/cancel` — Cancel or mark `NO_SHOW` (frees room in DB exclusion constraint).

### 7. Check-In, Stays, Charges & Checkout
- `POST /check-in` — Check in an existing `PENDING`/`CONFIRMED` reservation.
- `POST /check-in/walk-in` — Atomic walk-in guest + booking + active stay creation.
- `GET /stays`, `GET /stays/:id` (includes live billing preview).
- `POST /stays/:id/extend` — Extend checkout time after verifying availability.
- `POST /stays/:id/transfer` — Transfer active stay to another available room.
- `POST /charges`, `DELETE /charges/:id` — Manage additional stay charges (`FOOD`, `LAUNDRY`, etc.).
- `GET /checkout/:stayId/preview` — Live backend billing breakdown before finalizing.
- `POST /checkout/:stayId` — Atomic checkout (`Idempotency-Key` supported), generates immutable `Invoice` + `InvoiceItem`s + optional final `Payment`.

### 8. Payments, Refunds & Invoices
- `GET /payments`, `POST /payments` (`Idempotency-Key` supported), `GET /payments/:id/receipt-pdf`
- `GET /refunds`, `POST /refunds` (`Idempotency-Key` supported)
- `GET /invoices`, `GET /invoices/:id`, `GET /invoices/:id/pdf`
- `POST /invoices/:id/credit-note` (`Idempotency-Key` supported) — Issues a credit note without mutating the issued invoice.

### 9. Expenses, Dashboard, Reports & Audit Logs
- `GET /expenses/categories`, `GET /expenses`, `POST /expenses` (optional `receipt` file), `DELETE /expenses/:id`
- `GET /dashboard?from=...&to=...` — Live occupancy, arrivals/departures, today collection, period revenue, outstanding payments, 7-day trend.
- `GET /reports/{revenue|occupancy|bookings|guests|check-ins|check-outs|cancelled|pending-payments|expenses|payment-methods}` — Supports `?format=json|pdf|xlsx`.
- `GET /audit-logs` — Paginated audit trail (`ADMIN`).


### 10. Notifications & Webhooks (`/api/v1/webhooks`, `/api/v1/notifications`)
- `GET /webhooks/whatsapp` — Public Meta webhook subscription verification (`hub.mode`, `hub.verify_token`, `hub.challenge`).
- `POST /webhooks/whatsapp` — Public Meta webhook receiver validating `X-Hub-Signature-256` HMAC-SHA256 against raw request body; idempotently updates `SENT` / `DELIVERED` / `READ` / `FAILED`.
- `GET /notifications/settings` — Masked WhatsApp & Telegram config status, BullMQ/Redis status, counts, and template configs.
- `PATCH /notifications/settings` — Enable/disable WhatsApp or Telegram notifications (`ADMIN`).
- `GET /notifications/templates`, `PUT /notifications/templates/:templateKey` — Configure Meta template names, languages, enabled & approval status (`ADMIN`).
- `POST /notifications/telegram/test` — Send test message to configured Telegram staff group (`ADMIN`).
- `GET /notifications/whatsapp`, `POST /notifications/whatsapp/:id/retry` — View WhatsApp history and retry failed/skipped messages (`ADMIN`).
- `GET /notifications/telegram`, `POST /notifications/telegram/:id/retry` — View Telegram history and retry failed/skipped messages (`ADMIN`).
- `GET /notifications/outbox`, `POST /notifications/outbox/reconcile` — Inspect transactional outbox / scheduled reminders and trigger manual reconciliation (`ADMIN`).
