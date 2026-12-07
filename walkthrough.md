# Security Summary

A comprehensive security hardening and functional upgrade pass was completed across the Express backend (`server.ts`), database adapter & Postgres RPC layer (`src/db-adapter.ts`), static security headers (`_headers`), offline/cloud bridges (`public/js/standalone-db.js`, `public/js/supabase-bridge.js`), browser scripts (`public/js/*.js` & `js/*.js`), and portals (`admin.html`, `dashboard.html`, and public product pages).

The key upgrades and security controls verified include:

1. **Auto-Detected Functional Staff Login & Strict Department Isolation**:
   - Removed manual department dropdown selection from Admin/Staff login (`admin.html`, `public/js/admin.js`); `/api/admin/login` and `/api/admin/google-login` automatically resolve the authenticated staff role directly from `admin_users.role` in the database.
   - Enforced strict per-department isolation (`requireStaffRole`) and response field scoping across all staff endpoints (`/api/admin/overview`, `/api/staff/dashboard`, `/api/staff/receipts/*`, `/api/staff/reports/export`), preventing Tech & Marketing (`tech_market`) from viewing client/financial/ledger/audit records and blocking Finance (`finance`) from audit exports and admin configuration.
   - Deleted administrator/staff accounts are permanently purged with immediate session invalidation (`token_version` / session revocation).

2. **Client Self-Signup (Password + Confirm, Full Details, Google Sign-Up) & Admin Feedback**:
   - Added full client registration (`#memberSignupForm` -> `POST /api/public/client-signup`) with Full Legal Name, Phone, Email, Residential Location, Primary Product, optional NIN/Occupation, Suggested Password + Confirm Password, Terms/18+ verification, plus Google Sign-Up (`#googleMemberSignupBtn` -> `POST /api/member/google-signup`) and live status lookup (`#signupStatusForm` -> `GET /api/public/signup-status`).
   - All client registrations route directly to the Admin **Open Member Account** queue (`account_applications`) with Admin feedback (`review_feedback`) surfaced to pending/declined applicants; credentials are stored hashed (`scrypt` + PG SHA-256) and copied on account activation.

3. **Client Deposit Funds Workflow & Removal of Public WhatsApp Redirects**:
   - Added **Deposit Funds** controls and `#depositModal` (`POST /api/member/deposit`) in the Client Portal (`dashboard.html`, `public/js/dashboard.js`) posting as `PENDING` (`ledger_impact: 'NONE'`) until Manager Approval and Finance Execution credit `members.balance` and issue an official `SHM-R-...` receipt.
   - Removed automatic WhatsApp redirects from enquiries, savings, cycles, investments, and loans (`site.js`, `investments.html`, `cycles.html`, `savings.html`, `loans.html`), routing all submissions directly to the Admin Dashboard.

4. **Real-Time Group Chat, Direct Client-Admin Chat & Downloadable Audit Logs**:
   - Fixed RLS/auth alignment and real-time updates for both Staff Group Chat and Client-to-Admin Direct Chat with live edit/delete support and `(Modified)` indicators.
   - Added **Download Audit CSV** (formula-injection-neutralized) and **Download Audit JSON** controls (`GET /api/staff/reports/export?type=audit`) strictly limited to Manager and MD/Admin roles.

5. **Production Security Hardening (HTTPS, CSRF, Cookies, Rate Limits, Reset Expiry, 3 MB Uploads & Debug Off)**:
   - **Production Mode & Debug Off**: Disabled `x-powered-by`, forced `app.set('env', 'production')`, and sanitized global/JSON parse error handlers so stack traces never leak.
   - **Force HTTPS & HSTS**: Enforced `301` HTTPS redirection on non-local hosts (`FORCE_HTTPS`), paired with `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload` (`server.ts` & `_headers`).
   - **CSRF Protection & Origin Validation**: Issued double-submit CSRF cookie (`shimogy_csrf`) and `GET /api/csrf-token`, validated `Origin`/`Referer` and `X-CSRF-Token` across state-changing `/api/*` requests (`site.js` `apiFetch` & server middleware).
   - **Hardened Session Cookies**: Set `shimogy_session` with `HttpOnly`, `SameSite=Lax` (local HTTP) or `SameSite=None; Secure; Partitioned` (HTTPS).
   - **Rate Limiting, Account Lockout & Expiring Password Resets**: Added 5-attempt login lockout (`429`) alongside sliding-window rate limiters, and enforced 15-minute expiration + single-use invalidation on password reset recovery codes and `resetToken` links.
   - **Strict 3 MB File Upload Limit**: Enforced `<= 3 MB` decoded payload limits and image magic-byte validation on both server (`/api/admin/upload`) and client upload handlers (`public/js/admin.js`, `supabase-bridge.js`, `standalone-db.js`).

---

## PoC Verification

All 15 automated end-to-end and security verification checks passed against a clean isolated production-mode server (`NODE_ENV=production FORCE_HTTPS=true`):

1. **Isolated Server Health**: Verified `/api/health` returns healthy status with database initialization.
2. **CSRF Cookie Emission**: Verified `GET /api/csrf-token` emits a single consistent `shimogy_csrf` cookie header.
3. **Force HTTPS & HSTS**: Verified external `X-Forwarded-Proto: http` returns `301 Moved Permanently` to `https://` and HTTPS responses include `Strict-Transport-Security` with `preload` and no `X-Powered-By` header.
4. **Production Error Sanitization**: Verified malformed JSON returns `400` JSON with zero `SyntaxError` stack trace disclosure.
5. **CSRF & Cross-Origin Rejection**: Verified state-changing requests with missing `X-CSRF-Token` or cross-site `Origin` are rejected with `403`.
6. **Auto-Detected Staff Login & Session Cookies**: Verified all staff accounts (`admin`, `operations`, `manager`, `finance`, `tech_market`) resolve roles from DB without dropdown input, with `HttpOnly; SameSite=None; Secure; Partitioned` flags over HTTPS.
7. **Strict Department RBAC**: Verified `tech_market` receives zero financial/member rows and `403` on `/api/staff/receipts/*` & `/api/staff/reports/export?type=audit`, while `finance` receives `403` on `/api/admin/overview` & audit exports.
8. **Admin Lifecycle Management**: Verified creating, editing, and permanently deleting a staff account (`401` on subsequent sign-in attempts).
9. **3 MB Upload Cap**: Verified image uploads exceeding `3 MB` return `400 Bad Request`.
10. **Client Self-Signup & Approval Flow**: Verified password mismatch rejection (`400`), pre-approval login denial (`403 { pendingApproval: true }`), Manager feedback persistence (`GET /api/public/signup-status`), Ops activation, and client login (`200`).
11. **Client Deposit Ledger Flow**: Verified `POST /api/member/deposit` leaves balance unchanged (`ledger_impact: NONE`), then Manager approval + Finance execution credits `members.balance` (`0 -> 50000`) and issues an official receipt.
12. **Real-Time Group & Direct Chats**: Verified Staff Group Chat and Client Direct Chat creation, edit (`is_edited = 1`), and delete (`is_deleted = 1`) synchronization.
13. **Downloadable Audit Logs**: Verified CSV export contains `CLIENT_SELF_SIGNUP_SUBMITTED`, neutralizes leading spreadsheet formula characters (`=`), and JSON export returns structured audit rows.
14. **No WhatsApp Redirects & Auth Isolation**: Verified public enquiries store directly to dashboard records without WhatsApp links, and unauthenticated `/api/member/me` requests return `401`.
15. **Reset Expiry & Login Lockout**: Verified invalid/expired reset tokens return `400` and 5+ failed login attempts trigger `429` account lockout.
