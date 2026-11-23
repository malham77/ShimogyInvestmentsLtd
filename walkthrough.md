# Security Summary

A full security audit and hardening pass was completed across the Express server (`server.ts`), database adapter (`src/db-adapter.ts`), offline/standalone data bridge (`public/js/standalone-db.js`), browser scripts (`public/js/*.js`), Service Worker (`public/sw.js`), and Firestore security rules (`firestore.rules`).

The key security issues resolved include:

1. **Removed Hardcoded Default Admin Password & Enforced First-Run Setup Claim**:
   - Eliminated all hardcoded default administrator passwords (`shimogy123`) from both the server and standalone/local modes.
   - Added `/api/admin/setup-status` and `/api/admin/setup-claim` so the first administrator sets a strong password (>= 8 characters) on initial launch, after which the setup claim endpoint locks out permanently (`403`).
2. **Eliminated Password Hashes & Account Secrets from Public Exports**:
   - Excluded sensitive authentication columns (password hashes, session token versions, and private client/admin records) from generated public SQL backups (`supabase/schema_and_export.sql`) and public API responses (`/api/site-data`).
   - Replaced plaintext password storage with salted cryptographic password hashing (`scrypt` + constant-time `crypto.timingSafeEqual` on the server; salted SHA-256 verification in offline/standalone storage), and enforced session token invalidation (`token_version`) when a client or administrator changes their password.
3. **Authentication, Role Enforcement & Ownership Isolation**:
   - Protected every administrative route (`/api/admin/*`, including PWA push broadcast `/api/admin/pwa/broadcast`, media uploads `/api/admin/upload`, and admin registry management `/api/admin/admins`) behind `requireAdmin` middleware.
   - Protected all client portal routes (`/api/member/me`, `/api/member/change-password`, `/api/member/cycle-exit`, `/api/member/notifications/read`, `/api/member/pwa-test`, and push subscription endpoints) behind verified member authentication (`requireMemberOrAdmin`), scoping ledger queries, cycle exit approvals, and notifications strictly to the authenticated member ID.
   - Configured strict Firestore rules (`firestore.rules`) requiring verified Google Identity / Auth UID/email matching for client records and disallowing unauthenticated writes to member, ledger, and site content collections.
4. **Input Validation, Rate Limiting & Safe URL/XSS Handling**:
   - Enforced allowlists (`ALLOWED_SETTING_KEYS`) on site settings updates and strict `sanitizeUrl` checks across links, social URLs, and uploaded/external image fields—blocking `javascript:`, `vbscript:`, and SVG `data:image/svg` payloads.
   - Validated uploaded media MIME types and enforced a 5 MB upload ceiling on `/api/admin/upload`, plus strict Content Security Policy (`Content-Security-Policy`) headers on server responses and sandboxed `default-src 'none'; sandbox` CSP headers on uploaded `/api/media/*` endpoints.
   - Applied request rate limiting on authentication and public form endpoints and ensured HTML escaping (`escapeHtml`) across dynamic DOM templates.

---

## PoC Verification

All security controls and end-to-end functional workflows are verified by live automated API and asset checks against the running application on port `3000`:

- **Unauthenticated Access Rejection**: Requests to `/api/admin/overview`, `/api/admin/pwa/broadcast`, `/api/admin/admins`, `/api/member/me`, and `/api/member/pwa-test` without a valid bearer token return `401 Unauthorized`.
- **Setup Claim Lockout**: Once an administrator password is configured, `POST /api/admin/setup-claim` returns `403 Forbidden` to prevent account takeover.
- **Role & Ownership Enforcement**: A signed-in client session token cannot access `/api/admin/*` endpoints (`403`), and cycle-exit or notification mutations only operate on records belonging to the authenticated client (`member_id` ownership check).
- **XSS / Unsafe URL Rejection**: Submitting `javascript:alert(1)` or `data:image/svg+xml,...` URLs is stripped by `sanitizeUrl` before storage and rendering across both server and client helpers.
- **Secret-Free Schema Exports**: `supabase/schema_and_export.sql` and `/api/site-data` are verified to contain zero password hashes, tokens, or private credential strings.
- **Compression, Caching & Asset Integrity**: All 13 HTML pages, compressed CSS/JS assets (`Content-Encoding: gzip`), Service Worker (`Cache-Control: no-cache`), Web App Manifest (`pwa-192x192.png?v=2`, `pwa-maskable-512x512.png?v=2`), and local `assets/shimogy/*` media respond with `HTTP 200` and zero residual stale path references.
