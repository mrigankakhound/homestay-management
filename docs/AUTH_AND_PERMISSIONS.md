# Authentication, Security & Role-Based Access Control (RBAC)

## Authentication Architecture
1. **Password Hashing**: Passwords are hashed using `bcryptjs` (12 salt rounds). Plaintext passwords or password hashes are never returned in API responses or logs.
2. **Access Tokens**: Short-lived JWT access tokens (`15m` default) signed with `JWT_ACCESS_SECRET` and sent in `Authorization: Bearer <token>`.
3. **Refresh Tokens**: Cryptographically random 48-byte tokens stored as SHA-256 hashes in the `refresh_tokens` table and delivered in an `httpOnly`, `SameSite` cookie (`hm_refresh_token`, scoped to `/api/v1/auth`).
4. **Token Rotation & Reuse Detection**: Every `/auth/refresh` call revokes the old refresh token and issues a new one. Presenting a previously revoked refresh token triggers automatic revocation of all active sessions for that user.
5. **CSRF & CORS**: Strict origin allowlist via `CORS_ORIGINS`; cookie-based refresh/logout endpoints verify `Origin` matches allowed origins.
6. **Rate Limiting & Helmet**: `helmet` security headers and `express-rate-limit` on `/api/v1` and tighter limits on `/api/v1/auth/*`.

## Roles & Permissions Matrix

| Module / Capability | ADMIN (Owner) | RECEPTIONIST | ACCOUNTANT |
|---|---|---|---|
| Dashboard (`dashboard:view`) | Yes | Yes | Yes |
| Rooms & Types Read (`rooms:read`) | Yes | Yes | Yes |
| Rooms & Types Manage (`rooms:write`, `room_blocks:write`) | Yes | No | No |
| Pricing Read (`pricing:read`) | Yes | Yes | Yes |
| Pricing Configure (`pricing:write`) | Yes | No | No |
| Override Booking Price (`bookings:override_price`) | Yes | No | No |
| Guests Read & Write (`guests:read`, `guests:write`) | Yes | Yes | Read only |
| View Unmasked Guest ID (`guests:view_id`) | Yes | Yes | No |
| Bookings Read/Write/Cancel | Yes | Yes | Read only |
| Check-In, Extend, Transfer, Charges, Checkout | Yes | Yes | Read stays only |
| Payments Read & Record (`payments:read`, `payments:write`) | Yes | Yes | Read only |
| Process Refunds (`refunds:write`) | Yes | No | No |
| Invoices Read (`invoices:read`) | Yes | Yes | Yes |
| Issue Credit Notes (`invoices:credit_note`) | Yes | No | No |
| Expenses Read & Write (`expenses:read`, `expenses:write`) | Yes | No | Yes |
| Reports & Export (`reports:read`, `reports:export`) | Yes | No | Yes |
| Property Settings & GST (`settings:write`, `gst:write`) | Yes | No | No |
| Staff Users & Audit Logs (`users:*`, `audit:read`) | Yes | No | No |
| Notifications Read (`notifications:read`) | Yes | Yes | No |
| Notifications Configure & Retry (`notifications:write`, `notifications:retry`) | Yes | No | No |

## Default Seeded Accounts (Development Only)
Change all passwords immediately before deploying to production:
- **Owner / Admin**: `admin@homestay.local` / `Admin@12345`
- **Receptionist**: `reception@homestay.local` / `Staff@12345`
- **Accountant**: `accounts@homestay.local` / `Staff@12345`
