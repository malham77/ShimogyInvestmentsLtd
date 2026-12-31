import 'dotenv/config';
import compression from 'compression';
import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { WebSocketServer, WebSocket } from 'ws';
import type WebPushType from 'web-push';

const require = createRequire(import.meta.url);
const webpush = require('web-push') as typeof WebPushType;
import {
  DatabaseManager,
  SUPABASE_ANON_KEY,
  SUPABASE_URL,
  computeLoanReturnDate,
  computeReturnsDate,
  hashPassword,
  hashPgPassword,
  normalizePhone,
  normalizeSavingsStatus,
  nowTimestampISO,
  sanitizeUrl,
  todayISO,
  verifyPassword,
  writeStaticSupabaseSchemaFile
} from './src/db-adapter.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const UPLOADS_DIR = path.resolve(__dirname, 'public', 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const db = new DatabaseManager();

const app = express();
app.set('env', 'production');
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(compression());
app.use(express.json({
  limit: '5mb',
  verify: (req: any, _res, buf) => {
    if (req.originalUrl && String(req.originalUrl).startsWith('/api/webhooks/whatsapp')) {
      req.rawBody = Buffer.from(buf);
    }
  }
}));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

function parseCookies(req: Request): Record<string, string> {
  const raw = String(req.headers.cookie || '');
  const out: Record<string, string> = {};
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const xfProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || xfProto === 'https';
}

function setSessionCookie(req: Request, res: Response, token: string) {
  const https = isHttpsRequest(req);
  const parts = [
    `shimogy_session=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'Max-Age=604800',
    https ? 'SameSite=None' : 'SameSite=Lax'
  ];
  if (https) {
    parts.push('Secure', 'Partitioned');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response) {
  const https = isHttpsRequest(req);
  const parts = [
    'shimogy_session=',
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    https ? 'SameSite=None' : 'SameSite=Lax'
  ];
  if (https) {
    parts.push('Secure', 'Partitioned');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function ensureCsrfCookie(req: Request, res: Response): string {
  if (typeof res.locals._shimogyCsrfToken === 'string' && res.locals._shimogyCsrfToken) {
    return res.locals._shimogyCsrfToken;
  }
  const cookies = parseCookies(req);
  let csrfToken = String(cookies.shimogy_csrf || '').trim();
  if (!/^[a-f0-9]{32,64}$/i.test(csrfToken)) {
    csrfToken = crypto.randomBytes(24).toString('hex');
    const https = isHttpsRequest(req);
    const parts = [
      `shimogy_csrf=${encodeURIComponent(csrfToken)}`,
      'Path=/',
      'Max-Age=604800',
      https ? 'SameSite=None' : 'SameSite=Lax'
    ];
    if (https) {
      parts.push('Secure', 'Partitioned');
    }
    res.append('Set-Cookie', parts.join('; '));
  }
  res.locals._shimogyCsrfToken = csrfToken;
  return csrfToken;
}

const EXPLICIT_FORCE_HTTPS = String(process.env.FORCE_HTTPS || '').toLowerCase() === 'true';

function isLocalOrLanHost(rawHostname: string): boolean {
  const host = String(rawHostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }
  if (/^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) {
    return true;
  }
  const m172 = host.match(/^172\.(\d+)\./);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

// Enforce HTTPS redirect on external HTTP traffic behind HTTPS proxies or when FORCE_HTTPS=true (never break localhost or LAN HTTP devices)
app.use((req, res, next) => {
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const hostname = rawHost.replace(/:\d+$/, '').toLowerCase();
  const isLocalHost = isLocalOrLanHost(hostname);
  const xfProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const https = isHttpsRequest(req);
  if (!https && !isLocalHost && req.path !== '/api/health' && (xfProto === 'http' || EXPLICIT_FORCE_HTTPS)) {
    const safeHost = rawHost.replace(/[^a-zA-Z0-9.:_\-[\]]/g, '');
    if (safeHost) {
      res.redirect(301, `https://${safeHost}${req.originalUrl || '/'}`);
      return;
    }
  }
  next();
});

// Security Headers (compatible with iframe preview, Google Auth popups, Supabase REST, external images & Leaflet)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  if (isHttpsRequest(req)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }
  if (req.method === 'GET' && !/\.(?:jpg|jpeg|png|webp|gif|svg|ico|css|js|map)$/i.test(req.path)) {
    ensureCsrfCookie(req, res);
  }
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://unpkg.com https://apis.google.com https://www.gstatic.com https://*.firebaseapp.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob: https: http:",
      "connect-src 'self' ws: wss: https://*.supabase.co https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com https://*.tile.openstreetmap.org",
      "frame-src 'self' https://accounts.google.com https://*.firebaseapp.com https://*.google.com",
      "object-src 'none'",
      "base-uri 'self'"
    ].join('; ')
  );
  if (
    req.path.startsWith('/api/') &&
    !req.path.startsWith('/api/media/') &&
    req.path !== '/api/site-data' &&
    req.path !== '/api/site-data/meta' &&
    req.path !== '/api/public-config'
  ) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  } else if (req.path === '/sw.js' || req.path === '/manifest.webmanifest') {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  } else if (/\.(?:jpg|jpeg|png|webp|gif|svg|ico)$/i.test(req.path)) {
    res.setHeader('Cache-Control', 'public, max-age=86400');
  } else if (/\.(?:css|js)$/i.test(req.path)) {
    res.setHeader('Cache-Control', IS_PROD ? 'public, max-age=3600' : 'no-cache');
  }
  next();
});

app.use((req, res, next) => {
  const m = req.method.toUpperCase();
  if (
    m !== 'GET' &&
    m !== 'HEAD' &&
    m !== 'OPTIONS' &&
    (req.path.startsWith('/api/admin/') ||
      req.path.startsWith('/api/staff/services') ||
      req.path === '/api/staff/limits' ||
      req.path.startsWith('/api/requests'))
  ) {
    res.on('finish', () => {
      if (res.statusCode < 400) {
        invalidateSiteDataCache();
      }
    });
  }
  next();
});

// CSRF Protection on state-changing API routes (same-origin + double-submit token for cookie-bearing requests)
app.use('/api', (req, res, next) => {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }
  if (req.path === '/pwa/subscribe' || req.path === '/pwa/unsubscribe' || req.path === '/webhooks/whatsapp') {
    next();
    return;
  }
  const normHostPort = (h: string) => h.split(',')[0].trim().toLowerCase().replace(/:(80|443)$/, '');
  const reqHosts = new Set(
    [normHostPort(String(req.headers['x-forwarded-host'] || '')), normHostPort(String(req.headers.host || ''))].filter(Boolean)
  );
  const originHeader = String(req.headers.origin || '').trim();
  const refererHeader = String(req.headers.referer || '').trim();
  if (originHeader) {
    try {
      const originHost = normHostPort(new URL(originHeader).host);
      if (reqHosts.size > 0 && !reqHosts.has(originHost)) {
        res.status(403).json({ error: 'CSRF validation failed: cross-origin request rejected.' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'CSRF validation failed: invalid origin header.' });
      return;
    }
  } else if (refererHeader) {
    try {
      const refHost = normHostPort(new URL(refererHeader).host);
      if (reqHosts.size > 0 && !reqHosts.has(refHost)) {
        res.status(403).json({ error: 'CSRF validation failed: cross-site referer rejected.' });
        return;
      }
    } catch {
      res.status(403).json({ error: 'CSRF validation failed: invalid referer header.' });
      return;
    }
  }

  const cookies = parseCookies(req);
  if (cookies.shimogy_session || cookies.shimogy_csrf) {
    const cookieToken = String(cookies.shimogy_csrf || '').trim();
    const headerToken = String(req.headers['x-csrf-token'] || '').trim();
    if (!cookieToken || !headerToken || !timingSafeStringEqual(headerToken, cookieToken)) {
      res.status(403).json({ error: 'CSRF token missing or invalid. Please refresh the page and try again.' });
      return;
    }
  }
  next();
});

// In-memory sliding-window rate limiter + per-account failed login lockout
const rateBuckets = new Map<string, number[]>();
function createRateLimiter(bucketName: string, maxHits: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    const ip = forwarded || req.ip || 'unknown';
    const key = `${bucketName}:${ip}`;
    const now = Date.now();
    const recent = (rateBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxHits) {
      res.status(429).json({ error: 'Too many requests. Please wait a minute before trying again.' });
      return;
    }
    recent.push(now);
    rateBuckets.set(key, recent);
    if (rateBuckets.size > 4000) {
      const oldestKey = rateBuckets.keys().next().value;
      if (oldestKey) rateBuckets.delete(oldestKey);
    }
    next();
  };
}

const failedLoginAttempts = new Map<string, { count: number; lockUntil: number }>();
function checkLoginLockout(key: string): number {
  const cleanKey = String(key || '').trim().toLowerCase();
  if (!cleanKey) return 0;
  const entry = failedLoginAttempts.get(cleanKey);
  if (!entry) return 0;
  if (Date.now() < entry.lockUntil) {
    return Math.max(1, Math.ceil((entry.lockUntil - Date.now()) / 1000));
  }
  if (entry.lockUntil > 0 && Date.now() >= entry.lockUntil) {
    failedLoginAttempts.delete(cleanKey);
  }
  return 0;
}
function recordFailedLogin(key: string): number {
  const cleanKey = String(key || '').trim().toLowerCase();
  if (!cleanKey) return 0;
  const entry = failedLoginAttempts.get(cleanKey) || { count: 0, lockUntil: 0 };
  entry.count += 1;
  if (entry.count >= 3) {
    entry.lockUntil = Date.now() + 15 * 60 * 1000;
  }
  failedLoginAttempts.set(cleanKey, entry);
  if (failedLoginAttempts.size > 4000) {
    const oldest = failedLoginAttempts.keys().next().value;
    if (oldest) failedLoginAttempts.delete(oldest);
  }
  return entry.count;
}
function clearFailedLogin(key: string) {
  const cleanKey = String(key || '').trim().toLowerCase();
  if (cleanKey) failedLoginAttempts.delete(cleanKey);
}

async function createSystemAlert(opts: {
  alertType: string;
  severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  scope?: 'staff' | 'client';
  actorType?: 'staff' | 'member' | 'public' | 'system';
  actorId?: number | null;
  actorName?: string;
  actorIdentifier?: string;
  actorRole?: string;
  title: string;
  details: string;
}) {
  try {
    const alertCode = `ALT-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    await db.run(
      `INSERT INTO system_alerts (alert_code, alert_type, severity, scope, actor_type, actor_id, actor_name, actor_identifier, actor_role, title, details, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)`,
      [
        alertCode,
        String(opts.alertType || 'SECURITY').slice(0, 60),
        opts.severity || 'HIGH',
        opts.scope || 'staff',
        opts.actorType || 'system',
        opts.actorId ?? null,
        String(opts.actorName || '').slice(0, 140),
        String(opts.actorIdentifier || '').slice(0, 160),
        String(opts.actorRole || '').slice(0, 60),
        String(opts.title || 'Security Alert').slice(0, 200),
        String(opts.details || '').slice(0, 1200),
        nowTimestampISO()
      ]
    );
  } catch (err: any) {
    console.warn('Alert write failed:', err?.message || err);
  }
}

async function handleStaffUnauthorizedAttempt(
  session: { user_id: number; role: string; identifier?: string; staff_name?: string },
  title: string,
  details: string
): Promise<{ disabled: boolean; attempts: number }> {
  const userId = Number(session.user_id || 0);
  if (!userId) return { disabled: false, attempts: 1 };
  let attempts = 1;
  let disabled = false;
  try {
    const row = await db.get<{ unauth_attempts?: number; is_active?: number }>(
      'SELECT unauth_attempts, is_active FROM admin_users WHERE id = ?',
      [userId]
    );
    attempts = Number(row?.unauth_attempts || 0) + 1;
    disabled = attempts >= 3;
    if (disabled) {
      await db.run(
        'UPDATE admin_users SET unauth_attempts = ?, is_active = 0, is_locked = 1, locked_at = ? WHERE id = ?',
        [attempts, nowTimestampISO(), userId]
      );
      await db.run("DELETE FROM auth_sessions WHERE user_id = ? AND role <> 'member'", [userId]);
    } else {
      await db.run('UPDATE admin_users SET unauth_attempts = ? WHERE id = ?', [attempts, userId]);
    }
  } catch {}
  await createSystemAlert({
    alertType: 'UNAUTHORIZED_ACCESS',
    severity: disabled ? 'CRITICAL' : 'HIGH',
    scope: 'staff',
    actorType: 'staff',
    actorId: userId,
    actorName: String(session.staff_name || session.identifier || 'Staff'),
    actorIdentifier: String(session.identifier || ''),
    actorRole: String(session.role || ''),
    title: disabled ? `Staff Disabled (3 Unauthorized Attempts): ${title}` : `Unauthorized Access Attempt (${attempts}/3): ${title}`,
    details
  });
  return { disabled, attempts };
}

function normalizeFullName(name: string): string {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function formatRoleTitle(role: string): string {
  const r = String(role || '').trim().toLowerCase();
  if (r === 'operations') return 'Operations';
  if (r === 'finance') return 'Finance';
  if (r === 'manager') return 'Manager';
  if (r === 'tech_market') return 'Tech & Marketing';
  if (r === 'md_board' || r === 'admin') return 'MD & Board';
  return 'Support';
}

function computeLoanScheduleMetrics(loan: Record<string, any>) {
  const principal = Math.max(0, Math.round(Number(loan.amount || 0)));
  const durStr = String(loan.duration || '30 days').toLowerCase();
  let months = 1;
  if (durStr.includes('month')) {
    const m = durStr.match(/(\d+)/);
    months = Math.max(1, Number(m ? m[1] : 1));
  } else {
    const m = durStr.match(/(\d+)/);
    const days = Math.max(1, Number(m ? m[1] : 30));
    months = Math.max(1, Math.round(days / 30));
  }
  const fixedTotalRepayable = Math.round(principal * 1.2); // 20% fixed interest across the loan term
  const totalInstallments = Math.max(1, Number(loan.total_installments || months));
  const installmentAmount = Number(loan.installment_amount || 0) > 0
    ? Math.round(Number(loan.installment_amount))
    : Math.ceil(fixedTotalRepayable / totalInstallments);
  const amountRepaid = Math.max(0, Math.round(Number(loan.amount_repaid || 0)));
  const paidInstallments = installmentAmount > 0 ? Math.floor(amountRepaid / installmentAmount) : 0;
  const installmentNumber = Math.min(totalInstallments, Math.max(1, Number(loan.installment_number || (paidInstallments + 1))));

  const reqDateStr = String(loan.request_date || todayISO()).slice(0, 10);
  const baseDate = new Date(`${reqDateStr}T00:00:00Z`);
  let penaltyAmount = Math.max(0, Math.round(Number(loan.penalty_amount || 0)));
  let isDefaulted = String(loan.status || '').toLowerCase() === 'defaulted';
  const curStatus = String(loan.status || '').toLowerCase();
  if (!Number.isNaN(baseDate.getTime()) && !['repaid', 'paid', 'closed', 'rejected'].includes(curStatus)) {
    const firstDue = new Date(baseDate.getTime() + installmentNumber * 30 * 86400000);
    const secondDue = new Date(baseDate.getTime() + (paidInstallments + 2) * 30 * 86400000);
    const nowMs = Date.now();
    if (nowMs > firstDue.getTime() && amountRepaid < fixedTotalRepayable) {
      const daysLate = Math.floor((nowMs - firstDue.getTime()) / 86400000);
      const computedPenalty = Math.round(installmentAmount * 0.005 * daysLate); // 0.5% per day late penalty
      if (computedPenalty > penaltyAmount) penaltyAmount = computedPenalty;
    }
    if (nowMs > secondDue.getTime() && amountRepaid < (paidInstallments + 1) * installmentAmount) {
      isDefaulted = true;
    }
  }
  const remainingBalance = Math.max(0, fixedTotalRepayable + penaltyAmount - amountRepaid);
  return {
    ...loan,
    interest_rate: '20% Fixed',
    total_repayable: fixedTotalRepayable,
    installment_number: installmentNumber,
    total_installments: totalInstallments,
    installment_amount: installmentAmount,
    penalty_amount: penaltyAmount,
    amount_repaid: amountRepaid,
    remaining_balance: remainingBalance,
    status: isDefaulted ? 'defaulted' : loan.status,
    is_defaulted: isDefaulted
  };
}

const DEFAULT_WA_PHONE_NUMBER_ID = '1615628048291634';
const DEFAULT_WA_WABA_ID = '246591777551228';

function getMetaWhatsappConfig() {
  const phoneNumberId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || DEFAULT_WA_PHONE_NUMBER_ID).trim();
  const wabaId = String(process.env.WHATSAPP_WABA_ID || DEFAULT_WA_WABA_ID).trim();
  const accessToken = String(process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
  const explicitUrl = String(process.env.WHATSAPP_API_URL || '').trim();
  const apiUrl = explicitUrl || (phoneNumberId ? `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages` : '');
  const verifyToken = String(process.env.WHATSAPP_VERIFY_TOKEN || '').trim();
  const appSecret = String(process.env.WHATSAPP_APP_SECRET || '').trim();
  return {
    phoneNumberId,
    wabaId,
    accessToken,
    apiUrl,
    verifyToken,
    appSecret,
    configured: Boolean(apiUrl && accessToken),
    utilityTemplate: String(process.env.WHATSAPP_UTILITY_TEMPLATE_NAME || '').trim(),
    authTemplate: String(process.env.WHATSAPP_AUTH_TEMPLATE_NAME || '').trim(),
    templateLang: String(process.env.WHATSAPP_TEMPLATE_LANG || 'en').trim()
  };
}

function getMetaWhatsappCategory(category: string): 'authentication' | 'utility' {
  const cat = String(category || '').toLowerCase();
  if (/otp|auth|verif|password|security_alert|login/.test(cat)) {
    return 'authentication';
  }
  return 'utility';
}

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function toUgandaIntlPhone(phone: string): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('256') && digits.length >= 12) return digits;
  if (digits.startsWith('0') && digits.length === 10) return '256' + digits.slice(1);
  if (digits.length === 9 && digits.startsWith('7')) return '256' + digits;
  return digits;
}

async function sendEgoSmsText(phone: string, message: string): Promise<{ sent: boolean; provider: string; error?: string }> {
  const username = String(process.env.EGOSMS_USERNAME || '').trim();
  const password = String(process.env.EGOSMS_PASSWORD || '').trim();
  const senderId = String(process.env.EGOSMS_SENDER_ID || 'SHIMOGY').trim();
  if (!username || !password) {
    return { sent: false, provider: 'egosms_unconfigured', error: 'SMS verification is temporarily unavailable. Please try again shortly.' };
  }
  try {
    const intlPhone = toUgandaIntlPhone(phone);
    if (!intlPhone || intlPhone.length < 11) {
      return { sent: false, provider: 'egosms', error: 'Invalid phone number format.' };
    }
    const resp = await fetch('https://www.egosms.co/api/v1/json/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        method: 'SendSms',
        userdata: { username, password },
        msgdata: [{ number: intlPhone, message: String(message || '').slice(0, 640), senderid: senderId, priority: '0' }]
      }),
      signal: AbortSignal.timeout(12000)
    });
    const text = await resp.text();
    let failed = !resp.ok;
    let detail = text.slice(0, 180);
    try {
      const parsed = JSON.parse(text);
      const statusStr = String(parsed?.Status || parsed?.status || '').toLowerCase();
      if (parsed?.Message || parsed?.message) {
        detail = String(parsed.Message || parsed.message).slice(0, 180);
      }
      if (statusStr && statusStr !== 'ok' && statusStr !== 'success' && statusStr !== 'sent') {
        failed = true;
      }
    } catch {
      if (!failed && /error|invalid|fail|insufficient|unauthorized/i.test(text) && !/ok|success|sent/i.test(text)) {
        failed = true;
      }
    }
    if (failed) {
      console.warn(`[EgoSMS] HTTP ${resp.status} to ${intlPhone}: ${detail}`);
      return { sent: false, provider: 'egosms', error: detail };
    }
    return { sent: true, provider: 'egosms' };
  } catch (err: any) {
    const detail = String(err?.message || err).slice(0, 180);
    console.warn(`[EgoSMS] Request error: ${detail}`);
    return { sent: false, provider: 'egosms', error: detail };
  }
}

async function sendEgoSmsOtp(phone: string, code: string): Promise<{ sent: boolean; provider: string; error?: string }> {
  const msg = `SHIMOGY Investment Group: Your verification code is ${code}. Valid for 10 minutes. Do not share this code.`;
  return sendEgoSmsText(phone, msg);
}

async function sendOneSignalNotification(opts: {
  title: string;
  body: string;
  url?: string;
  externalUserIds?: string[];
}): Promise<{ sent: boolean; provider: string; error?: string }> {
  const appId = String(process.env.ONESIGNAL_APP_ID || '').trim();
  const restKey = String(process.env.ONESIGNAL_REST_API_KEY || '').trim();
  if (!appId || !restKey) {
    return { sent: false, provider: 'onesignal_unconfigured' };
  }
  try {
    const payload: Record<string, any> = {
      app_id: appId,
      headings: { en: String(opts.title || 'SHIMOGY Investment Group').slice(0, 120) },
      contents: { en: String(opts.body || '').slice(0, 260) },
      url: opts.url || undefined
    };
    if (opts.externalUserIds && opts.externalUserIds.length > 0) {
      payload.include_aliases = { external_id: opts.externalUserIds };
      payload.target_channel = 'push';
    } else {
      payload.included_segments = ['Subscribed Users'];
    }
    const resp = await fetch('https://api.onesignal.com/notifications', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Key ${restKey}`
      },
      body: JSON.stringify(payload)
    });
    if (!resp.ok) {
      const txt = await resp.text();
      return { sent: false, provider: 'onesignal', error: txt.slice(0, 180) };
    }
    return { sent: true, provider: 'onesignal' };
  } catch (err: any) {
    return { sent: false, provider: 'onesignal', error: String(err?.message || err).slice(0, 180) };
  }
}

const loginLimiter = createRateLimiter('login', 15, 5 * 60 * 1000);
const submitLimiter = createRateLimiter('submit', 25, 10 * 60 * 1000);
const signupLimiter = createRateLimiter('signup', 10, 15 * 60 * 1000);
const passwordLimiter = createRateLimiter('password', 12, 10 * 60 * 1000);

function toNonNegativeNumber(val: unknown, fallback = 0): number | null {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n);
}

function parsePositiveId(raw: unknown): number | null {
  const s = String(raw ?? '').trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

const ALLOWED_SETTING_KEYS = new Set([
  'company_name',
  'short_name',
  'slogan',
  'registration_info',
  'phone_primary',
  'phone_secondary',
  'whatsapp_number',
  'email',
  'address',
  'working_hours',
  'social_facebook',
  'social_tiktok',
  'social_youtube',
  'social_instagram',
  'logo_url',
  'about_mission',
  'about_vision',
  'about_story',
  'stats_members',
  'stats_capital',
  'stats_years',
  'stats_hours',
  'risk_disclosure',
  'age_consent_policy',
  'quick_updates_ticker',
  'finance_simple_tx_limit',
  'manager_expense_limit'
]);

const TECH_MARKET_ALLOWED_SETTINGS = new Set([
  'about_mission',
  'about_vision',
  'about_story',
  'stats_members',
  'stats_capital',
  'stats_years',
  'stats_hours',
  'risk_disclosure',
  'age_consent_policy',
  'quick_updates_ticker'
]);

const OPERATIONS_TEAM_KEYS = ['smart_loans', 'savings', 'investments', 'advisory', 'smart_cycles'] as const;
const INTERNAL_EXPENSE_CATEGORIES = [
  'Salary',
  'Allowance',
  'Utilities',
  'Bonuses and Commission',
  'Tax',
  'Facilitations',
  'Deductions'
] as const;

function deriveServiceTeam(serviceCode?: unknown, txType?: unknown, explicitTeam?: unknown): string {
  const exp = String(explicitTeam || '').trim().toLowerCase();
  if ((OPERATIONS_TEAM_KEYS as readonly string[]).includes(exp)) return exp;
  const combined = `${String(serviceCode || '')} ${String(txType || '')}`.toLowerCase();
  if (combined.includes('loan')) return 'smart_loans';
  if (combined.includes('invest')) return 'investments';
  if (combined.includes('cycle')) return 'smart_cycles';
  if (combined.includes('advis') || combined.includes('consult') || combined.includes('partner') || combined.includes('fee')) {
    return 'advisory';
  }
  return 'savings';
}

function escapeHtmlStr(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeSpreadsheetText(val: unknown): string {
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    s = "'" + s;
  }
  return s;
}

async function getGovernanceLimits(): Promise<{ finance_simple_tx_limit: number; manager_expense_limit: number }> {
  const rows = await db.all<{ key: string; value: string }>(
    "SELECT key, value FROM site_settings WHERE key IN ('finance_simple_tx_limit', 'manager_expense_limit')"
  );
  let simpleLimit = 1000000;
  let expenseLimit = 1000000;
  for (const r of rows) {
    const num = Math.round(Number(r.value));
    if (r.key === 'finance_simple_tx_limit' && Number.isFinite(num) && num >= 0) simpleLimit = num;
    if (r.key === 'manager_expense_limit' && Number.isFinite(num) && num >= 0) expenseLimit = num;
  }
  return { finance_simple_tx_limit: simpleLimit, manager_expense_limit: expenseLimit };
}

const ALLOWED_MEDIA_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function hasValidImageMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (!buf || buf.length < 4 || buf.length > 3 * 1024 * 1024) return false;
  if (mimeType === 'image/png') {
    return buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/gif') {
    return buf.subarray(0, 4).toString('ascii') === 'GIF8';
  }
  if (mimeType === 'image/webp') {
    return buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '::1' ||
    host === '0:0:0:0:0:0:0:1' ||
    host.startsWith('fe80:') ||
    host.startsWith('fc') ||
    host.startsWith('fd')
  ) {
    return true;
  }
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return true;
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    const c = Number(ipv4Match[3]);
    const d = Number(ipv4Match[4]);
    if ([a, b, c, d].some((n) => n > 255)) return true;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

function isValidPushEndpoint(raw: string): boolean {
  if (!raw || raw.length > 1000) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    if (isPrivateOrLocalHostname(u.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

function sanitizeSameOriginPath(rawUrl: string, fallback = './updates.html'): string {
  const clean = String(rawUrl || '').trim();
  if (!clean) return fallback;
  try {
    const parsed = new URL(clean, 'https://shimogy.local');
    if (parsed.origin !== 'https://shimogy.local') return fallback;
    const rel = '.' + parsed.pathname + parsed.search + parsed.hash;
    return rel;
  } catch {
    return fallback;
  }
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function verifyMemberPassword(rawPass: string, member: Record<string, any> | null | undefined): Promise<boolean> {
  if (!rawPass || !member) return false;
  if (verifyPassword(rawPass, String(member.password_hash || '')) || verifyPassword(rawPass, String(member.pg_pass_hash || ''))) {
    return true;
  }
  if (
    db.mode === 'postgres' &&
    (String(member.pg_pass_hash || '').startsWith('$2') || String(member.password_hash || '').startsWith('$2'))
  ) {
    const r = await db.get<{ ok: boolean }>('SELECT public.shimogy_verify_pg_pass(?, ?, ?) AS ok', [
      rawPass,
      String(member.pg_pass_hash || ''),
      String(member.password_hash || '')
    ]);
    return Boolean(r && r.ok);
  }
  return false;
}

async function getAdminSetupStatus(): Promise<{ setupRequired: boolean; emails: string[] }> {
  const envPass = String(process.env.ADMIN_PASSWORD || '').trim();
  if (envPass && envPass !== 'CHANGE_ME_ON_DEPLOY') {
    return { setupRequired: false, emails: [] };
  }
  const admins = await db.all<{ email: string; password_hash: string }>(
    'SELECT email, password_hash FROM admin_users ORDER BY id ASC'
  );
  const hasClaimedLocalPass = admins.some((a) => {
    const h = String(a.password_hash || '');
    return Boolean(h && !h.startsWith('unclaimed:') && h !== 'supabase_auth');
  });
  if (hasClaimedLocalPass || admins.length === 0) {
    return { setupRequired: false, emails: [] };
  }
  return {
    setupRequired: true,
    emails: admins.map((a) => String(a.email || '').trim().toLowerCase()).filter(Boolean)
  };
}

interface AuthenticatedRequest extends Request {
  authSession?: {
    token: string;
    role: string;
    user_id: number;
    identifier: string;
    staff_name?: string;
    approval_limit?: number;
  };
}

function asyncHandler(fn: (req: AuthenticatedRequest, res: Response, next: NextFunction) => Promise<void>) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch((err: any) => {
      console.error('API route error:', err);
      if (!res.headersSent) {
        const code = String(err?.code || '');
        const msg = String(err?.message || '');
        if (code === '23505' || /unique constraint|duplicate key/i.test(msg)) {
          res.status(409).json({ error: 'A record with that unique value already exists.' });
          return;
        }
        if (code === '22P02' || /invalid input syntax/i.test(msg)) {
          res.status(400).json({ error: 'One or more numeric or date values are invalid.' });
          return;
        }
        if (
          code === 'ECONNRESET' ||
          code === 'ETIMEDOUT' ||
          code === '57P01' ||
          code === '08006' ||
          code === '08003' ||
          /connection terminated|timeout|socket hang up/i.test(msg)
        ) {
          res.status(503).json({ error: 'Database connection was briefly interrupted. Please try again.' });
          return;
        }
        res.status(500).json({ error: 'Unable to process request right now. Please try again.' });
      }
    });
  };
}

const STAFF_ROLES = new Set(['operations', 'manager', 'finance', 'tech_market', 'md_board', 'admin']);

function isMdOrAdmin(role: string): boolean {
  const r = String(role || '').toLowerCase();
  return r === 'admin' || r === 'md_board';
}

function normalizeDepartmentKey(role: string): string {
  const r = String(role || '').trim().toLowerCase();
  if (r === 'admin' || r === 'md_board' || r === 'md' || r === 'board') return 'md_board';
  if (r === 'tech' || r === 'marketing' || r === 'tech_market' || r === 'tech_marketing') return 'tech_market';
  if (r === 'ops' || r === 'teller' || r === 'operations') return 'operations';
  return r;
}

async function logAuditEvent(
  actor: { id?: number; name?: string; role?: string } | null | undefined,
  action: string,
  entityType: string,
  entityId: string | number,
  reason = '',
  metadata: Record<string, unknown> = {},
  runner?: { run: (sql: string, params?: unknown[]) => Promise<any> }
) {
  try {
    const code = `AUD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const target = runner || db;
    await target.run(
      `INSERT INTO audit_events (event_code, actor_id, actor_name, actor_role, action, entity_type, entity_id, reason, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        code,
        Number(actor?.id || 0),
        String(actor?.name || 'System').slice(0, 120),
        String(actor?.role || 'system').slice(0, 40),
        String(action || 'EVENT').slice(0, 80),
        String(entityType || 'system').slice(0, 80),
        String(entityId ?? '').slice(0, 120),
        String(reason || '').slice(0, 500),
        JSON.stringify(metadata || {}).slice(0, 4000),
        nowTimestampISO()
      ]
    );
  } catch (err) {
    console.warn('Audit log write warning:', err);
  }
}

const ALLOWED_STAFF_CHAT_CHANNELS = new Set(['general', 'operations', 'manager', 'finance', 'tech_market', 'leadership']);

function isStaffChannelAllowed(role: string, channel: string): boolean {
  const ch = String(channel || '').trim().toLowerCase();
  if (!ALLOWED_STAFF_CHAT_CHANNELS.has(ch)) return false;
  if (isMdOrAdmin(role)) return true;
  const dept = normalizeDepartmentKey(role);
  return ch === 'general' || ch === dept;
}

function filterBoardRoomMessagesForStaff(
  rows: Array<Record<string, any>>,
  dept: string,
  userId: number,
  isAdmin: boolean
): Array<Record<string, any>> {
  if (isAdmin) return rows;
  const byId = new Map<number, Record<string, any>>();
  for (const r of rows) {
    if (r && r.id) byId.set(Number(r.id), r);
  }
  const canSeeRoot = (r: Record<string, any>): boolean => {
    const tgt = String(r.target_department || 'all').trim().toLowerCase();
    const sndRole = normalizeDepartmentKey(String(r.sender_role || ''));
    return tgt === 'all' || tgt === dept || sndRole === dept || Number(r.sender_id) === Number(userId);
  };
  return rows.filter((r) => {
    if (canSeeRoot(r)) return true;
    if (r.parent_id) {
      const parent = byId.get(Number(r.parent_id));
      if (parent && canSeeRoot(parent)) return true;
    }
    return false;
  });
}

interface WsClientCtx {
  ws: WebSocket;
  userId: number;
  role: string;
  deptKey: string;
  name: string;
  isStaff: boolean;
  isAdmin: boolean;
  rooms: Set<string>;
  isAlive: boolean;
}

const wsClients = new Map<WebSocket, WsClientCtx>();

function broadcastToWsRoom(room: string, payload: unknown, excludeWs?: WebSocket) {
  const serialized = JSON.stringify(payload);
  for (const [sock, ctx] of wsClients.entries()) {
    if (excludeWs && sock === excludeWs) continue;
    if (ctx.rooms.has(room) && sock.readyState === WebSocket.OPEN) {
      try {
        sock.send(serialized);
      } catch {}
    }
  }
}

function getOnlineStaffList() {
  const byId = new Map<number, { id: number; name: string; role: string; dept: string }>();
  for (const ctx of wsClients.values()) {
    if (!ctx.isStaff || ctx.ws.readyState !== WebSocket.OPEN) continue;
    if (!byId.has(ctx.userId)) {
      byId.set(ctx.userId, {
        id: ctx.userId,
        name: ctx.name,
        role: ctx.role,
        dept: ctx.deptKey
      });
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function broadcastStaffPresence() {
  broadcastToWsRoom('staff:group:general', {
    type: 'staff:presence',
    onlineUsers: getOnlineStaffList()
  });
}

async function resolveSessionFromToken(token: string) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) return null;

  if (cleanToken.startsWith('sb_adm_') || cleanToken.startsWith('sb_mem_')) {
    const isAdm = cleanToken.startsWith('sb_adm_');
    const jwt = cleanToken.slice(7).trim();
    const sbUser = await verifySupabaseAccessToken(jwt);
    if (!sbUser || !sbUser.email) return null;

    if (isAdm) {
      const admin = await ensureAdminRowForEmail(sbUser.email, sbUser.name, sbUser.isMetadataAdmin);
      if (!admin || Number(admin.is_active ?? 1) === 0) return null;
      const role = STAFF_ROLES.has(String(admin.role || 'admin').toLowerCase())
        ? String(admin.role || 'admin').toLowerCase()
        : 'admin';
      return {
        token: cleanToken,
        role,
        user_id: Number(admin.id),
        identifier: String(admin.email),
        staff_name: String(admin.name || admin.email),
        approval_limit: Number(admin.approval_limit || 0)
      };
    }

    const member = await db.get<{ id: number; phone: string; name: string }>(
      'SELECT id, phone, name FROM members WHERE lower(email) = lower(?) LIMIT 1',
      [sbUser.email]
    );
    if (!member) return null;
    return {
      token: cleanToken,
      role: 'member',
      user_id: Number(member.id),
      identifier: String(member.phone),
      staff_name: String(member.name || 'Client')
    };
  }

  const nowIso = new Date().toISOString();
  const row = await db.get<{ token: string; role: string; user_id: number; identifier: string; expires_at: string }>(
    'SELECT token, role, user_id, identifier, expires_at FROM auth_sessions WHERE token = ? AND expires_at > ?',
    [cleanToken, nowIso]
  );
  if (!row) return null;
  if (STAFF_ROLES.has(String(row.role || '').toLowerCase())) {
    const staffRow = await db.get<{ id: number; name: string; role: string; is_active: number; approval_limit: number }>(
      'SELECT id, name, role, is_active, approval_limit FROM admin_users WHERE id = ?',
      [row.user_id]
    );
    if (!staffRow || Number(staffRow.is_active ?? 1) === 0) return null;
    const effectiveRole = STAFF_ROLES.has(String(staffRow.role || '').toLowerCase())
      ? String(staffRow.role).toLowerCase()
      : 'admin';
    return {
      ...row,
      role: effectiveRole,
      staff_name: String(staffRow.name || row.identifier),
      approval_limit: Number(staffRow.approval_limit || 0)
    };
  }
  const memberRow = await db.get<{ name: string }>('SELECT name FROM members WHERE id = ?', [row.user_id]);
  return {
    ...row,
    staff_name: String(memberRow?.name || row.identifier)
  };
}

async function getSessionFromHeader(req: Request) {
  const auth = req.headers.authorization || '';
  const bearerToken = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const cookieToken = parseCookies(req).shimogy_session || '';
  return resolveSessionFromToken(bearerToken || cookieToken);
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  getSessionFromHeader(req)
    .then((session) => {
      if (!session || !isMdOrAdmin(session.role)) {
        res.status(401).json({ error: 'Administrator authentication required.' });
        return;
      }
      req.authSession = session;
      next();
    })
    .catch(next);
}

function requireStaffRole(...allowedRoles: string[]) {
  const allowed = new Set(allowedRoles.map((r) => r.toLowerCase()));
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    getSessionFromHeader(req)
      .then((session) => {
        const roleLower = String(session?.role || '').toLowerCase();
        if (!session || !STAFF_ROLES.has(roleLower)) {
          res.status(401).json({ error: 'Staff authentication required.' });
          return;
        }
        const allowsAdmin = allowed.has('admin') || allowed.has('md_board');
        const permitted = allowed.size === 0 || allowed.has(roleLower) || (allowsAdmin && isMdOrAdmin(roleLower));
        if (!permitted) {
          handleStaffUnauthorizedAttempt(
            session,
            req.path,
            `Department "${session.role}" attempted restricted route ${req.method} ${req.path} (requires: ${Array.from(allowed).join(' or ')})`
          )
            .then((result) => {
              if (result.disabled) {
                clearSessionCookie(req, res);
                res.status(403).json({
                  lockedOut: true,
                  error: 'Account disabled after 3 unauthorized access attempts. Contact Service Center / MD to reopen your account.'
                });
                return;
              }
              res.status(403).json({
                error: `Access denied for department "${session.role}". This attempt (${result.attempts}/3) has been reported to Management.`
              });
            })
            .catch(() => {
              res.status(403).json({
                error: `Access denied for department "${session.role}". Required department: ${Array.from(allowed).join(' or ')}.`
              });
            });
          return;
        }
        req.authSession = session;
        next();
      })
      .catch(next);
  };
}

function requireMemberOrAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  getSessionFromHeader(req)
    .then((session) => {
      if (!session) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      req.authSession = session;
      next();
    })
    .catch(next);
}

async function createSession(role: string, userId: number, identifier: string): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex');
  // Shorter member session lifetime (4 hours) for client financial safety; staff stays 24 hours
  const ttlMs = String(role).toLowerCase() === 'member' ? 4 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  await db.run('DELETE FROM auth_sessions WHERE expires_at <= ?', [new Date().toISOString()]);
  await db.run(
    'INSERT INTO auth_sessions (token, role, user_id, identifier, expires_at) VALUES (?, ?, ?, ?, ?)',
    [token, role, userId, identifier, expiresAt]
  );
  return token;
}

function sanitizeMember(member: Record<string, any>) {
  const { password_hash: _ignored, pg_pass_hash: _ignoredPg, ...rest } = member;
  return rest;
}

async function getFullMemberProfile(memberId: number, includeAudit = false) {
  const member = await db.get<Record<string, any>>('SELECT * FROM members WHERE id = ?', [memberId]);
  if (!member) return null;

  const phone = String(member.phone || '');
  const normSelfPhone = normalizePhone(phone);
  const matchPhone = normSelfPhone || phone;

  const belongsToMember = (row: Record<string, any>) => {
    if (row.member_id !== null && row.member_id !== undefined) {
      return Number(row.member_id) === Number(memberId);
    }
    const rowNorm = normalizePhone(String(row.member_phone || ''));
    return Boolean(normSelfPhone && rowNorm && rowNorm === normSelfPhone);
  };

  const [rawInvestments, rawSavings, rawLoans, rawCycles, rawNotifications, rawPasswordChanges] = await Promise.all([
    db.all(
      'SELECT * FROM investments WHERE member_id = ? OR (member_id IS NULL AND ? <> \'\' AND (member_phone = ? OR member_phone = ?)) ORDER BY id DESC',
      [memberId, matchPhone, phone, normSelfPhone]
    ),
    db.all(
      'SELECT * FROM savings WHERE member_id = ? OR (member_id IS NULL AND ? <> \'\' AND (member_phone = ? OR member_phone = ?)) ORDER BY id DESC',
      [memberId, matchPhone, phone, normSelfPhone]
    ),
    db.all(
      'SELECT * FROM loans WHERE member_id = ? OR (member_id IS NULL AND ? <> \'\' AND (member_phone = ? OR member_phone = ?)) ORDER BY id DESC',
      [memberId, matchPhone, phone, normSelfPhone]
    ),
    db.all(
      'SELECT * FROM member_cycles WHERE member_id = ? OR (member_id IS NULL AND ? <> \'\' AND (member_phone = ? OR member_phone = ?)) ORDER BY id DESC',
      [memberId, matchPhone, phone, normSelfPhone]
    ),
    db.all(
      'SELECT * FROM client_notifications WHERE member_id = ? OR (member_id IS NULL AND ? <> \'\' AND (member_phone = ? OR member_phone = ?)) ORDER BY id DESC LIMIT 30',
      [memberId, matchPhone, phone, normSelfPhone]
    ),
    includeAudit
      ? db.all(
          'SELECT id, member_id, member_name, member_phone, member_email, changed_by, change_source, change_note, changed_at FROM client_password_changes WHERE member_id = ? OR (member_id IS NULL AND ? <> \'\' AND (member_phone = ? OR member_phone = ?)) ORDER BY id DESC LIMIT 25',
          [memberId, matchPhone, phone, normSelfPhone]
        )
      : Promise.resolve([])
  ]);

  const investments = rawInvestments.filter(belongsToMember);
  const filteredSavings = rawSavings.filter(belongsToMember);
  const filteredLoans = rawLoans.filter(belongsToMember);
  const filteredCycles = rawCycles.filter(belongsToMember);
  const notifications = rawNotifications.filter(belongsToMember);

  const cycleKeys = Array.from(
    new Set(
      filteredCycles
        .map((c) => String(c.cycle_name || '').trim().toLowerCase())
        .filter(Boolean)
    )
  );

  const peersByCycle = new Map<string, Map<string, string>>();
  if (cycleKeys.length > 0) {
    const placeholders = cycleKeys.map(() => '?').join(', ');
    const peerRows = await db.all<Record<string, any>>(
      `SELECT mc.cycle_name, mc.member_id, mc.member_phone,
              COALESCE(NULLIF(m.name, ''), mc.member_name) AS display_name
       FROM member_cycles mc
       LEFT JOIN members m ON m.id = mc.member_id
       WHERE LOWER(TRIM(mc.cycle_name)) IN (${placeholders})
         AND LOWER(COALESCE(mc.status, 'active')) NOT IN ('exited', 'stopped')`,
      cycleKeys
    );
    for (const row of peerRows) {
      const cKey = String(row.cycle_name || '').trim().toLowerCase();
      if (!cKey) continue;
      const peerId = row.member_id !== null && row.member_id !== undefined ? Number(row.member_id) : null;
      const peerPhone = normalizePhone(String(row.member_phone || ''));
      const isSelf = (peerId !== null && peerId === Number(memberId)) || (peerPhone !== '' && peerPhone === normSelfPhone);
      if (isSelf) continue;

      const displayName = String(row.display_name || '').trim();
      if (!displayName) continue;
      const clientKey = peerId !== null ? `id:${peerId}` : `ph:${peerPhone || displayName.toLowerCase()}`;
      if (!peersByCycle.has(cKey)) peersByCycle.set(cKey, new Map<string, string>());
      peersByCycle.get(cKey)!.set(clientKey, displayName);
    }
  }

  const cycles = filteredCycles.map((cy) => {
    const cKey = String(cy.cycle_name || '').trim().toLowerCase();
    const peerMap = peersByCycle.get(cKey);
    const coMembers = peerMap ? Array.from(peerMap.values()).sort((a, b) => a.localeCompare(b)) : [];
    return {
      ...cy,
      co_members: coMembers
    };
  });

  const savings = filteredSavings.map((s) => ({
    ...s,
    status: normalizeSavingsStatus(String(s.account_type || ''), String(s.status || ''))
  }));

  const loans = filteredLoans.map((l) =>
    computeLoanScheduleMetrics({
      ...l,
      return_date: l.return_date || computeLoanReturnDate(String(l.request_date || todayISO()), String(l.duration || '30 days'))
    })
  );

  const normalizedInvestments = investments.map((inv) => ({
    ...inv,
    returns_date: inv.returns_date || computeReturnsDate(String(inv.created_at || todayISO()), String(inv.duration || '60 Days'))
  }));

  const [rawAccounts, rawReceipts, commConsent, rawTxRequests, rawServiceRequests, rawAccountApps] = await Promise.all([
    db.all('SELECT * FROM accounts WHERE member_id = ? ORDER BY id DESC', [memberId]),
    db.all("SELECT * FROM receipts WHERE member_id = ? AND status IN ('Success', 'EXECUTED_POSTED', 'REVERSED') ORDER BY id DESC LIMIT 40", [memberId]),
    db.get('SELECT * FROM communications_consent WHERE member_id = ? OR phone = ? LIMIT 1', [memberId, matchPhone]),
    db.all('SELECT * FROM transaction_requests WHERE member_id = ? ORDER BY id DESC LIMIT 40', [memberId]),
    db.all("SELECT * FROM service_requests WHERE (? <> '' AND (applicant_phone = ? OR applicant_phone = ?)) ORDER BY id DESC LIMIT 40", [
      matchPhone,
      phone,
      normSelfPhone
    ]),
    db.all(
      "SELECT id, application_code, product_type, status, generated_account_number, review_feedback, review_reason, created_at, updated_at FROM account_applications WHERE member_id = ? OR (? <> '' AND (primary_phone = ? OR primary_phone = ?)) ORDER BY id DESC LIMIT 20",
      [memberId, matchPhone, phone, normSelfPhone]
    )
  ]);

  // Deduplicate routed service_requests that already have a linked transaction_requests row (e.g. intake_reference = 'SR-34')
  const routedSrIds = new Set<string>();
  const routedWdrCodes = new Set<string>();
  for (const tr of rawTxRequests as Record<string, any>[]) {
    const iref = String(tr.intake_reference || '');
    const m = iref.match(/^SR-(\d+)$/i);
    if (m) routedSrIds.add(m[1]);
    if (tr.request_code) routedWdrCodes.add(String(tr.request_code).toUpperCase());
  }
  const dedupedServiceRequests = (rawServiceRequests as Record<string, any>[]).filter((sr) => {
    if (routedSrIds.has(String(sr.id))) return false;
    if (String(sr.status || '').toLowerCase() === 'routed') return false;
    try {
      const det = JSON.parse(String(sr.details_json || '{}'));
      if (det.request_code && routedWdrCodes.has(String(det.request_code).toUpperCase())) return false;
    } catch {}
    return true;
  });

  const normalizedReceipts = (rawReceipts as Record<string, any>[]).map((r) => ({
    ...r,
    receipt_number: String(r.receipt_number || '').replace(/^SIG-(0\d{3}-)/i, '$1'),
    status: String(r.status || '') === 'EXECUTED_POSTED' ? 'Success' : r.status
  }));

  const profile: Record<string, any> = {
    ...sanitizeMember(member),
    investments: normalizedInvestments,
    savings,
    loans,
    cycles,
    notifications,
    accounts: rawAccounts,
    receipts: normalizedReceipts,
    transaction_requests: rawTxRequests,
    service_requests: dedupedServiceRequests,
    account_applications: rawAccountApps,
    comm_consent: commConsent || {
      phone: member.phone,
      sms_opt_in: 1,
      whatsapp_opt_in: 0,
      promotional_opt_in: 1,
      preferred_channel: 'SMS',
      opted_out: 0
    }
  };
  if (includeAudit) {
    profile.password_changes = rawPasswordChanges;
  }
  return profile;
}

let cachedFirebaseApiKey = '';
function getFirebaseWebApiKey(): string {
  if (cachedFirebaseApiKey) return cachedFirebaseApiKey;
  if (process.env.FIREBASE_WEB_API_KEY) {
    cachedFirebaseApiKey = String(process.env.FIREBASE_WEB_API_KEY).trim();
    return cachedFirebaseApiKey;
  }
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (cfg && cfg.apiKey) {
        cachedFirebaseApiKey = String(cfg.apiKey).trim();
        return cachedFirebaseApiKey;
      }
    }
  } catch (_e) {}
  return '';
}

async function verifyFirebaseGoogleIdToken(idToken: string): Promise<{ uid: string; email: string; emailVerified: boolean; name: string } | null> {
  const apiKey = getFirebaseWebApiKey();
  const cleanToken = String(idToken || '').trim();
  if (!apiKey || !cleanToken) return null;
  try {
    const resp = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: cleanToken }),
      signal: AbortSignal.timeout(6000)
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { users?: Array<{ localId?: string; email?: string; emailVerified?: boolean; displayName?: string }> };
    const u = data && Array.isArray(data.users) ? data.users[0] : null;
    if (!u || !u.email || !u.emailVerified) return null;
    return {
      uid: String(u.localId || ''),
      email: String(u.email).trim().toLowerCase(),
      emailVerified: Boolean(u.emailVerified),
      name: String(u.displayName || '').trim()
    };
  } catch {
    return null;
  }
}

interface VerifiedSupabaseUser {
  id: string;
  email: string;
  name: string;
  isMetadataAdmin: boolean;
}

const sbTokenCache = new Map<string, { user: VerifiedSupabaseUser; expiresAt: number }>();

function getBootstrappedAdminEmails(): Set<string> {
  return new Set([
    'mal77ham@gmail.com',
    'maleham06@gmail.com',
    String(process.env.ADMIN_EMAIL || 'admin@shimogy.com').trim().toLowerCase()
  ]);
}

async function ensureAdminRowForEmail(email: string, name = '', allowAutoCreate = false) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return null;
  let admin = await db.get<Record<string, any>>(
    'SELECT * FROM admin_users WHERE lower(email) = lower(?)',
    [cleanEmail]
  );
  if (!admin && (allowAutoCreate || getBootstrappedAdminEmails().has(cleanEmail))) {
    const countRow = await db.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM admin_users');
    if (Number(countRow?.cnt || 0) === 0) {
      const randomPass = crypto.randomBytes(24).toString('hex');
      const info = await db.run(
        'INSERT INTO admin_users (email, name, password_hash) VALUES (?, ?, ?)',
        [cleanEmail, name || 'SHIMOGY Administrator', hashPassword(randomPass)]
      );
      admin = await db.get<Record<string, any>>('SELECT * FROM admin_users WHERE id = ?', [info.lastInsertRowid]);
    }
  }
  return admin || null;
}

function evictDeletedStaffConnections(userId: number, email: string) {
  const targetEmail = String(email || '').trim().toLowerCase();
  for (const [key, entry] of sbTokenCache.entries()) {
    if (String(entry.user?.email || '').trim().toLowerCase() === targetEmail) {
      sbTokenCache.delete(key);
    }
  }
  let evicted = false;
  for (const [sock, ctx] of wsClients.entries()) {
    if (ctx.isStaff && Number(ctx.userId) === Number(userId)) {
      wsClients.delete(sock);
      try {
        sock.close(4003, 'Staff account removed');
      } catch {}
      evicted = true;
    }
  }
  if (evicted) {
    broadcastStaffPresence();
  }
}

async function deleteSupabaseAuthUserByEmail(email: string): Promise<boolean> {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!cleanEmail || !serviceKey || !SUPABASE_URL) return false;
  try {
    const listResp = await fetch(
      `${SUPABASE_URL}/auth/v1/admin/users?email=${encodeURIComponent(cleanEmail)}&page=1&per_page=50`,
      {
        method: 'GET',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          Accept: 'application/json'
        },
        signal: AbortSignal.timeout(6000)
      }
    );
    if (!listResp.ok) return false;
    const listData = (await listResp.json().catch(() => ({}))) as {
      users?: Array<{ id?: string; email?: string }>;
    };
    const matched = (listData.users || []).filter(
      (u) => String(u.email || '').trim().toLowerCase() === cleanEmail && Boolean(u.id)
    );
    let deletedAny = false;
    for (const u of matched) {
      const delResp = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(String(u.id))}`, {
        method: 'DELETE',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`
        },
        signal: AbortSignal.timeout(6000)
      });
      if (delResp.ok) deletedAny = true;
    }
    return deletedAny;
  } catch {
    return false;
  }
}

async function verifySupabaseAccessToken(accessToken: string): Promise<VerifiedSupabaseUser | null> {
  const jwt = String(accessToken || '').trim();
  if (!jwt || !SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  const cacheKey = crypto.createHash('sha256').update(jwt).digest('hex');
  const cached = sbTokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.user;
  }
  try {
    const resp = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      method: 'GET',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${jwt}`,
        Accept: 'application/json'
      },
      signal: AbortSignal.timeout(6000)
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      id?: string;
      email?: string;
      user_metadata?: Record<string, any>;
      app_metadata?: Record<string, any>;
    };
    const email = String(data?.email || '').trim().toLowerCase();
    if (!email) return null;
    const verified: VerifiedSupabaseUser = {
      id: String(data?.id || ''),
      email,
      name: String(data?.user_metadata?.full_name || data?.user_metadata?.name || '').trim(),
      isMetadataAdmin: String(data?.app_metadata?.role || '').toLowerCase() === 'admin'
    };
    sbTokenCache.set(cacheKey, { user: verified, expiresAt: Date.now() + 45_000 });
    if (sbTokenCache.size > 1000) {
      const oldest = sbTokenCache.keys().next().value;
      if (oldest) sbTokenCache.delete(oldest);
    }
    return verified;
  } catch {
    return null;
  }
}

async function verifySupabaseAuthPasswordDetailed(email: string, password: string): Promise<
  | { ok: true; session: { access_token: string; refresh_token: string; user: VerifiedSupabaseUser } }
  | { ok: false; emailNotConfirmed: boolean; errorCode: string; errorMessage: string }
> {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !password || !SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return {
      ok: false,
      emailNotConfirmed: false,
      errorCode: !SUPABASE_URL || !SUPABASE_ANON_KEY ? 'not_configured' : 'missing_credentials',
      errorMessage: !SUPABASE_URL || !SUPABASE_ANON_KEY ? 'Authentication service is temporarily unavailable.' : 'Missing credentials.'
    };
  }
  try {
    const resp = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({ email: cleanEmail, password: String(password) }),
      signal: AbortSignal.timeout(6000)
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, any>;
    if (!resp.ok) {
      const code = String(data?.error_code || data?.error || '').trim().toLowerCase();
      const msg = String(data?.msg || data?.error_description || data?.message || data?.error || 'Invalid credentials.');
      const emailNotConfirmed = code === 'email_not_confirmed' || /email not confirmed/i.test(msg);
      return { ok: false, emailNotConfirmed, errorCode: code, errorMessage: msg };
    }
    if (!data?.access_token || !data?.user?.email) {
      return { ok: false, emailNotConfirmed: false, errorCode: 'invalid_response', errorMessage: 'Unable to verify credentials right now. Please try again.' };
    }
    const verified: VerifiedSupabaseUser = {
      id: String(data.user.id || ''),
      email: String(data.user.email).trim().toLowerCase(),
      name: String(data.user.user_metadata?.full_name || data.user.user_metadata?.name || '').trim(),
      isMetadataAdmin: String(data.user.app_metadata?.role || '').toLowerCase() === 'admin'
    };
    const cacheKey = crypto.createHash('sha256').update(data.access_token).digest('hex');
    sbTokenCache.set(cacheKey, { user: verified, expiresAt: Date.now() + 45_000 });
    return {
      ok: true,
      session: {
        access_token: data.access_token,
        refresh_token: String(data.refresh_token || ''),
        user: verified
      }
    };
  } catch {
    return { ok: false, emailNotConfirmed: false, errorCode: 'network_error', errorMessage: 'Unable to reach the authentication service. Please check your connection and try again.' };
  }
}

async function verifySupabaseAuthPassword(email: string, password: string): Promise<{
  access_token: string;
  refresh_token: string;
  user: VerifiedSupabaseUser;
} | null> {
  const res = await verifySupabaseAuthPasswordDetailed(email, password);
  return res.ok ? res.session : null;
}

async function provisionSupabaseAuthStaffUser(opts: {
  email: string;
  password: string;
  name: string;
  role: string;
  staff_code?: string;
}): Promise<{
  ok: boolean;
  supabaseUserId?: string;
  emailConfirmed?: boolean;
  alreadyExisted?: boolean;
  error?: string;
}> {
  const cleanEmail = String(opts.email || '').trim().toLowerCase();
  const rawPass = String(opts.password || '');
  const cleanName = String(opts.name || 'SHIMOGY Staff').trim().slice(0, 120);
  const roleLower = String(opts.role || 'operations').trim().toLowerCase();
  const dept = normalizeDepartmentKey(roleLower);
  const appRole = isMdOrAdmin(roleLower) ? 'admin' : dept;
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, error: 'Valid staff email address is required.' };
  }
  if (rawPass.length < 8) {
    return { ok: false, error: 'Staff password must be at least 8 characters for Auth.' };
  }
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return { ok: false, error: 'Authentication service is temporarily unavailable.' };
  }

  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (serviceKey) {
    try {
      const resp = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({
          email: cleanEmail,
          password: rawPass,
          email_confirm: true,
          user_metadata: {
            full_name: cleanName,
            name: cleanName,
            role: roleLower,
            department: dept,
            staff_code: opts.staff_code || '',
            account_type: 'staff'
          },
          app_metadata: {
            role: appRole,
            department: dept
          }
        }),
        signal: AbortSignal.timeout(6000)
      });
      const data = (await resp.json().catch(() => ({}))) as Record<string, any>;
      if (resp.ok && data?.id) {
        return { ok: true, supabaseUserId: String(data.id), emailConfirmed: true, alreadyExisted: false };
      }
      const errMsg = String(data?.msg || data?.error_description || data?.message || data?.error || '');
      if (/already registered|already exists|duplicate|email_exists/i.test(errMsg)) {
        const synced = await syncSupabaseAuthStaffUserByAdminApi(cleanEmail, {
          password: rawPass,
          name: cleanName,
          role: roleLower,
          staff_code: opts.staff_code
        });
        if (synced.ok) {
          return { ok: true, supabaseUserId: synced.supabaseUserId, emailConfirmed: true, alreadyExisted: true };
        }
        const checkExisting = await verifySupabaseAuthPasswordDetailed(cleanEmail, rawPass);
        if (checkExisting.ok) {
          return { ok: true, supabaseUserId: checkExisting.session.user.id, emailConfirmed: true, alreadyExisted: true };
        }
        return { ok: false, error: errMsg || 'This staff email is already registered.' };
      }
      // If SUPABASE_SERVICE_ROLE_KEY is rejected (401/403) or unavailable on this project, fall back to /auth/v1/signup
      if (resp.status !== 401 && resp.status !== 403 && resp.status < 500) {
        return { ok: false, error: errMsg || 'Unable to provision staff user in Auth.' };
      }
    } catch {
      // Fall back to public /auth/v1/signup when Admin API is unreachable
    }
  }

  if (db.mode === 'postgres') {
    try {
      const pgRow = await db.get<{ res?: { ok?: boolean; user_id?: string } }>(
        'SELECT public.admin_provision_staff_auth(?, ?, ?, ?, ?) AS res',
        [cleanEmail, rawPass, cleanName, roleLower, String(opts.staff_code || '')]
      );
      const pgData = pgRow?.res;
      if (pgData && pgData.ok) {
        return {
          ok: true,
          supabaseUserId: String(pgData.user_id || ''),
          emailConfirmed: true,
          alreadyExisted: false
        };
      }
    } catch {
      // Fall back to public /auth/v1/signup if Postgres Auth bridge is unavailable
    }
  }

  try {
    const resp = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        email: cleanEmail,
        password: rawPass,
        data: {
          full_name: cleanName,
          name: cleanName,
          role: roleLower,
          department: dept,
          staff_code: opts.staff_code || '',
          account_type: 'staff'
        }
      }),
      signal: AbortSignal.timeout(6000)
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, any>;
    const errMsg = String(data?.msg || data?.error_description || data?.message || data?.error || '');
    const userObj = (data?.user && typeof data.user === 'object' ? data.user : data) as Record<string, any>;
    const obfuscatedDuplicate =
      resp.ok && Array.isArray(userObj?.identities) && userObj.identities.length === 0;

    if (db.mode === 'postgres') {
      try {
        const pgConfirm = await db.get<{ res?: { ok?: boolean; user_id?: string } }>(
          'SELECT public.admin_provision_staff_auth(?, ?, ?, ?, ?) AS res',
          [cleanEmail, rawPass, cleanName, roleLower, String(opts.staff_code || '')]
        );
        if (pgConfirm?.res?.ok) {
          return {
            ok: true,
            supabaseUserId: String(pgConfirm.res.user_id || userObj?.id || ''),
            emailConfirmed: true,
            alreadyExisted: Boolean(obfuscatedDuplicate || /already registered|already exists|duplicate|user_already_exists/i.test(errMsg))
          };
        }
      } catch {}
    }

    if (!resp.ok || obfuscatedDuplicate) {
      if (obfuscatedDuplicate || /already registered|already exists|duplicate|user_already_exists/i.test(errMsg)) {
        const check = await verifySupabaseAuthPasswordDetailed(cleanEmail, rawPass);
        if (check.ok) {
          return { ok: true, supabaseUserId: check.session.user.id, emailConfirmed: true, alreadyExisted: true };
        }
        return {
          ok: false,
          error:
            'This email is already registered with a different password. Enter its matching password or reset it first.'
        };
      }
      return { ok: false, error: errMsg || 'Unable to save staff account right now.' };
    }

    return {
      ok: true,
      supabaseUserId: String(userObj?.id || ''),
      emailConfirmed: true,
      alreadyExisted: false
    };
  } catch {
    return { ok: false, error: 'Unable to reach the authentication service right now.' };
  }
}

async function syncSupabaseAuthStaffUserByAdminApi(
  existingEmail: string,
  updates: { nextEmail?: string; password?: string; name?: string; role?: string; staff_code?: string }
): Promise<{ ok: boolean; synced: boolean; supabaseUserId?: string; error?: string }> {
  const cleanOld = String(existingEmail || '').trim().toLowerCase();
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!cleanOld) {
    return { ok: false, synced: false };
  }
  if ((!serviceKey || !SUPABASE_URL) && db.mode === 'postgres') {
    try {
      const pgRow = await db.get<{ res?: { ok?: boolean; user_id?: string } }>(
        'SELECT public.admin_provision_staff_auth(?, ?, ?, ?, ?) AS res',
        [updates.nextEmail || cleanOld, updates.password || '', updates.name || '', updates.role || '', updates.staff_code || '']
      );
      if (pgRow?.res?.ok) {
        return { ok: true, synced: true, supabaseUserId: String(pgRow.res.user_id || '') };
      }
    } catch {}
    return { ok: false, synced: false };
  }
  if (!serviceKey || !SUPABASE_URL) {
    return { ok: false, synced: false };
  }
  try {
    const listResp = await fetch(
      `${SUPABASE_URL}/auth/v1/admin/users?email=${encodeURIComponent(cleanOld)}&page=1&per_page=20`,
      {
        method: 'GET',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          Accept: 'application/json'
        },
        signal: AbortSignal.timeout(6000)
      }
    );
    if (!listResp.ok) return { ok: false, synced: false };
    const listData = (await listResp.json().catch(() => ({}))) as { users?: Array<{ id?: string; email?: string }> };
    const matched = (listData.users || []).find(
      (u) => String(u.email || '').trim().toLowerCase() === cleanOld && Boolean(u.id)
    );
    if (!matched?.id) {
      if (updates.password && updates.password.length >= 8) {
        const created = await provisionSupabaseAuthStaffUser({
          email: updates.nextEmail || cleanOld,
          password: updates.password,
          name: updates.name || 'SHIMOGY Staff',
          role: updates.role || 'operations',
          staff_code: updates.staff_code
        });
        return { ok: created.ok, synced: created.ok, supabaseUserId: created.supabaseUserId, error: created.error };
      }
      return { ok: false, synced: false };
    }
    const payload: Record<string, any> = {};
    if (updates.nextEmail && updates.nextEmail !== cleanOld) {
      payload.email = updates.nextEmail;
      payload.email_confirm = true;
    }
    if (updates.password && updates.password.length >= 6) {
      payload.password = updates.password;
    }
    if (updates.name || updates.role || updates.staff_code) {
      const roleLower = updates.role ? String(updates.role).toLowerCase() : undefined;
      const dept = roleLower ? normalizeDepartmentKey(roleLower) : undefined;
      payload.user_metadata = {
        ...(updates.name ? { full_name: updates.name, name: updates.name } : {}),
        ...(roleLower ? { role: roleLower, department: dept } : {}),
        ...(updates.staff_code ? { staff_code: updates.staff_code } : {}),
        account_type: 'staff'
      };
      if (roleLower && dept) {
        payload.app_metadata = { role: isMdOrAdmin(roleLower) ? 'admin' : dept, department: dept };
      }
    }
    const updResp = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(String(matched.id))}`, {
      method: 'PUT',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(6000)
    });
    if (!updResp.ok) {
      const errData = (await updResp.json().catch(() => ({}))) as Record<string, any>;
      return { ok: false, synced: false, error: String(errData?.msg || errData?.error || 'Auth admin update failed.') };
    }
    return { ok: true, synced: true, supabaseUserId: String(matched.id) };
  } catch {
    return { ok: false, synced: false };
  }
}

async function updateSupabaseAuthUser(accessToken: string, updates: { email?: string; password?: string }) {
  if (!accessToken || !SUPABASE_URL || !SUPABASE_ANON_KEY) return { ok: false, error: 'Please sign in again to continue.' };
  try {
    const payload: Record<string, string> = {};
    if (updates.email) payload.email = updates.email;
    if (updates.password) payload.password = updates.password;
    const resp = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      method: 'PUT',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(6000)
    });
    const data = (await resp.json().catch(() => ({}))) as Record<string, any>;
    if (!resp.ok) {
      return { ok: false, error: String(data.msg || data.error_description || data.error || 'Could not update your account right now.') };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'Unable to reach the authentication service right now.' };
  }
}

// ============================================================
// WEB PUSH (VAPID) & AUTOMATED LOAN REMINDER ENGINE
// ============================================================

let vapidReady = false;
let vapidPublicKeyCache = '';

async function ensureVapidConfig(): Promise<{ publicKey: string; privateKey: string } | null> {
  try {
    const pubRow = await db.get<{ value: string }>("SELECT value FROM pwa_config WHERE key = 'vapid_public_key'");
    const privRow = await db.get<{ value: string }>("SELECT value FROM pwa_config WHERE key = 'vapid_private_key'");
    let publicKey = String(pubRow?.value || process.env.VAPID_PUBLIC_KEY || '').trim();
    let privateKey = String(privRow?.value || process.env.VAPID_PRIVATE_KEY || '').trim();

    if (!publicKey || !privateKey) {
      const keys = webpush.generateVAPIDKeys();
      publicKey = keys.publicKey;
      privateKey = keys.privateKey;
      const now = nowTimestampISO();
      await db.run(
        "INSERT INTO pwa_config (key, value, updated_at) VALUES ('vapid_public_key', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        [publicKey, now]
      );
      await db.run(
        "INSERT INTO pwa_config (key, value, updated_at) VALUES ('vapid_private_key', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        [privateKey, now]
      );
    }

    webpush.setVapidDetails('mailto:shimogygroup@gmail.com', publicKey, privateKey);
    vapidPublicKeyCache = publicKey;
    vapidReady = true;
    return { publicKey, privateKey };
  } catch (err) {
    console.error('VAPID initialization warning:', err);
    return null;
  }
}

interface PushNoticePayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  category?: string;
  image?: string;
}

async function dispatchWebPushRows(
  rows: Array<{ id?: number; endpoint: string; p256dh: string; auth: string }>,
  notice: PushNoticePayload
) {
  if (!vapidReady) {
    await ensureVapidConfig();
  }
  if (!vapidReady || !rows.length) return { sent: 0, failed: 0 };

  const cleanImage = notice.image ? sanitizeUrl(String(notice.image), '', true) : '';
  const payloadObj: Record<string, unknown> = {
    title: String(notice.title || 'SHIMOGY Investment Group').slice(0, 120),
    body: String(notice.body || '').slice(0, 320),
    url: String(notice.url || './index.html'),
    tag: String(notice.tag || 'shimogy-alert-' + Date.now()),
    category: String(notice.category || 'general'),
    icon: './pwa-192x192.png?v=3',
    badge: './pwa-badge-96x96.png?v=3',
    timestamp: Date.now()
  };
  if (cleanImage) payloadObj.image = cleanImage;
  const payloadStr = JSON.stringify(payloadObj);

  let sent = 0;
  let failed = 0;
  await Promise.allSettled(
    rows.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth }
          },
          payloadStr,
          { TTL: 86400 }
        );
        sent += 1;
      } catch (err: any) {
        failed += 1;
        const code = Number(err?.statusCode || 0);
        if (code === 404 || code === 410) {
          await db.run('DELETE FROM push_subscriptions WHERE endpoint = ?', [sub.endpoint]).catch(() => {});
        }
      }
    })
  );
  return { sent, failed };
}

async function sendPushToAll(notice: PushNoticePayload) {
  try {
    const subs = await db.all<{ id: number; endpoint: string; p256dh: string; auth: string }>(
      'SELECT id, endpoint, p256dh, auth FROM push_subscriptions'
    );
    return await dispatchWebPushRows(subs, notice);
  } catch {
    return { sent: 0, failed: 0 };
  }
}

async function sendPushToMember(memberId: number | null | undefined, memberPhone: string, notice: PushNoticePayload) {
  try {
    const norm = normalizePhone(memberPhone || '');
    const subs = await db.all<{ id: number; endpoint: string; p256dh: string; auth: string }>(
      `SELECT id, endpoint, p256dh, auth FROM push_subscriptions
       WHERE (? IS NOT NULL AND member_id = ?)
          OR (? <> '' AND (member_phone = ? OR member_phone = ?))`,
      [memberId || null, memberId || -1, norm, memberPhone || '', norm]
    );
    return await dispatchWebPushRows(subs, notice);
  } catch {
    return { sent: 0, failed: 0 };
  }
}

function buildLoanReminderText(loan: Record<string, any>): { shouldRemind: boolean; title: string; message: string; daysLeft: number } | null {
  const status = String(loan.status || 'active').toLowerCase();
  if (status === 'paid' || status === 'settled' || status === 'closed') return null;

  const returnDate = computeLoanReturnDate(
    String(loan.request_date || loan.created_at || todayISO()),
    String(loan.duration || '30 days'),
    String(loan.return_date || '')
  );
  const today = new Date(todayISO() + 'T00:00:00Z');
  const target = new Date(returnDate + 'T00:00:00Z');
  if (Number.isNaN(target.getTime())) return null;

  const daysLeft = Math.round((target.getTime() - today.getTime()) / 86400000);
  const amtFmt = `UGX ${Math.round(Number(loan.amount || 0)).toLocaleString('en-US')}`;

  if (daysLeft < 0) {
    const overdue = Math.abs(daysLeft);
    return {
      shouldRemind: true,
      daysLeft,
      title: 'Overdue Loan Repayment Alert',
      message: `Your ${amtFmt} loan was due on ${returnDate} (${overdue} ${overdue === 1 ? 'day' : 'days'} overdue). Please arrange repayment or contact Kawempe Tula Operations.`
    };
  }
  if (daysLeft === 0) {
    return {
      shouldRemind: true,
      daysLeft,
      title: 'Loan Repayment Due Today',
      message: `Reminder: Your ${amtFmt} loan repayment is due today (${returnDate}). Please settle on time to keep a clean credit record.`
    };
  }
  if (daysLeft === 1) {
    return {
      shouldRemind: true,
      daysLeft,
      title: 'Loan Repayment Due Tomorrow',
      message: `Reminder: Your ${amtFmt} loan is due tomorrow (${returnDate}). Open your Client Portal to verify details.`
    };
  }
  if (daysLeft <= 3) {
    return {
      shouldRemind: true,
      daysLeft,
      title: `Loan Due in ${daysLeft} Days`,
      message: `Upcoming repayment reminder: ${amtFmt} loan is due on ${returnDate} (${daysLeft} days left).`
    };
  }
  return {
    shouldRemind: false,
    daysLeft,
    title: 'Loan Repayment Reminder',
    message: `Reminder for your ${amtFmt} loan scheduled for repayment on ${returnDate} (${daysLeft} days remaining).`
  };
}

const loanSweepMemo = new Map<number, number>();
const LOAN_SWEEP_COOLDOWN_MS = 15 * 60 * 1000;

async function sweepLoanReminders(targetMemberId?: number) {
  try {
    if (targetMemberId) {
      const lastRun = loanSweepMemo.get(targetMemberId) || 0;
      if (Date.now() - lastRun < LOAN_SWEEP_COOLDOWN_MS) {
        return;
      }
      loanSweepMemo.set(targetMemberId, Date.now());
      if (loanSweepMemo.size > 2000) {
        const firstKey = loanSweepMemo.keys().next().value;
        if (firstKey !== undefined) loanSweepMemo.delete(firstKey);
      }
    }
    const today = todayISO();
    const loans = targetMemberId
      ? await db.all<Record<string, any>>(
          "SELECT * FROM loans WHERE member_id = ? AND LOWER(COALESCE(status, 'active')) NOT IN ('paid', 'settled', 'closed')",
          [targetMemberId]
        )
      : await db.all<Record<string, any>>(
          "SELECT * FROM loans WHERE LOWER(COALESCE(status, 'active')) NOT IN ('paid', 'settled', 'closed')"
        );

    for (const loan of loans) {
      const info = buildLoanReminderText(loan);
      if (!info || !info.shouldRemind) continue;
      const dedupeKey = `LOAN:${loan.id}:${today}`;
      const existing = await db.get<{ id: number }>(
        "SELECT id FROM client_notifications WHERE notif_type = 'loan_reminder' AND cycle_name = ? LIMIT 1",
        [dedupeKey]
      );
      if (existing) continue;

      await db.run(
        `INSERT INTO client_notifications (member_id, member_phone, notif_type, cycle_name, title, message, is_read)
         VALUES (?, ?, 'loan_reminder', ?, ?, ?, 0)`,
        [loan.member_id || null, String(loan.member_phone || ''), dedupeKey, info.title, info.message]
      );

      void sendPushToMember(loan.member_id, String(loan.member_phone || ''), {
        title: info.title,
        body: info.message,
        url: './dashboard.html',
        tag: dedupeKey,
        category: 'loan_reminder'
      });
    }
  } catch (err) {
    console.error('Loan reminder sweep error:', err);
  }
}

// ============================================================
// PUBLIC & PWA API ROUTES
// ============================================================

app.get('/api/csrf-token', (req, res) => {
  const csrfToken = ensureCsrfCookie(req, res);
  res.json({ csrfToken });
});

app.get('/api/health', (_req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.json({
    status: 'ok',
    database: db.mode,
    supabaseConfigured: Boolean(SUPABASE_URL && SUPABASE_ANON_KEY),
    pwaPushReady: vapidReady,
    timestamp: new Date().toISOString()
  });
});

app.get('/api/public-config', (_req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.json({
    supabaseUrl: SUPABASE_URL,
    supabaseAnonKey: SUPABASE_ANON_KEY,
    supabaseConfigured: Boolean(SUPABASE_URL && SUPABASE_ANON_KEY),
    databaseMode: db.mode
  });
});

app.get(
  '/api/pwa/vapid-public-key',
  asyncHandler(async (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (!vapidReady || !vapidPublicKeyCache) {
      await ensureVapidConfig();
    }
    res.json({ publicKey: vapidPublicKeyCache, enabled: Boolean(vapidPublicKeyCache) });
  })
);

app.post(
  '/api/pwa/subscribe',
  submitLimiter,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const sub = b.subscription || b;
    const endpoint = String(sub?.endpoint || '').trim();
    const p256dh = String(sub?.keys?.p256dh || '').trim();
    const auth = String(sub?.keys?.auth || '').trim();

    if (!isValidPushEndpoint(endpoint) || !p256dh || !auth || p256dh.length > 512 || auth.length > 512) {
      res.status(400).json({ error: 'Valid browser push subscription object is required.' });
      return;
    }

    const session = await getSessionFromHeader(req).catch(() => null);
    const isMember = session && session.role === 'member';
    const scope = isMember ? 'member' : 'public';
    const memberId = isMember ? Number(session!.user_id) : null;
    const memberPhone = isMember ? String(session!.identifier || '') : '';
    const ua = String(req.headers['user-agent'] || '').slice(0, 240);
    const now = nowTimestampISO();

    await db.run(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth, scope, member_id, member_phone, user_agent, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         scope = CASE WHEN excluded.member_id IS NOT NULL THEN 'member' ELSE push_subscriptions.scope END,
         member_id = COALESCE(excluded.member_id, push_subscriptions.member_id),
         member_phone = CASE WHEN excluded.member_phone <> '' THEN excluded.member_phone ELSE push_subscriptions.member_phone END,
         user_agent = excluded.user_agent,
         updated_at = excluded.updated_at`,
      [endpoint, p256dh, auth, scope, memberId, memberPhone, ua, now]
    );

    res.json({ success: true, scope, linkedToClient: Boolean(memberId) });
  })
);

app.post(
  '/api/pwa/unsubscribe',
  submitLimiter,
  asyncHandler(async (req, res) => {
    const endpoint = String((req.body && req.body.endpoint) || '').trim();
    if (endpoint && isValidPushEndpoint(endpoint)) {
      await db.run('DELETE FROM push_subscriptions WHERE endpoint = ?', [endpoint]);
    }
    res.json({ success: true });
  })
);

interface SiteDataCacheEntry {
  jsonStr: string;
  etag: string;
  metaJsonStr: string;
  metaEtag: string;
  expiresAt: number;
}

const SITE_DATA_CACHE_TTL_MS = 10 * 60 * 1000;
let siteDataCache: SiteDataCacheEntry | null = null;
let siteDataInFlight: Promise<SiteDataCacheEntry> | null = null;

function invalidateSiteDataCache() {
  siteDataCache = null;
}

async function getSiteDataCached(): Promise<SiteDataCacheEntry> {
  const now = Date.now();
  if (siteDataCache && now < siteDataCache.expiresAt) {
    return siteDataCache;
  }
  if (siteDataInFlight) {
    return siteDataInFlight;
  }
  siteDataInFlight = (async () => {
    const [settingsRows, heroSlides, testimonials, plans, publicCycles, updates, servicesCatalogue] = await Promise.all([
      db.all<{ key: string; value: string }>('SELECT key, value FROM site_settings'),
      db.all('SELECT * FROM hero_slides WHERE is_active = 1 ORDER BY sort_order ASC, id ASC'),
      db.all('SELECT * FROM testimonials WHERE is_active = 1 ORDER BY sort_order ASC, id ASC'),
      db.all('SELECT * FROM investment_plans ORDER BY price ASC, id ASC'),
      db.all('SELECT * FROM public_cycles ORDER BY id ASC'),
      db.all("SELECT * FROM updates WHERE status = 'published' ORDER BY published_date DESC, id DESC"),
      db.all('SELECT * FROM services_catalogue WHERE is_active = 1 ORDER BY sort_order ASC')
    ]);

    const settings: Record<string, string> = {};
    for (const row of settingsRows) settings[row.key] = row.value;

    const payload = { settings, heroSlides, testimonials, plans, publicCycles, updates, servicesCatalogue };
    const jsonStr = JSON.stringify(payload);
    const etag = '"' + crypto.createHash('sha1').update(jsonStr).digest('hex').slice(0, 16) + '"';

    const maxUpdId = updates.reduce((m: number, u: any) => Math.max(m, Number(u?.id || 0)), 0);
    const maxPlanId = plans.reduce((m: number, p: any) => Math.max(m, Number(p?.id || 0)), 0);
    const maxCycId = publicCycles.reduce((m: number, c: any) => Math.max(m, Number(c?.id || 0)), 0);
    const newestUpd = updates.find((u: any) => Number(u?.id || 0) === maxUpdId) || updates[0];
    const newestPlan = plans.find((p: any) => Number(p?.id || 0) === maxPlanId) || plans[0];
    const newestCyc = publicCycles.find((c: any) => Number(c?.id || 0) === maxCycId) || publicCycles[0];

    const metaPayload = {
      etag,
      settings: {
        quick_updates_ticker: String(settings.quick_updates_ticker || '').trim()
      },
      updates: newestUpd ? [{ id: newestUpd.id, title: newestUpd.title, excerpt: newestUpd.excerpt }] : [],
      plans: newestPlan ? [{ id: newestPlan.id, name: newestPlan.name }] : [],
      publicCycles: newestCyc ? [{ id: newestCyc.id, name: newestCyc.name }] : [],
      maxUpdId,
      maxPlanId,
      maxCycId
    };
    const metaJsonStr = JSON.stringify(metaPayload);
    const metaEtag = '"' + crypto.createHash('sha1').update(metaJsonStr).digest('hex').slice(0, 16) + '"';

    const entry: SiteDataCacheEntry = {
      jsonStr,
      etag,
      metaJsonStr,
      metaEtag,
      expiresAt: Date.now() + SITE_DATA_CACHE_TTL_MS
    };
    siteDataCache = entry;
    return entry;
  })().finally(() => {
    siteDataInFlight = null;
  });
  return siteDataInFlight;
}

app.get(
  '/api/site-data',
  asyncHandler(async (req, res) => {
    const entry = await getSiteDataCached();
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('ETag', entry.etag);
    const inm = String(req.headers['if-none-match'] || '').trim();
    if (inm && (inm === entry.etag || inm === `W/${entry.etag}`)) {
      res.status(304).end();
      return;
    }
    res.type('application/json').send(entry.jsonStr);
  })
);

app.get(
  '/api/site-data/meta',
  asyncHandler(async (req, res) => {
    const entry = await getSiteDataCached();
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('ETag', entry.metaEtag);
    const inm = String(req.headers['if-none-match'] || '').trim();
    if (inm && (inm === entry.metaEtag || inm === `W/${entry.metaEtag}`)) {
      res.status(304).end();
      return;
    }
    res.type('application/json').send(entry.metaJsonStr);
  })
);

// Public Business Consultation & Business Partnership Enquiries (does NOT change financial balances)
app.post(
  '/api/enquiries',
  submitLimiter,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const serviceType = String(b.service_type || '').trim().toLowerCase();
    if (serviceType !== 'business_consultation' && serviceType !== 'business_partnership') {
      res.status(400).json({ error: 'Service type must be business_consultation or business_partnership.' });
      return;
    }
    const applicantName = String(b.applicant_name || '').trim().slice(0, 140);
    const applicantPhone = normalizePhone(String(b.applicant_phone || ''));
    if (!applicantName || !applicantPhone) {
      res.status(400).json({ error: 'Applicant name and phone number are required.' });
      return;
    }
    if (!b.age_confirmed) {
      res.status(400).json({ error: 'Please confirm terms and age policy before submitting.' });
      return;
    }
    const applicantEmail = String(b.applicant_email || '').trim().slice(0, 160);
    const orgName = String(b.organization_name || '').trim().slice(0, 160);
    const summary = String(b.summary || b.scope || '').trim().slice(0, 600);
    const reportingCat = serviceType === 'business_partnership' ? 'Business Partnership' : 'Business Consultation';
    const year = new Date().getUTCFullYear();
    const randSuffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    const enquiryCode = `ENQ-${year}-${Date.now().toString().slice(-4)}${randSuffix}`;
    const detailsObj = typeof b.details === 'object' && b.details !== null ? b.details : {};
    const info = await db.run(
      `INSERT INTO advisory_enquiries
       (enquiry_code, service_type, reporting_category, applicant_name, applicant_phone, applicant_email, organization_name, summary, details_json, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEW', ?, ?)`,
      [
        enquiryCode,
        serviceType,
        reportingCat,
        applicantName,
        applicantPhone,
        applicantEmail,
        orgName,
        summary || reportingCat + ' enquiry',
        JSON.stringify(detailsObj).slice(0, 4000),
        nowTimestampISO(),
        nowTimestampISO()
      ]
    );
    await logAuditEvent(
      { id: 0, name: applicantName, role: 'public' },
      'ADVISORY_ENQUIRY_CREATED',
      'advisory_enquiries',
      info.lastInsertRowid,
      '',
      { enquiry_code: enquiryCode, service_type: serviceType }
    );
    res.status(201).json({
      success: true,
      id: info.lastInsertRowid,
      enquiry_code: enquiryCode,
      service_type: serviceType,
      status: 'NEW',
      balance_impact: 0
    });
  })
);

app.post(
  '/api/requests',
  submitLimiter,
  asyncHandler(async (req, res) => {
    const { request_type, applicant_name, applicant_phone, details, age_confirmed, guardian_name } = req.body || {};
    if (!request_type || !applicant_name || !applicant_phone) {
      res.status(400).json({ error: 'Full name, phone number, and request type are required.' });
      return;
    }
    if (!age_confirmed) {
      res.status(400).json({ error: 'Age verification or parent/guardian consent confirmation is required.' });
      return;
    }

    const normalizedPhone = normalizePhone(applicant_phone);
    const serviceTeam = deriveServiceTeam(request_type, request_type, (details as any)?.service_team);
    const info = await db.run(
      `INSERT INTO service_requests (request_type, service_team, applicant_name, applicant_phone, details_json, age_confirmed, guardian_name, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`,
      [
        String(request_type).slice(0, 60),
        serviceTeam,
        String(applicant_name).trim().slice(0, 140),
        normalizedPhone,
        JSON.stringify(details || {}).slice(0, 4000),
        age_confirmed ? 1 : 0,
        String(guardian_name || '').trim().slice(0, 140)
      ]
    );

    res.status(201).json({ id: info.lastInsertRowid, service_team: serviceTeam, status: 'pending' });
  })
);

app.post(
  '/api/deletion-requests',
  submitLimiter,
  asyncHandler(async (req, res) => {
    const { full_name, phone, email, reason } = req.body || {};
    if (!full_name || !phone) {
      res.status(400).json({ error: 'Full name and registered phone number are required to verify your deletion request.' });
      return;
    }
    const normalizedPhone = normalizePhone(phone);
    const info = await db.run(
      `INSERT INTO deletion_requests (full_name, phone, email, reason, status)
       VALUES (?, ?, ?, ?, 'pending')`,
      [
        String(full_name).trim().slice(0, 140),
        normalizedPhone,
        String(email || '').trim().slice(0, 160),
        String(reason || '').trim().slice(0, 1000)
      ]
    );

    res.status(201).json({
      id: info.lastInsertRowid,
      message: 'Your data deletion request has been logged. Our compliance team will process and confirm removal within 72 hours.'
    });
  })
);

// ============================================================
// CLIENT AUTH & PORTAL API
// ============================================================

// Public Client Self-Signup (Password + Confirm OR Google Signup) -> Routes to Admin Approval Queue
app.post(
  '/api/public/client-signup',
  signupLimiter,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const fullName = String(b.full_name || b.full_legal_name || b.name || '').trim().slice(0, 140);
    const primaryPhone = normalizePhone(String(b.phone || b.primary_phone || ''));
    const email = String(b.email || '').trim().toLowerCase().slice(0, 160);
    const location = String(b.location || b.address_location || '').trim().slice(0, 180);
    const productType = String(b.product_type || 'Secure Savings').trim().slice(0, 80);
    const nationalId = String(b.national_id || '').trim().slice(0, 48);
    const occupation = String(b.occupation || '').trim().slice(0, 80);
    const password = String(b.password || '');
    const confirmPassword = String(b.confirm_password || '');
    const ageConfirmed = Boolean(b.age_confirmed);

    if (fullName.length < 2) {
      res.status(400).json({ error: 'Please enter your full legal name.' });
      return;
    }
    if (!primaryPhone || primaryPhone.replace(/\D/g, '').length < 9) {
      res.status(400).json({ error: 'Please enter a valid contact phone number.' });
      return;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (location.length < 2) {
      res.status(400).json({ error: 'Please enter your residential location / address.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters long.' });
      return;
    }
    if (password !== confirmPassword) {
      res.status(400).json({ error: 'Password and Confirm Password do not match.' });
      return;
    }
    if (!ageConfirmed) {
      res.status(400).json({ error: 'You must confirm age 18+ or guardian supervision consent.' });
      return;
    }

    const normName = normalizeFullName(fullName);
    const existingMember = await db.get<Record<string, any>>(
      `SELECT id, name, phone, email, national_id FROM members
       WHERE phone = ?
          OR (? <> '' AND lower(trim(email)) = lower(?))
          OR (? <> '' AND lower(trim(national_id)) = lower(?))
          OR lower(trim(name)) = ?
       LIMIT 1`,
      [primaryPhone, email, email, nationalId, nationalId, normName]
    );
    if (existingMember) {
      await createSystemAlert({
        alertType: 'DUPLICATE_ACCOUNT',
        severity: 'HIGH',
        scope: 'client',
        actorType: 'public',
        actorName: fullName,
        actorIdentifier: primaryPhone || email,
        title: `Duplicate Account Attempt: ${fullName}`,
        details: `Self-signup blocked. Matched existing client #${existingMember.id} (${existingMember.name}, ${existingMember.phone || existingMember.email}). Phone: ${primaryPhone}, Email: ${email}, NIN: ${nationalId || 'none'}.`
      });
      res.status(409).json({
        error: 'An active client account with matching phone, email, National ID, or legal name already exists. Please sign in or contact Service Center to update your details.'
      });
      return;
    }

    const existingApp = await db.get<{ id: number; application_code: string; status: string }>(
      `SELECT id, application_code, status FROM account_applications
       WHERE (primary_phone = ?
          OR (? <> '' AND lower(trim(email)) = lower(?))
          OR (? <> '' AND lower(trim(national_id)) = lower(?))
          OR lower(trim(full_legal_name)) = ?)
         AND UPPER(status) NOT IN ('REJECTED')
       LIMIT 1`,
      [primaryPhone, email, email, nationalId, nationalId, normName]
    );
    if (existingApp) {
      await createSystemAlert({
        alertType: 'DUPLICATE_ACCOUNT',
        severity: 'MEDIUM',
        scope: 'client',
        actorType: 'public',
        actorName: fullName,
        actorIdentifier: primaryPhone || email,
        title: `Duplicate Application Blocked: ${fullName}`,
        details: `Matched existing application ${existingApp.application_code} (status: ${existingApp.status}). Phone: ${primaryPhone}, Email: ${email}.`
      });
      res.status(409).json({
        error: `A signup application (${existingApp.application_code}) with matching details already exists.`,
        application_code: existingApp.application_code,
        status: existingApp.status
      });
      return;
    }

    const validProduct = ACCOUNT_PRODUCT_PREFIX[productType] ? productType : 'Secure Savings';
    const appCode = `APP-${new Date().getUTCFullYear()}-${Date.now().toString().slice(-4)}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const now = nowTimestampISO();
    const scryptHash = hashPassword(password);
    const pgHash = hashPgPassword(password);

    const info = await db.run(
      `INSERT INTO account_applications
       (application_code, full_legal_name, primary_phone, email, address_location, national_id, occupation, product_type,
        kyc_id_captured, kyc_details_checked, terms_accepted, comm_pref_recorded, sms_opt_in, preferred_channel,
        status, created_by_id, created_by_name, password_hash, pg_pass_hash, auth_provider, signup_source, opening_balance, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, 1, 1, 'SMS', 'PENDING_MANAGER', 0, ?, ?, ?, 'password', 'self_signup', 0, ?, ?)`,
      [
        appCode,
        fullName,
        primaryPhone,
        email,
        location,
        nationalId,
        occupation,
        validProduct,
        fullName,
        scryptHash,
        pgHash,
        now,
        now
      ]
    );

    await logAuditEvent(
      { id: 0, name: fullName, role: 'public' },
      'CLIENT_SELF_SIGNUP_SUBMITTED',
      'account_applications',
      appCode,
      '',
      { id: info.lastInsertRowid, product_type: validProduct, auth_provider: 'password' }
    );

    res.status(201).json({
      success: true,
      id: info.lastInsertRowid,
      application_code: appCode,
      status: 'PENDING_MANAGER',
      message: 'Signup submitted successfully. Your details are now with SHIMOGY Admin for verification and approval.'
    });
  })
);

app.post(
  '/api/member/google-signup',
  signupLimiter,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const idToken = String(b.idToken || '').trim();
    if (!idToken) {
      res.status(400).json({ error: 'Google verification token is required.' });
      return;
    }
    const gUser = await verifyFirebaseGoogleIdToken(idToken);
    if (!gUser) {
      res.status(401).json({ error: 'Unable to verify your Google account. Please try again.' });
      return;
    }

    const existingMember = await db.get<Record<string, any>>(
      'SELECT * FROM members WHERE lower(trim(email)) = lower(?) LIMIT 1',
      [gUser.email]
    );
    if (existingMember) {
      const token = await createSession('member', Number(existingMember.id), existingMember.phone);
      setSessionCookie(req, res, token);
      const profile = await getFullMemberProfile(Number(existingMember.id));
      res.json({
        alreadyActive: true,
        token,
        member: profile || sanitizeMember(existingMember),
        message: 'Your Google account is already approved. Signed in to Client Portal.'
      });
      return;
    }

    const existingApp = await db.get<Record<string, any>>(
      "SELECT * FROM account_applications WHERE lower(trim(email)) = lower(?) AND UPPER(status) <> 'ACTIVE' ORDER BY id DESC LIMIT 1",
      [gUser.email]
    );
    if (existingApp) {
      res.status(403).json({
        pendingApproval: true,
        application_code: existingApp.application_code,
        status: existingApp.status,
        feedback: existingApp.review_feedback || existingApp.review_reason || '',
        error:
          String(existingApp.status || '').toUpperCase() === 'REJECTED'
            ? 'Your Google signup application was declined by Admin.'
            : 'Your Google signup application is awaiting SHIMOGY Admin approval.'
      });
      return;
    }

    const fullName = String(b.full_name || gUser.name || 'SHIMOGY Client').trim().slice(0, 140);
    const primaryPhone = normalizePhone(String(b.phone || ''));
    const location = String(b.location || '').trim().slice(0, 180);
    const productType = String(b.product_type || 'Secure Savings').trim().slice(0, 80);
    const nationalId = String(b.national_id || '').trim().slice(0, 48);
    const occupation = String(b.occupation || '').trim().slice(0, 80);

    if (!primaryPhone || primaryPhone.replace(/\D/g, '').length < 9 || location.length < 2) {
      res.status(400).json({
        needsDetails: true,
        email: gUser.email,
        full_name: fullName,
        error: 'Please fill in your Contact Phone Number and Location before continuing with Google Sign Up.'
      });
      return;
    }
    if (!b.age_confirmed) {
      res.status(400).json({ error: 'Please confirm age 18+ or guardian consent before submitting.' });
      return;
    }

    const phoneDup = await db.get<{ id: number }>('SELECT id FROM members WHERE phone = ? LIMIT 1', [primaryPhone]);
    if (phoneDup) {
      res.status(409).json({ error: 'An active client account already uses this phone number. Sign in with your phone number & password.' });
      return;
    }

    const validProduct = ACCOUNT_PRODUCT_PREFIX[productType] ? productType : 'Secure Savings';
    const appCode = `APP-${new Date().getUTCFullYear()}-${Date.now().toString().slice(-4)}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const now = nowTimestampISO();
    const randomPass = crypto.randomBytes(24).toString('hex');

    const info = await db.run(
      `INSERT INTO account_applications
       (application_code, full_legal_name, primary_phone, email, address_location, national_id, occupation, product_type,
        kyc_id_captured, kyc_details_checked, terms_accepted, comm_pref_recorded, sms_opt_in, preferred_channel,
        status, created_by_id, created_by_name, password_hash, pg_pass_hash, auth_provider, signup_source, opening_balance, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, 1, 1, 'SMS', 'PENDING_MANAGER', 0, ?, ?, ?, 'google', 'self_signup', 0, ?, ?)`,
      [
        appCode,
        fullName,
        primaryPhone,
        gUser.email,
        location,
        nationalId,
        occupation,
        validProduct,
        fullName,
        hashPassword(randomPass),
        hashPgPassword(randomPass),
        now,
        now
      ]
    );

    await logAuditEvent(
      { id: 0, name: fullName, role: 'public' },
      'CLIENT_GOOGLE_SIGNUP_SUBMITTED',
      'account_applications',
      appCode,
      '',
      { id: info.lastInsertRowid, email: gUser.email, product_type: validProduct }
    );

    res.status(201).json({
      success: true,
      id: info.lastInsertRowid,
      application_code: appCode,
      email: gUser.email,
      status: 'PENDING_MANAGER',
      message: `Google signup (${gUser.email}) submitted for Admin approval.`
    });
  })
);

app.get(
  '/api/public/signup-status',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const rawId = String(req.query.identifier || '').trim();
    if (!rawId) {
      res.status(400).json({ error: 'Enter your Application Code, Phone Number, or Email.' });
      return;
    }
    const normPhone = normalizePhone(rawId);
    const appRow = await db.get<Record<string, any>>(
      `SELECT application_code, full_legal_name, product_type, status, review_feedback, review_reason, generated_account_number, created_at, updated_at
       FROM account_applications
       WHERE upper(application_code) = upper(?)
          OR lower(trim(email)) = lower(?)
          OR (? <> '' AND (primary_phone = ? OR primary_phone = ?))
       ORDER BY id DESC LIMIT 1`,
      [rawId, rawId, normPhone, normPhone, rawId]
    );
    if (!appRow) {
      res.status(404).json({ found: false, error: 'No signup application found matching that reference.' });
      return;
    }
    const feedbackText = appRow.review_feedback || appRow.review_reason || '';
    const appPayload = {
      application_code: appRow.application_code,
      full_legal_name: appRow.full_legal_name,
      product_type: appRow.product_type,
      status: appRow.status,
      feedback: feedbackText,
      generated_account_number: appRow.generated_account_number || '',
      created_at: appRow.created_at,
      updated_at: appRow.updated_at
    };
    const statusUpper = String(appRow.status || 'PENDING_MANAGER').toUpperCase();
    const statusMsg =
      statusUpper === 'ACTIVE'
        ? 'Your client account is active! Sign in using your registered phone/email and password.'
        : statusUpper === 'REJECTED'
          ? 'This signup application was declined. Review the Admin feedback below.'
          : statusUpper === 'RETURNED_FOR_CORRECTION'
            ? 'Please review the Admin feedback below before resubmitting.'
            : 'Application is awaiting SHIMOGY Admin verification & activation.';
    res.json({
      found: true,
      ...appPayload,
      message: statusMsg,
      application: appPayload
    });
  })
);

app.post(
  '/api/member/login',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const { phone, email, identifier, password } = req.body || {};
    const rawId = String(email || phone || identifier || '').trim();
    const rawPass = String(password || '');
    if (!rawId || !rawPass) {
      res.status(400).json({ error: 'Phone number (or email) and password are required.' });
      return;
    }

    const lockKey = `member:${rawId.toLowerCase()}`;
    const lockSec = checkLoginLockout(lockKey);
    if (lockSec > 0) {
      res.status(429).json({ error: `Too many failed sign-in attempts. Try again in ${lockSec} seconds.` });
      return;
    }

    const isEmailInput = rawId.includes('@');
    const normPhone = normalizePhone(rawId);
    const candidates = isEmailInput
      ? await db.all<Record<string, any>>('SELECT * FROM members WHERE lower(trim(email)) = lower(?) ORDER BY id ASC', [rawId])
      : await db.all<Record<string, any>>('SELECT * FROM members WHERE phone = ? OR phone = ? ORDER BY id ASC', [
          normPhone,
          rawId
        ]);

    let matchedMember: Record<string, any> | undefined;
    for (const m of candidates) {
      if (await verifyMemberPassword(rawPass, m)) {
        matchedMember = m;
        break;
      }
    }

    for (const c of candidates) {
      if (Number(c.is_locked || 0) === 1) {
        res.status(403).json({
          locked: true,
          error: 'Your account is locked after 3 wrong password attempts. Contact Service Center to open your account.'
        });
        return;
      }
    }

    if (matchedMember) {
      clearFailedLogin(lockKey);
      if (Number(matchedMember.failed_login_attempts || 0) > 0) {
        await db.run('UPDATE members SET failed_login_attempts = 0 WHERE id = ?', [matchedMember.id]);
      }
      if (!matchedMember.pg_pass_hash) {
        const pgHash = hashPgPassword(rawPass);
        await db.run('UPDATE members SET pg_pass_hash = ? WHERE id = ?', [pgHash, matchedMember.id]);
      }
      const token = await createSession('member', Number(matchedMember.id), matchedMember.phone);
      setSessionCookie(req, res, token);
      res.json({ token, member: sanitizeMember(matchedMember) });
      return;
    }

    // Check if client has a pending / returned / rejected self-signup application
    const pendingApp = isEmailInput
      ? await db.get<Record<string, any>>(
          "SELECT * FROM account_applications WHERE lower(trim(email)) = lower(?) AND UPPER(status) <> 'ACTIVE' ORDER BY id DESC LIMIT 1",
          [rawId]
        )
      : await db.get<Record<string, any>>(
          "SELECT * FROM account_applications WHERE (primary_phone = ? OR primary_phone = ?) AND UPPER(status) <> 'ACTIVE' ORDER BY id DESC LIMIT 1",
          [normPhone, rawId]
        );
    if (pendingApp && (await verifyMemberPassword(rawPass, pendingApp))) {
      clearFailedLogin(lockKey);
      const stUpper = String(pendingApp.status || '').toUpperCase();
      const fbMsg = String(pendingApp.review_feedback || pendingApp.review_reason || '').trim();
      res.status(403).json({
        pendingApproval: true,
        status: pendingApp.status,
        application_code: pendingApp.application_code,
        feedback: fbMsg,
        error:
          stUpper === 'REJECTED'
            ? 'Your account application was declined by Admin.'
            : stUpper === 'RETURNED_FOR_CORRECTION'
            ? 'Admin requested corrections on your signup application.'
            : stUpper === 'APPROVED_PENDING_SETUP'
            ? 'Your signup is approved and awaiting final account activation by Operations.'
            : 'Your signup application is awaiting SHIMOGY Admin approval.'
      });
      return;
    }

    const fallbackMember = candidates[0] || null;
    const sbEmail = isEmailInput ? rawId.toLowerCase() : String(fallbackMember?.email || '').trim().toLowerCase();
    if (sbEmail) {
      const sbAuth = await verifySupabaseAuthPassword(sbEmail, rawPass);
      if (sbAuth) {
        const linkedMember =
          fallbackMember ||
          (await db.get<Record<string, any>>('SELECT * FROM members WHERE lower(trim(email)) = lower(?) ORDER BY id ASC LIMIT 1', [
            sbAuth.user.email
          ]));
        if (!linkedMember) {
          res.status(404).json({
            error: `Signed into auth (${sbAuth.user.email}), but no client ledger profile is linked to this email yet.`
          });
          return;
        }
        clearFailedLogin(lockKey);
        if (!linkedMember.pg_pass_hash) {
          await db.run('UPDATE members SET pg_pass_hash = ? WHERE id = ?', [hashPgPassword(rawPass), linkedMember.id]);
        }
        const token = `sb_mem_${sbAuth.access_token}`;
        setSessionCookie(req, res, token);
        res.json({
          token,
          refresh_token: sbAuth.refresh_token,
          supabaseAuth: true,
          member: sanitizeMember(linkedMember)
        });
        return;
      }
    }

    if (candidates.length > 0) {
      const m = candidates[0];
      const nextAttempts = Number(m.failed_login_attempts || 0) + 1;
      const shouldLock = nextAttempts >= 3;
      await db.run(
        'UPDATE members SET failed_login_attempts = ?, is_locked = ?, locked_at = ? WHERE id = ?',
        [nextAttempts, shouldLock ? 1 : 0, shouldLock ? nowTimestampISO() : '', m.id]
      );
      if (shouldLock) {
        await createSystemAlert({
          alertType: 'WRONG_PASSWORD_LOCKOUT',
          severity: 'HIGH',
          scope: 'client',
          actorType: 'member',
          actorId: Number(m.id),
          actorName: String(m.name || ''),
          actorIdentifier: String(m.phone || m.email || rawId),
          title: `Client Account Locked: ${m.name || rawId}`,
          details: `Account locked after 3 consecutive wrong password attempts (${rawId}).`
        });
        res.status(403).json({
          locked: true,
          error: 'Account locked after 3 wrong password attempts. Contact Service Center to open your account.'
        });
        return;
      }
      await createSystemAlert({
        alertType: 'WRONG_PASSWORD',
        severity: 'MEDIUM',
        scope: 'client',
        actorType: 'member',
        actorId: Number(m.id),
        actorName: String(m.name || ''),
        actorIdentifier: String(m.phone || m.email || rawId),
        title: `Failed Client Login (${nextAttempts}/3): ${m.name || rawId}`,
        details: `Wrong password attempt ${nextAttempts} of 3 for client account ${rawId}.`
      });
    }
    const attempts = recordFailedLogin(lockKey);
    if (attempts >= 3) {
      res.status(403).json({
        locked: true,
        error: 'Account locked after 3 wrong password attempts. Contact Service Center to open your account.'
      });
      return;
    }
    res.status(401).json({ error: `Invalid phone/email or password. Attempt ${attempts}/3 before account lockout.` });
  })
);

app.post(
  '/api/member/google-login',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const { idToken } = req.body || {};
    if (!idToken) {
      res.status(400).json({ error: 'Google verification token is required.' });
      return;
    }
    const gUser = await verifyFirebaseGoogleIdToken(String(idToken));
    if (!gUser) {
      res.status(401).json({ error: 'Unable to verify your Google account. Please try again.' });
      return;
    }
    const member = await db.get<Record<string, any>>(
      'SELECT * FROM members WHERE lower(email) = lower(?) LIMIT 1',
      [gUser.email]
    );
    if (!member) {
      const pendingApp = await db.get<Record<string, any>>(
        "SELECT * FROM account_applications WHERE lower(trim(email)) = lower(?) AND UPPER(status) <> 'ACTIVE' ORDER BY id DESC LIMIT 1",
        [gUser.email]
      );
      if (pendingApp) {
        res.status(403).json({
          pendingApproval: true,
          status: pendingApp.status,
          application_code: pendingApp.application_code,
          feedback: String(pendingApp.review_feedback || pendingApp.review_reason || ''),
          error:
            String(pendingApp.status || '').toUpperCase() === 'REJECTED'
              ? 'Your Google signup application was declined by Admin.'
              : 'Your Google signup application is awaiting SHIMOGY Admin approval.'
        });
        return;
      }
      res.status(404).json({
        needsSignup: true,
        email: gUser.email,
        full_name: gUser.name,
        error: `No SHIMOGY client account is linked to ${gUser.email}. Use "Sign Up" above to submit an account opening request with this Google email.`
      });
      return;
    }
    const token = await createSession('member', Number(member.id), member.phone);
    setSessionCookie(req, res, token);
    const profile = await getFullMemberProfile(Number(member.id));
    res.json({ token, member: profile || sanitizeMember(member) });
  })
);

app.get(
  '/api/member/me',
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    await sweepLoanReminders(Number(session.user_id));
    const profile = await getFullMemberProfile(Number(session.user_id));
    if (!profile) {
      res.status(404).json({ error: 'Client account not found.' });
      return;
    }
    res.json({ member: profile });
  })
);

app.post(
  '/api/member/pwa-test',
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const result = await sendPushToMember(Number(session.user_id), String(session.identifier || ''), {
      title: 'SHIMOGY Real-Time Alerts Active',
      body: 'Loan due countdowns, cycle alerts, and company updates will notify this device automatically.',
      url: './dashboard.html',
      tag: 'shimogy-test-' + session.user_id,
      category: 'test'
    });
    res.json({ success: true, delivered: result.sent });
  })
);

app.post(
  '/api/member/change-password',
  passwordLimiter,
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const { currentPassword, newPassword } = req.body || {};
    const curPass = String(currentPassword || '');
    const nextPass = String(newPassword || '');
    if (!curPass || !nextPass || nextPass.length < 4) {
      res.status(400).json({ error: 'Current password and a new password (min 4 chars) are required.' });
      return;
    }
    const member = await db.get<Record<string, any>>('SELECT * FROM members WHERE id = ?', [session.user_id]);
    if (!member) {
      res.status(404).json({ error: 'Client account not found.' });
      return;
    }

    const changedAt = nowTimestampISO();

    if (session.token.startsWith('sb_mem_')) {
      if (nextPass.length < 6) {
        res.status(400).json({ error: 'Supabase Auth passwords must be at least 6 characters.' });
        return;
      }
      const verifiedCur = await verifySupabaseAuthPassword(String(member.email || ''), curPass);
      if (!verifiedCur && !(await verifyMemberPassword(curPass, member))) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }
      const upd = await updateSupabaseAuthUser(session.token.slice(7), { password: nextPass });
      if (!upd.ok) {
        res.status(400).json({ error: upd.error || 'Could not update Supabase Auth password.' });
        return;
      }
      await db.transaction(async (tx) => {
        await tx.run(
          'UPDATE members SET password_hash = ?, pg_pass_hash = ?, password_updated_at = ?, password_changed_by = ? WHERE id = ?',
          [hashPassword(nextPass), hashPgPassword(nextPass), changedAt, 'Client', member.id]
        );
        await tx.run("DELETE FROM auth_sessions WHERE role = 'member' AND user_id = ? AND token <> ?", [
          member.id,
          session.token
        ]);
        await tx.run(
          `INSERT INTO client_password_changes (member_id, member_name, member_phone, member_email, changed_by, change_source, change_note, changed_at)
           VALUES (?, ?, ?, ?, 'Client', 'client_portal_supabase', 'Client updated their password via Client Dashboard.', ?)`,
          [member.id, member.name, member.phone, member.email || '', changedAt]
        );
      });
      res.json({ success: true, password_updated_at: changedAt });
      return;
    }

    if (!(await verifyMemberPassword(curPass, member))) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }

    await db.transaction(async (tx) => {
      await tx.run(
        'UPDATE members SET password_hash = ?, pg_pass_hash = ?, password_updated_at = ?, password_changed_by = ? WHERE id = ?',
        [hashPassword(nextPass), hashPgPassword(nextPass), changedAt, 'Client', member.id]
      );
      await tx.run("DELETE FROM auth_sessions WHERE role = 'member' AND user_id = ? AND token <> ?", [
        member.id,
        session.token
      ]);
      await tx.run(
        `INSERT INTO client_password_changes (member_id, member_name, member_phone, member_email, changed_by, change_source, change_note, changed_at)
         VALUES (?, ?, ?, ?, 'Client', 'client_portal', 'Client updated their password via Client Dashboard.', ?)`,
        [member.id, member.name, member.phone, member.email || '', changedAt]
      );
    });
    res.json({ success: true, password_updated_at: changedAt });
  })
);

app.post(
  '/api/member/preferences',
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const member = await db.get<Record<string, any>>('SELECT id, name, phone FROM members WHERE id = ?', [session.user_id]);
    if (!member) {
      res.status(404).json({ error: 'Client account not found.' });
      return;
    }
    const b = req.body || {};
    const smsOpt = b.sms_opt_in === false || b.sms_opt_in === 0 ? 0 : 1;
    const waOpt = b.whatsapp_opt_in ? 1 : 0;
    const promoOpt = b.promotional_opt_in === false || b.promotional_opt_in === 0 ? 0 : 1;
    const optedOut = b.opted_out ? 1 : 0;
    const preferredChannel = String(b.preferred_channel || 'SMS').toUpperCase() === 'WHATSAPP' ? 'WHATSAPP' : 'SMS';
    const normPhone = normalizePhone(String(member.phone || ''));
    const now = nowTimestampISO();

    await db.run(
      `INSERT INTO communications_consent (phone, member_id, member_name, sms_opt_in, whatsapp_opt_in, promotional_opt_in, preferred_channel, opted_out, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(phone) DO UPDATE SET
         member_id = excluded.member_id,
         member_name = excluded.member_name,
         sms_opt_in = excluded.sms_opt_in,
         whatsapp_opt_in = excluded.whatsapp_opt_in,
         promotional_opt_in = excluded.promotional_opt_in,
         preferred_channel = excluded.preferred_channel,
         opted_out = excluded.opted_out,
         updated_at = excluded.updated_at`,
      [normPhone, member.id, member.name, smsOpt, waOpt, promoOpt, preferredChannel, optedOut, now]
    );
    res.json({
      success: true,
      comm_consent: {
        phone: normPhone,
        sms_opt_in: smsOpt,
        whatsapp_opt_in: waOpt,
        promotional_opt_in: promoOpt,
        preferred_channel: preferredChannel,
        opted_out: optedOut
      }
    });
  })
);

// Exit public cycle or Stop custom cycle from Client Portal (ownership-verified)
app.post(
  '/api/member/cycles/:id/action',
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const id = parsePositiveId(req.params.id);
    const action = String((req.body && req.body.action) || '').toLowerCase();
    const reason = String((req.body && req.body.reason) || '').trim().slice(0, 500);
    if (!id || (action !== 'exit' && action !== 'stop')) {
      res.status(400).json({ error: 'Valid cycle ID and action (exit or stop) are required.' });
      return;
    }
    const member = await db.get<{ id: number; name: string; phone: string }>(
      'SELECT id, name, phone FROM members WHERE id = ?',
      [session.user_id]
    );
    const cycle = await db.get<Record<string, any>>('SELECT * FROM member_cycles WHERE id = ?', [id]);
    if (!cycle || !member) {
      res.status(404).json({ error: 'Cycle record not found.' });
      return;
    }
    const normMemberPhone = normalizePhone(member.phone);
    const ownsCycle = Number(cycle.member_id) === Number(member.id) || normalizePhone(cycle.member_phone) === normMemberPhone;
    if (!ownsCycle) {
      res.status(403).json({ error: 'You are not authorized to modify this cycle.' });
      return;
    }

    const currentStatus = String(cycle.status || 'active').toLowerCase();
    if (currentStatus === 'exited' || currentStatus === 'stopped' || currentStatus === 'completed') {
      res.status(400).json({ error: 'This cycle has already been closed.' });
      return;
    }
    if (currentStatus === 'exit_pending') {
      res.status(409).json({ error: 'Your cycle exit request is already awaiting admin approval.' });
      return;
    }

    // Check if other clients share this cycle
    const peerRows = await db.all<{ member_id: number | null; member_phone: string }>(
      `SELECT member_id, member_phone FROM member_cycles
       WHERE LOWER(TRIM(cycle_name)) = LOWER(TRIM(?))
         AND LOWER(COALESCE(status, 'active')) NOT IN ('exited', 'stopped')`,
      [String(cycle.cycle_name || '')]
    );
    const otherPeers = peerRows.filter((p) => {
      const pid = p.member_id !== null && p.member_id !== undefined ? Number(p.member_id) : null;
      const pPhone = normalizePhone(String(p.member_phone || ''));
      return !(pid !== null && pid === Number(member.id)) && pPhone !== normMemberPhone;
    });

    const requiresAdminApproval = true; // All cycle actions must be submitted and only hold once approved
    if (!requiresAdminApproval) {
      await db.run('UPDATE member_cycles SET status = ? WHERE id = ?', ['stopped', id]);
      res.json({
        success: true,
        status: 'stopped',
        pendingApproval: false,
        message: 'Custom cycle stopped successfully.'
      });
      return;
    }

    await db.transaction(async (tx) => {
      await tx.run('UPDATE member_cycles SET status = ? WHERE id = ?', ['exit_pending', id]);
      const existingPending = await tx.get<{ id: number }>(
        "SELECT id FROM cycle_exit_requests WHERE member_cycle_id = ? AND status = 'pending'",
        [id]
      );
      if (!existingPending) {
        await tx.run(
          `INSERT INTO cycle_exit_requests (member_cycle_id, member_id, member_phone, member_name, cycle_name, cycle_type, action_type, reason, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
          [
            id,
            member.id,
            member.phone,
            member.name || cycle.member_name || 'Client',
            String(cycle.cycle_name || ''),
            String(cycle.cycle_type || 'public').toLowerCase() === 'custom' ? 'custom' : 'public',
            action,
            reason
          ]
        );
      }
    });

    res.json({
      success: true,
      status: 'exit_pending',
      pendingApproval: true,
      message: 'Cycle exit request submitted. It will take effect once accepted by Admin.'
    });
  })
);

app.post(
  '/api/member/notifications/read-all',
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const member = await db.get<{ id: number; phone: string }>('SELECT id, phone FROM members WHERE id = ?', [session.user_id]);
    if (!member) {
      res.status(404).json({ error: 'Client account not found.' });
      return;
    }
    await db.run(
      "UPDATE client_notifications SET is_read = 1 WHERE member_id = ? OR (member_id IS NULL AND ? <> '' AND member_phone = ?)",
      [member.id, member.phone || '', member.phone || '']
    );
    res.json({ success: true });
  })
);

app.post(
  '/api/member/notifications/:id/read',
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid notification ID.' });
      return;
    }
    const member = await db.get<{ id: number; phone: string }>('SELECT id, phone FROM members WHERE id = ?', [session.user_id]);
    const notif = await db.get<{ id: number; member_id: number | null; member_phone: string }>(
      'SELECT id, member_id, member_phone FROM client_notifications WHERE id = ?',
      [id]
    );
    if (!notif || !member) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }
    const normSelfPhone = normalizePhone(member.phone);
    const ownsNotif =
      notif.member_id !== null && notif.member_id !== undefined
        ? Number(notif.member_id) === Number(member.id)
        : Boolean(normSelfPhone && normalizePhone(notif.member_phone) === normSelfPhone);
    if (!ownsNotif) {
      res.status(403).json({ error: 'You are not authorized to modify this notification.' });
      return;
    }
    await db.run('UPDATE client_notifications SET is_read = 1 WHERE id = ?', [id]);
    res.json({ success: true });
  })
);

// Client Portal Withdrawal Request (Zero balance/ledger change until Finance Execution)
app.post(
  '/api/member/withdraw',
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const member = await db.get<Record<string, any>>('SELECT * FROM members WHERE id = ?', [session.user_id]);
    if (!member) {
      res.status(404).json({ error: 'Client account not found.' });
      return;
    }
    const b = req.body || {};
    if (b.confirm_password !== undefined) {
      const okPass = await verifyMemberPassword(String(b.confirm_password || ''), member);
      if (!okPass) {
        res.status(401).json({ error: 'Incorrect password. Please enter your account password to confirm this withdrawal.' });
        return;
      }
    }
    const amountNum = toNonNegativeNumber(b.amount);
    if (!amountNum || amountNum <= 0) {
      res.status(400).json({ error: 'Withdrawal amount must be a positive UGX integer.' });
      return;
    }
    const chargeSetting = await db.get<{ value: string }>("SELECT value FROM site_settings WHERE key = 'withdrawal_charge_pct' LIMIT 1");
    const chargePct = Math.max(0, Math.min(50, Number(chargeSetting?.value || 5)));
    const chargeAmount = Math.round((amountNum * chargePct) / 100);
    const receivableAmount = Math.max(0, amountNum - chargeAmount);

    const savingsId = parsePositiveId(b.savings_id);
    const accountId = parsePositiveId(b.account_id);
    const normPhone = normalizePhone(String(member.phone || ''));
    const memberSavings = await db.all<Record<string, any>>(
      "SELECT * FROM savings WHERE member_id = ? OR (member_id IS NULL AND ? <> '' AND (member_phone = ? OR member_phone = ?))",
      [member.id, normPhone, member.phone || '', normPhone]
    );

    if (savingsId) {
      const targetSav = memberSavings.find((s) => Number(s.id) === savingsId);
      if (!targetSav) {
        res.status(404).json({ error: 'Selected savings record was not found.' });
        return;
      }
      const st = normalizeSavingsStatus(String(targetSav.account_type || ''), String(targetSav.status || ''));
      if (st === 'Locked') {
        res.status(409).json({
          error: 'Withdrawal blocked: Fixed Deposit accounts are Locked until maturity.'
        });
        return;
      }
      if (amountNum > Math.round(Number(targetSav.balance || 0))) {
        res.status(400).json({
          error: `Requested withdrawal (UGX ${amountNum.toLocaleString('en-US')}) exceeds available account balance (UGX ${Math.round(Number(targetSav.balance || 0)).toLocaleString('en-US')}).`
        });
        return;
      }
    } else {
      let availSavings = 0;
      let lockedSavings = 0;
      for (const s of memberSavings) {
        const st = normalizeSavingsStatus(String(s.account_type || ''), String(s.status || ''));
        if (st === 'Locked') lockedSavings += Math.round(Number(s.balance || 0));
        else if (st === 'Available') availSavings += Math.round(Number(s.balance || 0));
      }
      if (memberSavings.length > 0 && availSavings <= 0 && lockedSavings > 0) {
        res.status(409).json({
          error: 'Withdrawal blocked: Your funds are held in a Locked Fixed Account and cannot be withdrawn before maturity.'
        });
        return;
      }
      const accRows = await db.all<Record<string, any>>('SELECT * FROM accounts WHERE member_id = ?', [member.id]);
      const savingsAccounts = accRows.filter((a) => !String(a.product_type || '').toLowerCase().includes('loan'));
      const accTotal = savingsAccounts.reduce((acc, a) => acc + Math.round(Number(a.balance || 0)), 0);
      const maxWithdrawable = memberSavings.length > 0 ? availSavings : (accTotal || Math.round(Number(member.balance || 0)));
      if (amountNum > maxWithdrawable) {
        res.status(400).json({
          error: `Requested withdrawal (UGX ${amountNum.toLocaleString('en-US')}) exceeds withdrawable Available balance (UGX ${maxWithdrawable.toLocaleString('en-US')}).`
        });
        return;
      }
    }

    let chosenAccountId = accountId;
    let chosenAccountNum = '';
    if (chosenAccountId) {
      const acc = await db.get<{ id: number; account_number: string }>('SELECT id, account_number FROM accounts WHERE id = ? AND member_id = ?', [
        chosenAccountId,
        member.id
      ]);
      if (acc) chosenAccountNum = acc.account_number;
      else chosenAccountId = null;
    } else {
      const acc = await db.get<{ id: number; account_number: string }>('SELECT id, account_number FROM accounts WHERE member_id = ? ORDER BY id ASC LIMIT 1', [
        member.id
      ]);
      if (acc) {
        chosenAccountId = Number(acc.id);
        chosenAccountNum = acc.account_number;
      }
    }

    const rawChan = String(b.channel || 'MOMO').trim().toUpperCase();
    const proposedChannel = rawChan === 'CASH' ? 'CASH' : rawChan === 'BANK' ? 'BANK' : 'MOMO';
    const destination = String(b.destination || member.name || '').trim().slice(0, 160);
    const purpose = String(b.purpose || 'Client Portal withdrawal request').trim().slice(0, 400);
    const reqCode = `SG-WDR-${Date.now().toString().slice(-5)}${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
    const now = nowTimestampISO();

    const info = await db.run(
      `INSERT INTO transaction_requests
       (request_code, member_id, member_name, member_phone, account_id, account_number, service_code, transaction_type, amount, purpose, proposed_beneficiary, proposed_channel, intake_reference, supporting_docs_json, status, created_by_id, created_by_name, created_by_role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'secure_savings', 'withdrawal', ?, ?, ?, ?, '', '[]', 'PENDING', 0, ?, 'client', ?, ?)`,
      [
        reqCode,
        member.id,
        String(member.name || 'Client'),
        String(member.phone || ''),
        chosenAccountId || null,
        chosenAccountNum,
        amountNum,
        purpose,
        destination,
        proposedChannel,
        `${member.name || 'Client'} (Portal)`,
        now,
        now
      ]
    );

    await db.run(
      `INSERT INTO client_notifications (member_id, member_phone, notif_type, cycle_name, title, message, is_read)
       VALUES (?, ?, 'withdrawal_request', ?, ?, ?, 0)`,
      [
        member.id,
        member.phone,
        reqCode,
        'Withdrawal Request Submitted',
        `Your withdrawal request (${reqCode}) for UGX ${amountNum.toLocaleString('en-US')} via ${proposedChannel} is pending Manager review & Finance execution.`
      ]
    );

    await logAuditEvent(
      { id: Number(member.id), name: String(member.name), role: 'member' },
      'CLIENT_WITHDRAWAL_REQUESTED',
      'transaction_requests',
      reqCode,
      '',
      { amount: amountNum, channel: proposedChannel, ledger_impact: 'NONE' }
    );

    const created = await db.get('SELECT * FROM transaction_requests WHERE id = ?', [info.lastInsertRowid]);
    res.status(201).json({
      request: created,
      charge_pct: chargePct,
      charge_amount: chargeAmount,
      receivable_amount: receivableAmount,
      ledger_impact: 'NONE',
      message: `Withdrawal request submitted (Fee ${chargePct}%: UGX ${chargeAmount.toLocaleString('en-US')}, Receivable: UGX ${receivableAmount.toLocaleString('en-US')}).`
    });
  })
);

// Client Portal Deposit Request (Zero balance/ledger change until Manager Approval + Finance Execution)
app.post(
  '/api/member/deposit',
  submitLimiter,
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const member = await db.get<Record<string, any>>('SELECT * FROM members WHERE id = ?', [session.user_id]);
    if (!member) {
      res.status(404).json({ error: 'Client account not found.' });
      return;
    }
    const b = req.body || {};
    const amountNum = toNonNegativeNumber(b.amount);
    if (!amountNum || amountNum < 1000) {
      res.status(400).json({ error: 'Deposit amount must be at least UGX 1,000.' });
      return;
    }

    let chosenAccountId = parsePositiveId(b.account_id);
    let chosenAccountNum = String(b.account_number || '').trim();
    if (chosenAccountId) {
      const acc = await db.get<{ id: number; account_number: string }>('SELECT id, account_number FROM accounts WHERE id = ? AND member_id = ?', [
        chosenAccountId,
        member.id
      ]);
      if (acc) chosenAccountNum = acc.account_number;
      else chosenAccountId = null;
    } else if (chosenAccountNum) {
      const acc = await db.get<{ id: number; account_number: string }>('SELECT id, account_number FROM accounts WHERE account_number = ? AND member_id = ?', [
        chosenAccountNum,
        member.id
      ]);
      if (acc) chosenAccountId = Number(acc.id);
    }
    let targetMemberId = Number(member.id);
    let targetMemberName = String(member.name || 'Client');
    let targetMemberPhone = String(member.phone || '');
    const isOtherAccount = !!b.to_other_account || (b.other_account_number && String(b.other_account_number).trim().length > 0);
    if (isOtherAccount) {
      const otherAccNum = String(b.other_account_number || b.account_number || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
      if (!/^SIG-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(otherAccNum)) {
        res.status(400).json({ error: 'Enter a valid recipient account number in format SIG-XXXX-XXXX-XXXX.' });
        return;
      }
      const recipientAcc = await db.get<{ id: number; member_id: number; account_number: string; member_name: string }>(
        'SELECT id, member_id, account_number, member_name FROM accounts WHERE UPPER(account_number) = UPPER(?) LIMIT 1',
        [otherAccNum]
      );
      if (!recipientAcc) {
        res.status(404).json({ error: `Recipient account ${otherAccNum} was not found.` });
        return;
      }
      chosenAccountId = Number(recipientAcc.id);
      chosenAccountNum = recipientAcc.account_number;
      targetMemberId = Number(recipientAcc.member_id || member.id);
      targetMemberName = String(recipientAcc.member_name || member.name || 'Client');
      const recMem = await db.get<{ phone: string }>('SELECT phone FROM members WHERE id = ? LIMIT 1', [targetMemberId]);
      if (recMem && recMem.phone) targetMemberPhone = String(recMem.phone);
    } else if (!chosenAccountId) {
      const acc = await db.get<{ id: number; account_number: string }>('SELECT id, account_number FROM accounts WHERE member_id = ? ORDER BY id ASC LIMIT 1', [
        member.id
      ]);
      if (acc) {
        chosenAccountId = Number(acc.id);
        chosenAccountNum = acc.account_number;
      }
    }

    const fromAccount = String(b.from_account || '').trim().slice(0, 64);
    const rawChan = String(b.channel || 'MOMO').trim().toUpperCase();
    const proposedChannel = rawChan === 'CASH' ? 'CASH' : rawChan === 'BANK' ? 'BANK' : 'MOMO';
    const paymentPhone = String(b.payment_phone || b.momo_phone || '').trim().slice(0, 48);
    const bankAccountNo = String(b.bank_account_no || b.bank_account || '').trim().slice(0, 64);
    const bankName = String(b.bank_name || '').trim().slice(0, 64);
    const paySrc = proposedChannel === 'MOMO'
      ? (paymentPhone || fromAccount || String(b.payment_source || '').trim().slice(0, 64))
      : proposedChannel === 'BANK'
        ? (bankAccountNo || fromAccount || String(b.payment_source || '').trim().slice(0, 64))
        : fromAccount;
    if (proposedChannel === 'MOMO' && (paymentPhone || b.payment_source) && paySrc.replace(/\D/g, '').length < 9) {
      res.status(400).json({ error: 'Enter a valid Mobile Money phone number for this deposit.' });
      return;
    }
    if (proposedChannel === 'BANK' && (bankAccountNo || b.payment_source) && paySrc.replace(/[^A-Za-z0-9-]/g, '').length < 5) {
      res.status(400).json({ error: 'Enter a valid Bank Account Number for this bank deposit.' });
      return;
    }

    const rawRef = String(b.reference || b.intake_reference || '').trim().slice(0, 80);
    const intakeRef = proposedChannel === 'MOMO' && paySrc
      ? (rawRef ? `MoMo: ${paySrc} | Ref: ${rawRef}` : `MoMo: ${paySrc}`).slice(0, 120)
      : proposedChannel === 'BANK' && paySrc
        ? (rawRef ? `Bank Acc: ${bankName ? bankName + ' ' : ''}${paySrc} | Ref: ${rawRef}` : `Bank Acc: ${bankName ? bankName + ' ' : ''}${paySrc}`).slice(0, 120)
        : rawRef.slice(0, 120);

    const otherTag = isOtherAccount ? ` [Deposited by ${member.name || 'Client'} -> ${targetMemberName} (${chosenAccountNum})]` : '';
    const fromTag = fromAccount ? ` [From: ${fromAccount}]` : '';
    const baseNotes = String(b.notes || b.purpose || 'Client Portal deposit request').trim().slice(0, 260);
    const notes = proposedChannel === 'MOMO' && paySrc
      ? `${baseNotes}${fromTag}${otherTag} (MoMo No: ${paySrc})`.slice(0, 400)
      : proposedChannel === 'BANK' && paySrc
        ? `${baseNotes}${fromTag}${otherTag} (Bank Acc No: ${bankName ? bankName + ' - ' : ''}${paySrc})`.slice(0, 400)
        : `${baseNotes}${fromTag}${otherTag}`.slice(0, 400);

    const reqCode = `SG-DEP-${Date.now().toString().slice(-5)}${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
    const now = nowTimestampISO();

    const info = await db.run(
      `INSERT INTO transaction_requests
       (request_code, member_id, member_name, member_phone, account_id, account_number, service_code, transaction_type, amount, purpose, proposed_beneficiary, proposed_channel, intake_reference, supporting_docs_json, status, created_by_id, created_by_name, created_by_role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'secure_savings', 'deposit', ?, ?, ?, ?, ?, '[]', 'PENDING', 0, ?, 'client', ?, ?)`,
      [
        reqCode,
        targetMemberId,
        targetMemberName,
        targetMemberPhone,
        chosenAccountId || null,
        chosenAccountNum,
        amountNum,
        notes,
        targetMemberName,
        proposedChannel,
        intakeRef,
        `${member.name || 'Client'} (Portal)`,
        now,
        now
      ]
    );

    await db.run(
      `INSERT INTO client_notifications (member_id, member_phone, notif_type, cycle_name, title, message, is_read)
       VALUES (?, ?, 'deposit_request', ?, ?, ?, 0)`,
      [
        member.id,
        member.phone,
        reqCode,
        'Deposit Request Submitted',
        `Your deposit notification (${reqCode}) for UGX ${amountNum.toLocaleString('en-US')} via ${proposedChannel}${paySrc ? ` (${paySrc})` : ''} is awaiting verification & Finance posting.`
      ]
    );

    await logAuditEvent(
      { id: Number(member.id), name: String(member.name), role: 'member' },
      'CLIENT_DEPOSIT_REQUESTED',
      'transaction_requests',
      reqCode,
      '',
      { amount: amountNum, channel: proposedChannel, reference: intakeRef, ledger_impact: 'NONE' }
    );

    const created = await db.get('SELECT * FROM transaction_requests WHERE id = ?', [info.lastInsertRowid]);
    res.status(201).json({
      request: created,
      ledger_impact: 'NONE',
      message: 'Deposit request recorded. Your balance will update as soon as Finance verifies and posts the payment.'
    });
  })
);

// Client Portal Request Additional SHIMOGY Account (SIG-XXXX-XXXX-XXXX issued on Manager approval & activation)
app.post(
  '/api/member/accounts',
  submitLimiter,
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const member = await db.get<Record<string, any>>('SELECT * FROM members WHERE id = ?', [session.user_id]);
    if (!member) {
      res.status(404).json({ error: 'Client account not found.' });
      return;
    }
    const b = req.body || {};
    const requestedProduct = String(b.product_type || 'Secure Savings').trim().slice(0, 80);
    const validProduct = ACCOUNT_PRODUCT_PREFIX[requestedProduct] ? requestedProduct : 'Secure Savings';
    const notes = String(b.notes || b.purpose || '').trim().slice(0, 80);
    const serviceTeam = deriveServiceTeam(validProduct, '', b.service_team);
    const appCode = `APP-${new Date().getUTCFullYear()}-${Date.now().toString().slice(-4)}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const now = nowTimestampISO();

    const info = await db.run(
      `INSERT INTO account_applications
       (application_code, member_id, duplicate_match_id, full_legal_name, primary_phone, email, address_location, national_id, occupation, product_type, service_team,
        kyc_id_captured, kyc_details_checked, terms_accepted, comm_pref_recorded, sms_opt_in, preferred_channel,
        status, created_by_id, created_by_name, auth_provider, signup_source, opening_balance, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, 1, 1, 'SMS', 'PENDING_MANAGER', 0, ?, 'portal', 'client_portal', 0, ?, ?)`,
      [
        appCode,
        member.id,
        member.id,
        String(member.name || 'SHIMOGY Client'),
        String(member.phone || ''),
        String(member.email || ''),
        String(member.group_name || 'Kampala'),
        String(member.national_id || ''),
        notes,
        validProduct,
        serviceTeam,
        `${member.name || 'Client'} (Portal)`,
        now,
        now
      ]
    );

    await logAuditEvent(
      { id: Number(member.id), name: String(member.name), role: 'member' },
      'CLIENT_NEW_ACCOUNT_REQUESTED',
      'account_applications',
      appCode,
      '',
      { product_type: validProduct, service_team: serviceTeam }
    );

    const created = await db.get('SELECT * FROM account_applications WHERE id = ?', [info.lastInsertRowid]);
    res.status(201).json({
      success: true,
      application: created,
      application_code: appCode,
      status: 'PENDING_MANAGER',
      message: `Your ${validProduct} account request (${appCode}) has been submitted for Manager review and SIG account number activation.`
    });
  })
);

// Client Portal In-App Service Request (Zero WhatsApp requirement)
app.post(
  '/api/member/service-requests',
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const member = await db.get<Record<string, any>>('SELECT * FROM members WHERE id = ?', [session.user_id]);
    if (!member) {
      res.status(404).json({ error: 'Client account not found.' });
      return;
    }
    const b = req.body || {};
    const requestType = String(b.request_type || 'investment').trim().slice(0, 60);
    const title = String(b.title || requestType).trim().slice(0, 140);
    const notes = String(b.notes || '').trim().slice(0, 600);
    const amount = b.amount ? toNonNegativeNumber(b.amount, 0) : 0;
    const detailsPayload = {
      source: 'client_portal',
      member_id: member.id,
      title,
      amount: amount || 0,
      notes,
      ...(typeof b.details === 'object' && b.details !== null ? b.details : {})
    };

    const info = await db.run(
      `INSERT INTO service_requests (request_type, applicant_name, applicant_phone, details_json, age_confirmed, guardian_name, status)
       VALUES (?, ?, ?, ?, 1, '', 'pending')`,
      [requestType, String(member.name || 'Client'), String(member.phone || ''), JSON.stringify(detailsPayload)]
    );

    await logAuditEvent(
      { id: Number(member.id), name: String(member.name), role: 'member' },
      'CLIENT_SERVICE_REQUEST_CREATED',
      'service_requests',
      info.lastInsertRowid,
      '',
      { request_type: requestType }
    );

    const row = await db.get('SELECT * FROM service_requests WHERE id = ?', [info.lastInsertRowid]);
    res.status(201).json({
      request: row,
      message: 'Service request received by Operations Desk.'
    });
  })
);

app.post(
  '/api/logout',
  asyncHandler(async (req, res) => {
    const session = await getSessionFromHeader(req);
    if (session) {
      if (session.token.startsWith('sb_adm_') || session.token.startsWith('sb_mem_')) {
        const jwt = session.token.slice(7).trim();
        const cacheKey = crypto.createHash('sha256').update(jwt).digest('hex');
        sbTokenCache.delete(cacheKey);
      } else {
        await db.run('DELETE FROM auth_sessions WHERE token = ?', [session.token]);
      }
    }
    clearSessionCookie(req, res);
    res.json({ success: true });
  })
);

function hashResetCode(code: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const digest = crypto.createHash('sha256').update(`${salt}:${code}`).digest('hex');
  return `${salt}:${digest}`;
}

function verifyResetCode(code: string, stored: string): boolean {
  if (!code || !stored || !stored.includes(':')) return false;
  const [salt, expected] = stored.split(':');
  if (!salt || !expected || !/^[0-9a-f]+$/i.test(expected)) return false;
  const actual = crypto.createHash('sha256').update(`${salt}:${code}`).digest('hex');
  return timingSafeStringEqual(actual, expected);
}

async function triggerSupabaseRecoveryEmail(email: string): Promise<boolean> {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !SUPABASE_URL || !SUPABASE_ANON_KEY) return false;
  try {
    const resp = await fetch(`${SUPABASE_URL}/auth/v1/recover`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email: cleanEmail }),
      signal: AbortSignal.timeout(6000)
    });
    return resp.ok;
  } catch {
    return false;
  }
}

app.post(
  '/api/auth/request-password-reset',
  passwordLimiter,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const accountType = String(b.accountType || b.account_type || 'member').trim().toLowerCase() === 'admin' ? 'admin' : 'member';
    const rawIdentifier = String(b.identifier || '').trim();
    if (!rawIdentifier) {
      res.status(400).json({ error: 'Please enter your registered email address or phone number.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const resetCode = String(crypto.randomInt(100000, 999999));
    const resetLinkToken = crypto.randomBytes(24).toString('hex');
    const codeHash = hashResetCode(resetCode);
    const linkTokenHash = hashResetCode(resetLinkToken);
    let recoveryEmailSent = false;

    if (accountType === 'admin') {
      const cleanEmail = rawIdentifier.toLowerCase();
      const admin = await db.get<Record<string, any>>(
        'SELECT id, email, name, is_active FROM admin_users WHERE lower(email) = lower(?) LIMIT 1',
        [cleanEmail]
      );
      if (admin && Number(admin.is_active ?? 1) === 1) {
        await db.run(
          "UPDATE password_reset_tokens SET used_at = ? WHERE account_type = 'admin' AND user_id = ? AND used_at = ''",
          [nowIso, Number(admin.id)]
        );
        await db.run(
          `INSERT INTO password_reset_tokens (account_type, user_id, identifier, code_hash, reset_token_hash, delivery_channel, issued_by, attempts, expires_at, used_at)
           VALUES ('admin', ?, ?, ?, ?, 'email_and_code', 'self', 0, ?, '')`,
          [Number(admin.id), cleanEmail, codeHash, linkTokenHash, expiresAt]
        );
        recoveryEmailSent = await triggerSupabaseRecoveryEmail(cleanEmail);
        await logAuditEvent(
          { id: Number(admin.id), name: String(admin.name || cleanEmail), role: 'admin' },
          'ADMIN_PASSWORD_RESET_REQUESTED',
          'admin_users',
          admin.id
        );
      }
      res.json({
        success: true,
        emailDispatched: recoveryEmailSent,
        expiresInMinutes: 15,
        message: 'If that staff/administrator email is active, an expiring 6-digit recovery code and email reset notice have been issued (valid for 15 minutes). Contact your Managing Director if you need direct desk assistance.'
      });
      return;
    }

    // Client ("member") reset request
    const isEmail = rawIdentifier.includes('@');
    const cleanEmail = rawIdentifier.toLowerCase();
    const normPhone = normalizePhone(rawIdentifier);
    const member = isEmail
      ? await db.get<Record<string, any>>('SELECT * FROM members WHERE lower(trim(email)) = lower(?) LIMIT 1', [cleanEmail])
      : await db.get<Record<string, any>>('SELECT * FROM members WHERE phone = ? OR phone = ? LIMIT 1', [normPhone, rawIdentifier]);

    if (member && String(member.status || 'active').toLowerCase() !== 'deleted') {
      await db.run(
        "UPDATE password_reset_tokens SET used_at = ? WHERE account_type = 'member' AND user_id = ? AND used_at = ''",
        [nowIso, Number(member.id)]
      );
      await db.run(
        `INSERT INTO password_reset_tokens (account_type, user_id, identifier, code_hash, reset_token_hash, delivery_channel, issued_by, attempts, expires_at, used_at)
         VALUES ('member', ?, ?, ?, ?, 'sms_or_desk', 'self', 0, ?, '')`,
        [Number(member.id), String(member.phone || cleanEmail), codeHash, linkTokenHash, expiresAt]
      );
      if (member.email) {
        recoveryEmailSent = await triggerSupabaseRecoveryEmail(String(member.email));
      }
      if (member.phone) {
        try {
          await dispatchClientMessage({
            category: 'password_reset',
            recipientPhone: String(member.phone),
            recipientName: String(member.name || 'Client'),
            body: `SHIMOGY Password Reset Code: ${resetCode}. Valid for 15 minutes. Do not share this code with anyone.`,
            senderName: 'SHIMOGY Security',
            isTransactional: true,
            includeWhatsappFallback: true
          });
        } catch {}
      }
      await logAuditEvent(
        { id: Number(member.id), name: String(member.name || 'Client'), role: 'member' },
        'CLIENT_PASSWORD_RESET_REQUESTED',
        'members',
        member.id
      );
    }

    res.json({
      success: true,
      emailDispatched: recoveryEmailSent,
      expiresInMinutes: 15,
      message: 'If a client account matches that phone number or email, an expiring 6-digit password reset code has been dispatched (valid for 15 minutes). If you do not receive an SMS/email, ask SHIMOGY Admin (+256 752 259 416) to issue your one-time recovery code.'
    });
  })
);

app.post(
  '/api/auth/confirm-password-reset',
  passwordLimiter,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const accountType = String(b.accountType || b.account_type || 'member').trim().toLowerCase() === 'admin' ? 'admin' : 'member';
    const rawIdentifier = String(b.identifier || '').trim();
    const resetCode = String(b.resetCode || b.code || '').trim();
    const resetToken = String(b.resetToken || b.token || '').trim();
    const newPassword = String(b.newPassword || b.new_password || b.password || '');

    if (!rawIdentifier || (!/^\d{6}$/.test(resetCode) && resetToken.length < 32)) {
      res.status(400).json({ error: 'Enter your registered identifier and a valid 6-digit recovery code or reset link token.' });
      return;
    }

    const minLen = accountType === 'admin' ? 8 : 6;
    if (newPassword.length < minLen) {
      res.status(400).json({ error: `New password must be at least ${minLen} characters.` });
      return;
    }

    const nowIso = new Date().toISOString();

    if (accountType === 'admin') {
      const cleanEmail = rawIdentifier.toLowerCase();
      const admin = await db.get<Record<string, any>>(
        'SELECT * FROM admin_users WHERE lower(email) = lower(?) LIMIT 1',
        [cleanEmail]
      );
      if (!admin || Number(admin.is_active ?? 1) === 0) {
        res.status(400).json({ error: 'Invalid or expired recovery code.' });
        return;
      }
      const tokenRow = await db.get<Record<string, any>>(
        "SELECT * FROM password_reset_tokens WHERE account_type = 'admin' AND user_id = ? AND used_at = '' AND expires_at > ? ORDER BY id DESC LIMIT 1",
        [Number(admin.id), nowIso]
      );
      if (!tokenRow || Number(tokenRow.attempts || 0) >= 5) {
        res.status(400).json({ error: 'Recovery code/link expired or locked. Request a new recovery code.' });
        return;
      }
      const codeMatches = /^\d{6}$/.test(resetCode) && verifyResetCode(resetCode, String(tokenRow.code_hash || ''));
      const linkMatches = resetToken.length >= 32 && verifyResetCode(resetToken, String(tokenRow.reset_token_hash || ''));
      if (!codeMatches && !linkMatches) {
        await db.run('UPDATE password_reset_tokens SET attempts = attempts + 1 WHERE id = ?', [tokenRow.id]);
        res.status(400).json({ error: 'Incorrect recovery code or expired reset link.' });
        return;
      }
      await db.transaction(async (tx) => {
        await tx.run('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?', [nowIso, tokenRow.id]);
        await tx.run('UPDATE admin_users SET password_hash = ? WHERE id = ?', [hashPassword(newPassword), admin.id]);
        await tx.run("DELETE FROM auth_sessions WHERE role <> 'member' AND user_id = ?", [admin.id]);
      });
      await syncSupabaseAuthStaffUserByAdminApi(cleanEmail, {
        password: newPassword,
        name: String(admin.name || ''),
        role: String(admin.role || 'admin'),
        staff_code: String(admin.staff_code || '')
      });
      await logAuditEvent(
        { id: Number(admin.id), name: String(admin.name || admin.email), role: String(admin.role || 'admin') },
        'ADMIN_PASSWORD_RESET_CONFIRMED',
        'admin_users',
        admin.id
      );
      res.json({ success: true, message: 'Staff password updated successfully. You may now sign in with your new password.' });
      return;
    }

    // Client confirm
    const isEmail = rawIdentifier.includes('@');
    const cleanEmail = rawIdentifier.toLowerCase();
    const normPhone = normalizePhone(rawIdentifier);
    const member = isEmail
      ? await db.get<Record<string, any>>('SELECT * FROM members WHERE lower(trim(email)) = lower(?) LIMIT 1', [cleanEmail])
      : await db.get<Record<string, any>>('SELECT * FROM members WHERE phone = ? OR phone = ? LIMIT 1', [normPhone, rawIdentifier]);

    if (!member) {
      res.status(400).json({ error: 'Invalid or expired recovery code.' });
      return;
    }
    const tokenRow = await db.get<Record<string, any>>(
      "SELECT * FROM password_reset_tokens WHERE account_type = 'member' AND user_id = ? AND used_at = '' AND expires_at > ? ORDER BY id DESC LIMIT 1",
      [Number(member.id), nowIso]
    );
    if (!tokenRow || Number(tokenRow.attempts || 0) >= 5) {
      res.status(400).json({ error: 'Recovery code/link expired or locked. Request a new code or contact SHIMOGY Admin.' });
      return;
    }
    const codeMatches = /^\d{6}$/.test(resetCode) && verifyResetCode(resetCode, String(tokenRow.code_hash || ''));
    const linkMatches = resetToken.length >= 32 && verifyResetCode(resetToken, String(tokenRow.reset_token_hash || ''));
    if (!codeMatches && !linkMatches) {
      await db.run('UPDATE password_reset_tokens SET attempts = attempts + 1 WHERE id = ?', [tokenRow.id]);
      res.status(400).json({ error: 'Incorrect recovery code or expired reset link.' });
      return;
    }
    const changedAt = nowTimestampISO();
    await db.transaction(async (tx) => {
      await tx.run('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?', [nowIso, tokenRow.id]);
      await tx.run(
        'UPDATE members SET password_hash = ?, pg_pass_hash = ?, password_updated_at = ?, password_changed_by = ? WHERE id = ?',
        [hashPassword(newPassword), hashPgPassword(newPassword), changedAt, 'Client Reset', member.id]
      );
      await tx.run("DELETE FROM auth_sessions WHERE role = 'member' AND user_id = ?", [member.id]);
      await tx.run(
        `INSERT INTO client_password_changes (member_id, member_name, member_phone, member_email, changed_by, change_source, change_note, changed_at)
         VALUES (?, ?, ?, ?, 'Client', 'self_reset_code', 'Client reset password using verified expiring recovery credential.', ?)`,
        [member.id, member.name, member.phone, member.email || '', changedAt]
      );
    });
    res.json({ success: true, message: 'Client password updated successfully. You may now sign in with your new password.' });
  })
);

app.post(
  '/api/auth/refresh',
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const refreshToken = String(b.refresh_token || b.refreshToken || '').trim();
    if (!refreshToken) {
      res.status(400).json({ error: 'Refresh token is required.' });
      return;
    }
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
      res.status(503).json({ error: 'Session refresh is temporarily unavailable. Please sign in again.' });
      return;
    }

    const cookieToken = parseCookies(req).shimogy_session || '';
    const authHeader = String(req.headers.authorization || '');
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const hintToken = bearerToken || cookieToken;
    const requestedType = String(b.accountType || b.account_type || '').trim().toLowerCase();
    const isAdminRefresh =
      requestedType === 'admin' ||
      requestedType === 'staff' ||
      (!requestedType && hintToken.startsWith('sb_adm_'));

    const sbResp = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
      signal: AbortSignal.timeout(6000)
    }).catch(() => null);

    if (!sbResp || !sbResp.ok) {
      res.status(401).json({ error: 'Session refresh expired. Please sign in again.' });
      return;
    }

    const sbData = (await sbResp.json().catch(() => ({}))) as Record<string, any>;
    const accessToken = String(sbData?.access_token || '').trim();
    const nextRefreshToken = String(sbData?.refresh_token || refreshToken).trim();
    const sbEmail = String(sbData?.user?.email || '').trim().toLowerCase();
    if (!accessToken || !sbEmail) {
      res.status(401).json({ error: 'Invalid refreshed Auth session.' });
      return;
    }

    const verified: VerifiedSupabaseUser = {
      id: String(sbData?.user?.id || ''),
      email: sbEmail,
      name: String(sbData?.user?.user_metadata?.full_name || sbData?.user?.user_metadata?.name || '').trim(),
      isMetadataAdmin: String(sbData?.user?.app_metadata?.role || '').toLowerCase() === 'admin'
    };
    sbTokenCache.set(crypto.createHash('sha256').update(accessToken).digest('hex'), {
      user: verified,
      expiresAt: Date.now() + 45_000
    });

    if (isAdminRefresh) {
      const admin = await ensureAdminRowForEmail(verified.email, verified.name, verified.isMetadataAdmin);
      if (!admin || Number(admin.is_active ?? 1) === 0) {
        res.status(403).json({ error: 'This staff account is inactive or unauthorized.' });
        return;
      }
      const staffRole = STAFF_ROLES.has(String(admin.role || 'admin').toLowerCase())
        ? String(admin.role || 'admin').toLowerCase()
        : 'admin';
      const token = `sb_adm_${accessToken}`;
      setSessionCookie(req, res, token);
      res.json({
        token,
        refresh_token: nextRefreshToken,
        department: normalizeDepartmentKey(staffRole),
        admin: {
          id: admin.id,
          email: admin.email,
          name: admin.name,
          role: staffRole,
          approval_limit: Number(admin.approval_limit || 0),
          staff_code: admin.staff_code || '',
          service_team: admin.service_team || ''
        }
      });
      return;
    }

    const member = await db.get<Record<string, any>>(
      'SELECT id, phone, name, email FROM members WHERE lower(trim(email)) = lower(?) LIMIT 1',
      [verified.email]
    );
    if (!member) {
      res.status(404).json({ error: 'Client profile not found for this Auth email.' });
      return;
    }
    const token = `sb_mem_${accessToken}`;
    setSessionCookie(req, res, token);
    res.json({ token, refresh_token: nextRefreshToken });
  })
);

// ============================================================
// ADMIN AUTH & MANAGEMENT API
// ============================================================

app.get(
  '/api/admin/setup-status',
  asyncHandler(async (_req, res) => {
    const status = await getAdminSetupStatus();
    res.json(status);
  })
);

app.post(
  '/api/admin/setup-claim',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const status = await getAdminSetupStatus();
    if (!status.setupRequired) {
      res.status(403).json({ error: 'Administrator password setup has already been completed.' });
      return;
    }
    const cleanEmail = String((req.body && req.body.email) || status.emails[0] || '').trim().toLowerCase();
    const cleanPass = String((req.body && req.body.password) || '');
    if (!cleanEmail || !status.emails.includes(cleanEmail)) {
      res.status(400).json({ error: 'Select a recognized administrator email address to claim.' });
      return;
    }
    if (cleanPass.length < 8) {
      res.status(400).json({ error: 'Initial administrator password must be at least 8 characters.' });
      return;
    }
    const admin = await db.get<Record<string, any>>(
      'SELECT * FROM admin_users WHERE lower(email) = lower(?)',
      [cleanEmail]
    );
    if (!admin) {
      res.status(404).json({ error: 'Administrator record not found.' });
      return;
    }
    let sbProv: { ok: boolean; emailConfirmed?: boolean; error?: string } = { ok: false, emailConfirmed: false };
    const hasSupabase = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
    if (hasSupabase) {
      sbProv = await provisionSupabaseAuthStaffUser({
        email: cleanEmail,
        password: cleanPass,
        name: String(admin.name || 'SHIMOGY Administrator'),
        role: String(admin.role || 'admin'),
        staff_code: String(admin.staff_code || '')
      });
    }
    await db.run('UPDATE admin_users SET password_hash = ? WHERE id = ?', [hashPassword(cleanPass), admin.id]);
    let token = '';
    if (hasSupabase && sbProv.ok && sbProv.emailConfirmed) {
      const sbLogin = await verifySupabaseAuthPasswordDetailed(cleanEmail, cleanPass);
      if (sbLogin.ok) token = `sb_adm_${sbLogin.session.access_token}`;
    }
    if (!token) {
      token = await createSession(String(admin.role || 'admin').toLowerCase(), Number(admin.id), admin.email);
    }
    setSessionCookie(req, res, token);
    res.json({
      success: true,
      token,
      supabaseAuthCreated: Boolean(hasSupabase && sbProv.ok),
      emailConfirmationRequired: false,
      department: normalizeDepartmentKey(String(admin.role || 'admin').toLowerCase()),
      admin: {
        id: admin.id,
        email: admin.email,
        name: admin.name,
        role: String(admin.role || 'admin').toLowerCase(),
        approval_limit: Number(admin.approval_limit || 0),
        staff_code: admin.staff_code || '',
        service_team: admin.service_team || ''
      }
    });
  })
);

app.post(
  '/api/admin/login',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const cleanEmail = String(email).trim().toLowerCase();
    const rawPass = String(password);

    const lockKey = `staff:${cleanEmail}`;
    const lockSec = checkLoginLockout(lockKey);
    if (lockSec > 0) {
      res.status(429).json({ error: `Too many failed sign-in attempts. Try again in ${lockSec} seconds.` });
      return;
    }

    const admin = await db.get<Record<string, any>>(
      'SELECT * FROM admin_users WHERE lower(email) = lower(?)',
      [cleanEmail]
    );

    if (admin && (Number(admin.is_active ?? 1) === 0 || Number(admin.is_locked ?? 0) === 1)) {
      res.status(403).json({
        locked: true,
        error: 'This staff account is locked or disabled. Contact Service Center / MD to reopen your account.'
      });
      return;
    }

    const hasSupabase = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

    // 1. Primary path: verify staff credentials against Supabase Auth when configured
    const sbResult = hasSupabase
      ? await verifySupabaseAuthPasswordDetailed(cleanEmail, rawPass)
      : { ok: false as const, emailNotConfirmed: false, errorCode: 'not_configured', errorMessage: 'Authentication service is temporarily unavailable.' };
    if (sbResult.ok) {
      const sbAuth = sbResult.session;
      const authorizedAdmin =
        admin ||
        (await ensureAdminRowForEmail(sbAuth.user.email, sbAuth.user.name, sbAuth.user.isMetadataAdmin));
      if (!authorizedAdmin || Number(authorizedAdmin.is_active ?? 1) === 0) {
        res.status(403).json({
          error: `This account (${sbAuth.user.email}) is not authorized or has been removed from SHIMOGY staff.`
        });
        return;
      }
      clearFailedLogin(lockKey);
      if (
        !authorizedAdmin.password_hash ||
        String(authorizedAdmin.password_hash).startsWith('unclaimed:') ||
        String(authorizedAdmin.password_hash) === 'supabase_auth'
      ) {
        await db.run('UPDATE admin_users SET password_hash = ? WHERE id = ?', [
          hashPassword(rawPass),
          authorizedAdmin.id
        ]);
      }
      const staffRole = STAFF_ROLES.has(String(authorizedAdmin.role || 'admin').toLowerCase())
        ? String(authorizedAdmin.role || 'admin').toLowerCase()
        : 'admin';
      const token = `sb_adm_${sbAuth.access_token}`;
      setSessionCookie(req, res, token);
      await logAuditEvent(
        { id: Number(authorizedAdmin.id), name: String(authorizedAdmin.name), role: staffRole },
        'STAFF_LOGIN_SUPABASE',
        'admin_users',
        authorizedAdmin.id,
        '',
        { email: authorizedAdmin.email, role: staffRole }
      );
      res.json({
        token,
        refresh_token: sbAuth.refresh_token,
        supabaseAuth: true,
        department: normalizeDepartmentKey(staffRole),
        admin: {
          id: authorizedAdmin.id,
          email: authorizedAdmin.email,
          name: authorizedAdmin.name,
          role: staffRole,
          approval_limit: Number(authorizedAdmin.approval_limit || 0),
          staff_code: authorizedAdmin.staff_code || '',
          service_team: authorizedAdmin.service_team || ''
        }
      });
      return;
    }

    // 2. Verified database password or ADMIN_PASSWORD match (supports both DB-only and Supabase Auth migration)
    const envPass = String(process.env.ADMIN_PASSWORD || '').trim();
    const hasEnvPass = Boolean(envPass && envPass !== 'CHANGE_ME_ON_DEPLOY');
    const envOverrideMatch =
      hasEnvPass && getBootstrappedAdminEmails().has(cleanEmail) && timingSafeStringEqual(rawPass, envPass);
    const legacyHashMatch = Boolean(admin && verifyPassword(rawPass, admin.password_hash));

    if (!sbResult.ok && sbResult.emailNotConfirmed && db.mode === 'postgres') {
      try {
        const cRow = await db.get<{ res?: { ok?: boolean; confirmed?: boolean } }>(
          'SELECT public.staff_portal_confirm_and_verify(?, ?) AS res',
          [cleanEmail, rawPass]
        );
        if (cRow?.res?.confirmed) {
          const confirmedSb = await verifySupabaseAuthPasswordDetailed(cleanEmail, rawPass);
          if (confirmedSb.ok) {
            const sbAuth = confirmedSb.session;
            const authorizedAdmin =
              admin ||
              (await ensureAdminRowForEmail(sbAuth.user.email, sbAuth.user.name, sbAuth.user.isMetadataAdmin));
            if (authorizedAdmin && Number(authorizedAdmin.is_active ?? 1) !== 0) {
              clearFailedLogin(lockKey);
              if (
                !authorizedAdmin.password_hash ||
                String(authorizedAdmin.password_hash).startsWith('unclaimed:') ||
                String(authorizedAdmin.password_hash) === 'supabase_auth'
              ) {
                await db.run('UPDATE admin_users SET password_hash = ? WHERE id = ?', [
                  hashPassword(rawPass),
                  authorizedAdmin.id
                ]);
              }
              const staffRole = STAFF_ROLES.has(String(authorizedAdmin.role || 'admin').toLowerCase())
                ? String(authorizedAdmin.role || 'admin').toLowerCase()
                : 'admin';
              const token = `sb_adm_${sbAuth.access_token}`;
              setSessionCookie(req, res, token);
              res.json({
                token,
                refresh_token: sbAuth.refresh_token,
                supabaseAuth: true,
                department: normalizeDepartmentKey(staffRole),
                admin: {
                  id: authorizedAdmin.id,
                  email: authorizedAdmin.email,
                  name: authorizedAdmin.name,
                  role: staffRole,
                  approval_limit: Number(authorizedAdmin.approval_limit || 0),
                  staff_code: authorizedAdmin.staff_code || '',
                  service_team: authorizedAdmin.service_team || ''
                }
              });
              return;
            }
          }
        }
      } catch {}
    }

    if (admin && (envOverrideMatch || legacyHashMatch)) {
      if (
        envOverrideMatch &&
        (!admin.password_hash ||
          String(admin.password_hash).startsWith('unclaimed:') ||
          String(admin.password_hash) === 'supabase_auth')
      ) {
        await db.run('UPDATE admin_users SET password_hash = ? WHERE id = ?', [hashPassword(rawPass), admin.id]);
      }
      if (hasSupabase && (legacyHashMatch || envOverrideMatch) && rawPass.length >= 8) {
        const migrated = await provisionSupabaseAuthStaffUser({
          email: cleanEmail,
          password: rawPass,
          name: String(admin.name || 'SHIMOGY Staff'),
          role: String(admin.role || 'admin'),
          staff_code: String(admin.staff_code || '')
        });
        if (migrated.ok && migrated.emailConfirmed) {
          const retrySb = await verifySupabaseAuthPasswordDetailed(cleanEmail, rawPass);
          if (retrySb.ok) {
            clearFailedLogin(lockKey);
            const staffRole = STAFF_ROLES.has(String(admin.role || 'admin').toLowerCase())
              ? String(admin.role || 'admin').toLowerCase()
              : 'admin';
            const token = `sb_adm_${retrySb.session.access_token}`;
            setSessionCookie(req, res, token);
            await logAuditEvent(
              { id: Number(admin.id), name: String(admin.name), role: staffRole },
              'STAFF_LOGIN_SUPABASE_MIGRATED',
              'admin_users',
              admin.id,
              '',
              { email: admin.email, role: staffRole }
            );
            res.json({
              token,
              refresh_token: retrySb.session.refresh_token,
              supabaseAuth: true,
              department: normalizeDepartmentKey(staffRole),
              admin: {
                id: admin.id,
                email: admin.email,
                name: admin.name,
                role: staffRole,
                approval_limit: Number(admin.approval_limit || 0),
                staff_code: admin.staff_code || '',
                service_team: admin.service_team || ''
              }
            });
            return;
          }
        }
      }
      clearFailedLogin(lockKey);
      const staffRole = STAFF_ROLES.has(String(admin.role || 'admin').toLowerCase())
        ? String(admin.role || 'admin').toLowerCase()
        : 'admin';
      const token = await createSession(staffRole, Number(admin.id), admin.email);
      setSessionCookie(req, res, token);
      await logAuditEvent(
        { id: Number(admin.id), name: String(admin.name), role: staffRole },
        'STAFF_LOGIN',
        'admin_users',
        admin.id,
        '',
        { email: admin.email, role: staffRole }
      );
      res.json({
        token,
        department: normalizeDepartmentKey(staffRole),
        admin: {
          id: admin.id,
          email: admin.email,
          name: admin.name,
          role: staffRole,
          approval_limit: Number(admin.approval_limit || 0),
          staff_code: admin.staff_code || '',
          service_team: admin.service_team || ''
        }
      });
      return;
    }

    if (admin) {
      const nextAttempts = Number(admin.failed_login_attempts || 0) + 1;
      const shouldLock = nextAttempts >= 3;
      await db.run(
        'UPDATE admin_users SET failed_login_attempts = ?, is_locked = ?, locked_at = ? WHERE id = ?',
        [nextAttempts, shouldLock ? 1 : 0, shouldLock ? nowTimestampISO() : '', admin.id]
      );
      await createSystemAlert({
        alertType: shouldLock ? 'STAFF_WRONG_PASSWORD_LOCKOUT' : 'STAFF_WRONG_PASSWORD',
        severity: shouldLock ? 'CRITICAL' : 'HIGH',
        scope: 'staff',
        actorType: 'staff',
        actorId: Number(admin.id),
        actorName: String(admin.name || cleanEmail),
        actorIdentifier: cleanEmail,
        actorRole: String(admin.role || ''),
        title: shouldLock ? `Staff Account Locked: ${admin.name || cleanEmail}` : `Failed Staff Login (${nextAttempts}/3): ${admin.name || cleanEmail}`,
        details: shouldLock
          ? `Staff account locked after 3 consecutive wrong password attempts (${cleanEmail}).`
          : `Wrong password attempt ${nextAttempts} of 3 for staff account ${cleanEmail}.`
      });
      if (shouldLock) {
        res.status(403).json({
          locked: true,
          error: 'Account locked after 3 wrong password attempts. Contact Service Center to open your account.'
        });
        return;
      }
    }
    const attempts = recordFailedLogin(lockKey);
    if (attempts >= 3) {
      res.status(403).json({
        locked: true,
        error: 'Account locked after 3 wrong password attempts. Contact Service Center to open your account.'
      });
      return;
    }
    res.status(401).json({ error: `Invalid staff email or password. Attempt ${attempts}/3 before lockout.` });
  })
);

app.post(
  '/api/admin/google-login',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const { idToken } = req.body || {};
    if (!idToken) {
      res.status(400).json({ error: 'Google verification token is required.' });
      return;
    }
    const gUser = await verifyFirebaseGoogleIdToken(String(idToken));
    if (!gUser) {
      res.status(401).json({ error: 'Unable to verify your Google account. Please sign in again.' });
      return;
    }
    const bootstrappedEmails = getBootstrappedAdminEmails();
    let admin = await db.get<Record<string, any>>(
      'SELECT * FROM admin_users WHERE lower(email) = lower(?)',
      [gUser.email]
    );
    if (!admin && bootstrappedEmails.has(gUser.email)) {
      admin = (await ensureAdminRowForEmail(gUser.email, gUser.name, true)) || undefined;
    }
    if (!admin || Number(admin.is_active ?? 1) === 0) {
      res.status(403).json({
        error: `This Google account (${gUser.email}) is not authorized as an active SHIMOGY staff account.`
      });
      return;
    }
    const staffRole = STAFF_ROLES.has(String(admin.role || 'admin').toLowerCase())
      ? String(admin.role || 'admin').toLowerCase()
      : 'admin';
    const token = await createSession(staffRole, Number(admin.id), admin.email);
    setSessionCookie(req, res, token);
    res.json({
      token,
      department: normalizeDepartmentKey(staffRole),
      admin: {
        id: admin.id,
        email: admin.email,
        name: admin.name,
        role: staffRole,
        approval_limit: Number(admin.approval_limit || 0),
        staff_code: admin.staff_code || '',
        service_team: admin.service_team || ''
      }
    });
  })
);

app.get(
  '/api/admin/me',
  requireStaffRole(),
  asyncHandler(async (req, res) => {
    const admin = await db.get("SELECT id, email, name, role, approval_limit, is_active, phone, staff_code, COALESCE(service_team, '') AS service_team FROM admin_users WHERE id = ?", [
      req.authSession!.user_id
    ]);
    res.json({ admin });
  })
);

app.get(
  '/api/admin/admins',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const admins = await db.all(
      "SELECT id, email, name, COALESCE(role, 'admin') AS role, COALESCE(approval_limit, 0) AS approval_limit, COALESCE(is_active, 1) AS is_active, COALESCE(phone, '') AS phone, COALESCE(staff_code, '') AS staff_code, COALESCE(service_team, '') AS service_team, created_at FROM admin_users ORDER BY id ASC"
    );
    res.json({ admins });
  })
);

app.post(
  '/api/admin/admins',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const cleanEmail = String((req.body && req.body.email) || '').trim().toLowerCase();
    const cleanName = String((req.body && req.body.name) || 'SHIMOGY Staff User').trim().slice(0, 120);
    const rawRole = String((req.body && req.body.role) || 'admin').trim().toLowerCase();
    const role = STAFF_ROLES.has(rawRole) ? rawRole : 'admin';
    const approvalLimit = Math.max(0, Math.round(Number((req.body && req.body.approval_limit) || 0) || 0));
    const phone = String((req.body && req.body.phone) || '').trim().slice(0, 32);
    const rawPass = String((req.body && req.body.password) || '').trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid staff email address.' });
      return;
    }
    if (rawPass.length < 8) {
      res.status(400).json({ error: 'An initial password of at least 8 characters is required to register the staff user in Auth.' });
      return;
    }
    const existing = await db.get<{ id: number }>('SELECT id FROM admin_users WHERE lower(email) = lower(?)', [
      cleanEmail
    ]);
    if (existing) {
      res.status(409).json({ error: 'This email is already registered as a SHIMOGY staff account.' });
      return;
    }
    const staffCode = `STF-${role.slice(0, 3).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const hasSupabase = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
    let sbProv: { ok: boolean; emailConfirmed?: boolean; error?: string } = { ok: false, emailConfirmed: false };
    if (hasSupabase) {
      sbProv = await provisionSupabaseAuthStaffUser({
        email: cleanEmail,
        password: rawPass,
        name: cleanName || 'SHIMOGY Staff User',
        role,
        staff_code: staffCode
      });
      if (!sbProv.ok && /already registered|different password/i.test(String(sbProv.error || ''))) {
        res.status(400).json({ error: sbProv.error });
        return;
      }
    }
    const info = await db.run(
      'INSERT INTO admin_users (email, name, password_hash, role, approval_limit, is_active, phone, staff_code) VALUES (?, ?, ?, ?, ?, 1, ?, ?)',
      [cleanEmail, cleanName || 'SHIMOGY Staff User', hashPassword(rawPass), role, approvalLimit, phone, staffCode]
    );
    await logAuditEvent(
      { id: Number(req.authSession!.user_id), name: String(req.authSession!.staff_name || req.authSession!.identifier), role: 'admin' },
      'STAFF_USER_CREATED',
      'admin_users',
      info.lastInsertRowid,
      '',
      { email: cleanEmail, role, approval_limit: approvalLimit, supabase_auth: Boolean(hasSupabase && sbProv.ok) }
    );
    res.status(201).json({
      id: info.lastInsertRowid,
      email: cleanEmail,
      name: cleanName,
      role,
      approval_limit: approvalLimit,
      staff_code: staffCode,
      service_team: '',
      supabaseAuthCreated: Boolean(hasSupabase && sbProv.ok),
      emailConfirmationRequired: false
    });
  })
);

app.put(
  '/api/admin/admins/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid staff ID.' });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM admin_users WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Staff / Administrator account not found.' });
      return;
    }
    const b = req.body || {};
    const prevEmail = String(existing.email || '').trim().toLowerCase();
    const nextEmail = String(b.email ?? existing.email ?? '').trim().toLowerCase();
    if (!nextEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      res.status(400).json({ error: 'Please enter a valid staff email address.' });
      return;
    }
    if (nextEmail !== prevEmail) {
      const conflict = await db.get<{ id: number }>(
        'SELECT id FROM admin_users WHERE lower(email) = lower(?) AND id <> ?',
        [nextEmail, id]
      );
      if (conflict) {
        res.status(409).json({ error: 'Another staff account already uses that email address.' });
        return;
      }
    }
    const nextRoleRaw = String(b.role ?? existing.role ?? 'admin').trim().toLowerCase();
    const nextRole = STAFF_ROLES.has(nextRoleRaw) ? nextRoleRaw : String(existing.role || 'admin');
    const nextName = String(b.name ?? existing.name ?? '').trim().slice(0, 120) || String(existing.name || 'SHIMOGY Staff');
    const nextLimit = Math.max(0, Math.round(Number(b.approval_limit ?? existing.approval_limit ?? 0) || 0));
    const rawActive = b.is_active !== undefined ? b.is_active : (b.active !== undefined ? b.active : existing.is_active);
    const nextActive = rawActive === false || rawActive === 0 || rawActive === '0' ? 0 : 1;
    const nextPhone = String(b.phone ?? existing.phone ?? '').trim().slice(0, 32);

    if (id === Number(req.authSession!.user_id) && (nextActive === 0 || !isMdOrAdmin(nextRole))) {
      res.status(400).json({ error: 'You cannot suspend or downgrade your own active MD/Admin account.' });
      return;
    }
    if (isMdOrAdmin(String(existing.role || 'admin')) && (nextActive === 0 || !isMdOrAdmin(nextRole))) {
      const otherActiveAdmins = await db.get<{ cnt: number }>(
        "SELECT COUNT(*) AS cnt FROM admin_users WHERE id <> ? AND COALESCE(is_active, 1) = 1 AND lower(COALESCE(role, 'admin')) IN ('admin', 'md_board')",
        [id]
      );
      if (Number(otherActiveAdmins?.cnt || 0) === 0) {
        res.status(400).json({ error: 'At least one active MD / Admin account must remain.' });
        return;
      }
    }

    const newPass = typeof b.password === 'string' ? b.password.trim() : '';
    if (newPass && newPass.length < 8) {
      res.status(400).json({ error: 'Updated password must be at least 8 characters.' });
      return;
    }

    let supabaseSyncNote = '';
    if (id === Number(req.authSession!.user_id) && req.authSession!.token.startsWith('sb_adm_') && (newPass || nextEmail !== prevEmail)) {
      const sbSelf = await updateSupabaseAuthUser(req.authSession!.token.slice(7), {
        email: nextEmail !== prevEmail ? nextEmail : undefined,
        password: newPass || undefined
      });
      if (!sbSelf.ok) {
        res.status(400).json({ error: sbSelf.error || 'Could not update Auth credentials.' });
        return;
      }
    } else if (newPass || nextEmail !== prevEmail || nextRole !== String(existing.role || 'admin').toLowerCase()) {
      const sbSync = await syncSupabaseAuthStaffUserByAdminApi(prevEmail, {
        nextEmail,
        password: newPass || undefined,
        name: nextName,
        role: nextRole,
        staff_code: String(existing.staff_code || '')
      });
      if (!sbSync.synced && newPass) {
        await triggerSupabaseRecoveryEmail(nextEmail);
        supabaseSyncNote = ` Auth recovery link sent to ${nextEmail} to complete credential sync.`;
      }
    }

    await db.transaction(async (tx) => {
      await tx.run(
        'UPDATE admin_users SET email = ?, name = ?, role = ?, approval_limit = ?, is_active = ?, phone = ? WHERE id = ?',
        [nextEmail, nextName, nextRole, nextLimit, nextActive, nextPhone, id]
      );
      if (newPass) {
        await tx.run('UPDATE admin_users SET password_hash = ? WHERE id = ?', [hashPassword(newPass), id]);
      }
      if (newPass || nextActive === 0 || nextRole !== String(existing.role || 'admin').toLowerCase()) {
        await tx.run("DELETE FROM auth_sessions WHERE role <> 'member' AND user_id = ? AND token <> ?", [
          id,
          req.authSession!.token
        ]);
      }
    });
    if (nextActive === 0) {
      evictDeletedStaffConnections(id, nextEmail);
    }

    await logAuditEvent(
      { id: Number(req.authSession!.user_id), name: String(req.authSession!.staff_name || req.authSession!.identifier), role: 'admin' },
      'STAFF_USER_UPDATED',
      'admin_users',
      id,
      String(b.reason || ''),
      { email: nextEmail, role: nextRole, approval_limit: nextLimit, is_active: nextActive }
    );
    res.json({ success: true, supabaseSyncNote });
  })
);

app.post(
  '/api/admin/admins/:id/reset-password',
  passwordLimiter,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    const newPass = String((req.body && (req.body.newPassword || req.body.new_password || req.body.password)) || '').trim();
    if (!id || newPass.length < 8) {
      res.status(400).json({ error: 'Valid staff ID and a new password (min 8 characters) are required.' });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM admin_users WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Staff / Administrator account not found.' });
      return;
    }
    let syncNote = '';
    if (id === Number(req.authSession!.user_id) && req.authSession!.token.startsWith('sb_adm_')) {
      const sbSelf = await updateSupabaseAuthUser(req.authSession!.token.slice(7), { password: newPass });
      if (!sbSelf.ok) {
        res.status(400).json({ error: sbSelf.error || 'Could not update Auth password.' });
        return;
      }
    } else {
      const sbSync = await syncSupabaseAuthStaffUserByAdminApi(String(existing.email || ''), {
        password: newPass,
        name: String(existing.name || ''),
        role: String(existing.role || 'admin'),
        staff_code: String(existing.staff_code || '')
      });
      if (!sbSync.synced) {
        await triggerSupabaseRecoveryEmail(String(existing.email || ''));
        syncNote = ' An Auth password recovery email was also dispatched.';
      }
    }
    await db.transaction(async (tx) => {
      await tx.run('UPDATE admin_users SET password_hash = ? WHERE id = ?', [hashPassword(newPass), id]);
      await tx.run("DELETE FROM auth_sessions WHERE role <> 'member' AND user_id = ? AND token <> ?", [
        id,
        req.authSession!.token
      ]);
    });
    await logAuditEvent(
      { id: Number(req.authSession!.user_id), name: String(req.authSession!.staff_name || req.authSession!.identifier), role: 'admin' },
      'STAFF_PASSWORD_RESET_BY_ADMIN',
      'admin_users',
      id,
      String(req.body?.reason || ''),
      { target_email: existing.email }
    );
    res.json({ success: true, message: `Password reset successfully for ${existing.email}.${syncNote}` });
  })
);

app.post(
  '/api/admin/admins/:id/issue-reset-code',
  passwordLimiter,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid staff ID.' });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM admin_users WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Staff / Administrator account not found.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const resetCode = String(crypto.randomInt(100000, 999999));
    await db.run(
      "UPDATE password_reset_tokens SET used_at = ? WHERE account_type = 'admin' AND user_id = ? AND used_at = ''",
      [nowIso, id]
    );
    await db.run(
      `INSERT INTO password_reset_tokens (account_type, user_id, identifier, code_hash, delivery_channel, issued_by, attempts, expires_at, used_at)
       VALUES ('admin', ?, ?, ?, 'admin_desk', ?, 0, ?, '')`,
      [id, String(existing.email || ''), hashResetCode(resetCode), String(req.authSession!.staff_name || 'Admin'), expiresAt]
    );
    await triggerSupabaseRecoveryEmail(String(existing.email || ''));
    await logAuditEvent(
      { id: Number(req.authSession!.user_id), name: String(req.authSession!.staff_name || req.authSession!.identifier), role: 'admin' },
      'STAFF_RESET_CODE_ISSUED',
      'admin_users',
      id,
      '',
      { target_email: existing.email }
    );
    res.json({
      success: true,
      resetCode,
      expiresAt,
      staffName: existing.name,
      identifier: existing.email
    });
  })
);

app.delete(
  '/api/admin/admins/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid staff ID.' });
      return;
    }
    if (id === Number(req.authSession!.user_id)) {
      res.status(400).json({ error: 'You cannot remove the currently signed-in administrator account.' });
      return;
    }
    const target = await db.get<Record<string, any>>('SELECT * FROM admin_users WHERE id = ?', [id]);
    if (!target) {
      res.status(404).json({ error: 'Staff / Administrator account not found.' });
      return;
    }
    if (isMdOrAdmin(String(target.role || 'admin'))) {
      const otherActiveAdmins = await db.get<{ cnt: number }>(
        "SELECT COUNT(*) AS cnt FROM admin_users WHERE id <> ? AND COALESCE(is_active, 1) = 1 AND lower(COALESCE(role, 'admin')) IN ('admin', 'md_board')",
        [id]
      );
      if (Number(otherActiveAdmins?.cnt || 0) === 0) {
        res.status(400).json({ error: 'At least one active MD / Admin account must remain.' });
        return;
      }
    }
    await db.transaction(async (tx) => {
      await tx.run("DELETE FROM password_reset_tokens WHERE account_type = 'admin' AND (user_id = ? OR lower(identifier) = lower(?))", [
        id,
        String(target.email || '')
      ]);
      await tx.run("DELETE FROM auth_sessions WHERE role <> 'member' AND user_id = ?", [id]);
      await tx.run('DELETE FROM admin_users WHERE id = ?', [id]);
    });
    evictDeletedStaffConnections(id, String(target.email || ''));
    await deleteSupabaseAuthUserByEmail(String(target.email || ''));
    await logAuditEvent(
      { id: Number(req.authSession!.user_id), name: String(req.authSession!.staff_name || req.authSession!.identifier), role: 'admin' },
      'STAFF_USER_DELETED',
      'admin_users',
      id,
      '',
      { email: target.email, role: target.role }
    );
    res.json({ success: true });
  })
);

app.post(
  '/api/admin/change-password',
  passwordLimiter,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { newPassword, newEmail } = req.body || {};
    const cleanEmail = String(newEmail || '').trim().toLowerCase();
    const cleanPass = String(newPassword || '');

    if (!cleanEmail && !cleanPass) {
      res.status(400).json({ error: 'Enter a new email or password to update.' });
      return;
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid administrator email address.' });
      return;
    }
    if (cleanPass && cleanPass.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const adminId = Number(req.authSession!.user_id);
    const currentAdmin = await db.get<{ id: number; email: string }>(
      'SELECT id, email FROM admin_users WHERE id = ?',
      [adminId]
    );
    if (!currentAdmin) {
      res.status(404).json({ error: 'Administrator account not found.' });
      return;
    }

    let finalEmail = String(currentAdmin.email || '').trim().toLowerCase();
    if (cleanEmail && cleanEmail !== finalEmail) {
      const conflict = await db.get<{ id: number }>(
        'SELECT id FROM admin_users WHERE lower(email) = lower(?) AND id <> ?',
        [cleanEmail, adminId]
      );
      if (conflict) {
        res.status(409).json({
          error:
            'That email belongs to another administrator account. Leave Admin Email unchanged to update only your password, or enter a different email.'
        });
        return;
      }
    }

    let emailUpdateNote = '';
    let shouldRenameDbEmail = Boolean(cleanEmail && cleanEmail !== finalEmail);

    if (req.authSession!.token.startsWith('sb_adm_')) {
      const jwt = req.authSession!.token.slice(7);
      const sbUpd = await updateSupabaseAuthUser(jwt, {
        email: cleanEmail && cleanEmail !== finalEmail ? cleanEmail : undefined,
        password: cleanPass || undefined
      });
      if (!sbUpd.ok) {
        res.status(400).json({ error: sbUpd.error || 'Could not update account credentials right now.' });
        return;
      }
      sbTokenCache.delete(crypto.createHash('sha256').update(jwt).digest('hex'));
      const returnedEmail = String(sbUpd.data?.email || '').trim().toLowerCase();
      if (cleanEmail && cleanEmail !== finalEmail && returnedEmail !== cleanEmail) {
        shouldRenameDbEmail = false;
        emailUpdateNote = ` Verification link sent to ${cleanEmail}. Your current session remains ${finalEmail} until confirmed.`;
      }
    } else if (cleanPass || (cleanEmail && cleanEmail !== finalEmail)) {
      await syncSupabaseAuthStaffUserByAdminApi(finalEmail, {
        nextEmail: cleanEmail && cleanEmail !== finalEmail ? cleanEmail : undefined,
        password: cleanPass || undefined
      });
    }

    await db.transaction(async (tx) => {
      if (shouldRenameDbEmail && cleanEmail) {
        await tx.run('UPDATE admin_users SET email = ? WHERE id = ?', [cleanEmail, adminId]);
        if (!req.authSession!.token.startsWith('sb_adm_')) {
          await tx.run('UPDATE auth_sessions SET identifier = ? WHERE token = ?', [cleanEmail, req.authSession!.token]);
        }
        finalEmail = cleanEmail;
      }

      if (cleanPass) {
        await tx.run('UPDATE admin_users SET password_hash = ? WHERE id = ?', [
          hashPassword(cleanPass),
          adminId
        ]);
        await tx.run("DELETE FROM auth_sessions WHERE role <> 'member' AND user_id = ? AND token <> ?", [
          adminId,
          req.authSession!.token
        ]);
      }
    });

    res.json({ success: true, email: finalEmail, note: emailUpdateNote });
  })
);

app.get(
  '/api/admin/export-supabase',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const sqlDump = await db.generateSupabaseExportSql(false, true);
    if (String(req.query.format || '') === 'json') {
      res.json({ mode: db.mode, sql: sqlDump });
      return;
    }
    res.setHeader('Content-Type', 'application/sql; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="shimogy_supabase_export.sql"');
    res.send(sqlDump);
  })
);

app.get(
  '/api/admin/overview',
  requireStaffRole(),
  asyncHandler(async (req, res) => {
    const dept = normalizeDepartmentKey(String(req.authSession!.role || ''));
    if (dept === 'finance') {
      res.status(403).json({
        error: 'Access denied: Finance Execution Officers only access /api/staff/dashboard execution and ledger workspaces.'
      });
      return;
    }

    const isMdAdmin = dept === 'md_board';
    const isTechMarket = dept === 'tech_market';
    const isOpsOrMgr = dept === 'operations' || dept === 'manager';

    const [
      settingsRows,
      rawMembers,
      rawInvestments,
      rawSavings,
      rawLoans,
      memberCycles,
      plans,
      publicCycles,
      updates,
      heroSlides,
      testimonials,
      requests,
      deletionRequests,
      cycleExitRequests,
      passwordChanges
    ] = await Promise.all([
      isMdAdmin || isTechMarket
        ? db.all<{ key: string; value: string }>('SELECT key, value FROM site_settings')
        : Promise.resolve([]),
      isMdAdmin
        ? db.all(
            'SELECT id, name, phone, group_name, balance, total_invested, status, age_verified, national_id, email, joined_date, created_at, password_updated_at, password_changed_by FROM members ORDER BY id DESC'
          )
        : dept === 'manager'
          ? db.all(
              "SELECT id, name, phone, email, national_id, balance, total_invested, group_name, status, created_at FROM members ORDER BY id DESC"
            )
          : dept === 'operations'
            ? db.all('SELECT id, name, phone, status, group_name, created_at FROM members ORDER BY id DESC')
            : Promise.resolve([]),
      isMdAdmin ? db.all('SELECT * FROM investments ORDER BY id DESC') : Promise.resolve([]),
      isMdAdmin ? db.all('SELECT * FROM savings ORDER BY id DESC') : Promise.resolve([]),
      isMdAdmin ? db.all('SELECT * FROM loans ORDER BY id DESC') : Promise.resolve([]),
      isMdAdmin ? db.all('SELECT * FROM member_cycles ORDER BY id DESC') : Promise.resolve([]),
      isMdAdmin || isTechMarket || isOpsOrMgr
        ? db.all('SELECT * FROM investment_plans ORDER BY price ASC, id ASC')
        : Promise.resolve([]),
      isMdAdmin || isTechMarket || isOpsOrMgr
        ? db.all('SELECT * FROM public_cycles ORDER BY id ASC')
        : Promise.resolve([]),
      isMdAdmin || isTechMarket ? db.all('SELECT * FROM updates ORDER BY published_date DESC, id DESC') : Promise.resolve([]),
      isMdAdmin || isTechMarket ? db.all('SELECT * FROM hero_slides ORDER BY sort_order ASC, id ASC') : Promise.resolve([]),
      isMdAdmin || isTechMarket ? db.all('SELECT * FROM testimonials ORDER BY sort_order ASC, id ASC') : Promise.resolve([]),
      isMdAdmin || isOpsOrMgr ? db.all('SELECT * FROM service_requests ORDER BY id DESC') : Promise.resolve([]),
      isMdAdmin ? db.all('SELECT * FROM deletion_requests ORDER BY id DESC') : Promise.resolve([]),
      isMdAdmin ? db.all('SELECT * FROM cycle_exit_requests ORDER BY id DESC') : Promise.resolve([]),
      isMdAdmin
        ? db.all('SELECT id, member_id, member_name, member_phone, member_email, changed_by, change_source, change_note, changed_at FROM client_password_changes ORDER BY id DESC LIMIT 100')
        : Promise.resolve([])
    ]);

    const settings: Record<string, string> = {};
    for (const row of settingsRows) {
      if (isTechMarket && !isMdAdmin && !TECH_MARKET_ALLOWED_SETTINGS.has(row.key)) continue;
      settings[row.key] = row.value;
    }

    const members = rawMembers.map(sanitizeMember);
    const investments = rawInvestments.map((inv) => ({
      ...inv,
      returns_date: inv.returns_date || computeReturnsDate(String(inv.created_at || todayISO()), String(inv.duration || '60 Days'))
    }));
    const savings = rawSavings.map((sv) => ({
      ...sv,
      status: normalizeSavingsStatus(String(sv.account_type || ''), String(sv.status || ''))
    }));
    const loans = rawLoans.map((ln) => ({
      ...ln,
      return_date: ln.return_date || computeLoanReturnDate(String(ln.request_date || todayISO()), String(ln.duration || '30 days'))
    }));

    res.json({
      databaseMode: db.mode,
      settings,
      members,
      investments,
      savings,
      loans,
      memberCycles,
      plans,
      publicCycles,
      updates,
      heroSlides,
      testimonials,
      requests,
      deletionRequests,
      cycleExitRequests,
      passwordChanges
    });
  })
);

app.put(
  '/api/admin/settings',
  requireStaffRole('tech_market', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const updates = (req.body || {}) as Record<string, unknown>;
    const dept = normalizeDepartmentKey(req.authSession!.role);
    const isTechMarket = dept === 'tech_market';
    const linkKeys = new Set(['social_facebook', 'social_tiktok', 'social_youtube', 'social_instagram']);

    if (isTechMarket) {
      const blockedKeys = Object.keys(updates).filter(
        (k) => ALLOWED_SETTING_KEYS.has(String(k)) && !TECH_MARKET_ALLOWED_SETTINGS.has(String(k))
      );
      if (blockedKeys.length > 0) {
        res.status(403).json({
          error: 'Tech & Market cannot modify Company Info, contacts, governance limits, or social media URL links.'
        });
        return;
      }
    }

    await db.transaction(async (tx) => {
      for (const [rawKey, v] of Object.entries(updates)) {
        const k = String(rawKey);
        if (!ALLOWED_SETTING_KEYS.has(k)) continue;
        if (isTechMarket && !TECH_MARKET_ALLOWED_SETTINGS.has(k)) continue;
        let cleanVal = '';
        if (k === 'logo_url') {
          cleanVal = sanitizeUrl(String(v ?? ''), '', true);
        } else if (linkKeys.has(k)) {
          cleanVal = sanitizeUrl(String(v ?? ''), '', false);
        } else if (k === 'finance_simple_tx_limit' || k === 'manager_expense_limit') {
          cleanVal = String(Math.max(0, Math.round(Number(v ?? 1000000) || 0)));
        } else if (k === 'quick_updates_ticker') {
          cleanVal = String(v ?? '').slice(0, 1000);
        } else {
          cleanVal = String(v ?? '').slice(0, 4000);
        }
        await tx.run(
          'INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
          [k, cleanVal]
        );
      }
    });
    if (typeof updates.quick_updates_ticker === 'string' && updates.quick_updates_ticker.trim()) {
      void sendPushToAll({
        title: 'SHIMOGY Quick Update',
        body: updates.quick_updates_ticker.trim().slice(0, 220),
        url: './updates.html',
        tag: 'shimogy-ticker-' + Date.now(),
        category: 'update'
      });
    }
    res.json({ success: true });
  })
);

interface CachedMediaEntry {
  mimeType: string;
  buf: Buffer;
}
const mediaCache = new Map<number, CachedMediaEntry>();
let mediaCacheTotalBytes = 0;
const MEDIA_CACHE_MAX_BYTES = 12 * 1024 * 1024;
const MEDIA_CACHE_MAX_ENTRIES = 32;

app.get(
  '/api/media/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).send('Invalid media ID');
      return;
    }
    const etag = `"media-${id}"`;
    const inm = String(req.headers['if-none-match'] || '').trim();
    if (inm && inm === etag) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('ETag', etag);
      res.status(304).end();
      return;
    }

    let safeMime = 'application/octet-stream';
    let bodyBuf: Buffer;
    const cached = mediaCache.get(id);
    if (cached) {
      safeMime = cached.mimeType;
      bodyBuf = cached.buf;
    } else {
      const row = await db.get<{ filename: string; mime_type: string; data: Buffer | Uint8Array | string }>(
        'SELECT filename, mime_type, data FROM media_files WHERE id = ?',
        [id]
      );
      if (!row || !row.data) {
        res.status(404).send('Media not found');
        return;
      }
      if (Buffer.isBuffer(row.data)) {
        bodyBuf = row.data;
      } else if (typeof row.data === 'string' && row.data.startsWith('\\x')) {
        bodyBuf = Buffer.from(row.data.slice(2), 'hex');
      } else if (typeof row.data === 'string') {
        bodyBuf = Buffer.from(row.data, 'base64');
      } else {
        bodyBuf = Buffer.from(row.data);
      }
      const rawMime = String(row.mime_type || '').toLowerCase();
      safeMime = ALLOWED_MEDIA_MIMES.has(rawMime) ? rawMime : 'application/octet-stream';

      if (bodyBuf.length <= 2 * 1024 * 1024) {
        while (
          (mediaCache.size >= MEDIA_CACHE_MAX_ENTRIES || mediaCacheTotalBytes + bodyBuf.length > MEDIA_CACHE_MAX_BYTES) &&
          mediaCache.size > 0
        ) {
          const oldestId = mediaCache.keys().next().value;
          if (oldestId === undefined) break;
          const oldEntry = mediaCache.get(oldestId);
          mediaCache.delete(oldestId);
          if (oldEntry) mediaCacheTotalBytes = Math.max(0, mediaCacheTotalBytes - oldEntry.buf.length);
        }
        mediaCache.set(id, { mimeType: safeMime, buf: bodyBuf });
        mediaCacheTotalBytes += bodyBuf.length;
      }
    }

    res.setHeader('Content-Type', safeMime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('ETag', etag);
    res.send(bodyBuf);
  })
);

app.post(
  '/api/admin/upload',
  requireStaffRole(),
  asyncHandler(async (req, res) => {
    const { filename, dataUrl } = req.body || {};
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      res.status(400).json({ error: 'Valid image file is required.' });
      return;
    }
    const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!match) {
      res.status(400).json({ error: 'Unsupported image format. Use PNG, JPG, WEBP, or GIF.' });
      return;
    }
    const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    const safeName = String(filename || 'image')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 60);
    const buf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    if (buf.length > 3 * 1024 * 1024) {
      res.status(400).json({ error: 'Uploaded image exceeds the 3MB maximum size limit.' });
      return;
    }
    if (!hasValidImageMagicBytes(buf, mimeType)) {
      res.status(400).json({ error: 'Image file content does not match the declared PNG, JPG, WEBP, or GIF format.' });
      return;
    }
    const info = await db.run('INSERT INTO media_files (filename, mime_type, data) VALUES (?, ?, ?)', [
      safeName,
      mimeType,
      buf
    ]);
    res.json({ id: info.lastInsertRowid, url: `/api/media/${info.lastInsertRowid}` });
  })
);

// Hero Slides CRUD
app.post(
  '/api/admin/hero-slides',
  requireStaffRole('tech_market', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const { badge_text, title, subtitle, cta_text, cta_link, image_url, image_alt, sort_order, is_active } = req.body || {};
    if (!title || !subtitle || !image_url) {
      res.status(400).json({ error: 'Title, subtitle, and image URL are required.' });
      return;
    }
    const info = await db.run(
      `INSERT INTO hero_slides (badge_text, title, subtitle, cta_text, cta_link, image_url, image_alt, sort_order, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        String(badge_text || ''),
        String(title).trim(),
        String(subtitle).trim(),
        String(cta_text || 'Explore Plans').trim(),
        sanitizeUrl(String(cta_link || 'investments.html'), 'investments.html', false),
        sanitizeUrl(String(image_url), '/assets/shimogy/partnership_65dac3a6.jpg', true),
        String(image_alt || title).trim(),
        Number(sort_order || 0),
        is_active === false || is_active === 0 ? 0 : 1
      ]
    );
    res.status(201).json({ id: info.lastInsertRowid });
  })
);

app.put(
  '/api/admin/hero-slides/:id',
  requireStaffRole('tech_market', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid hero slide ID.' });
      return;
    }
    const { badge_text, title, subtitle, cta_text, cta_link, image_url, image_alt, sort_order, is_active } = req.body || {};
    await db.run(
      `UPDATE hero_slides SET badge_text=?, title=?, subtitle=?, cta_text=?, cta_link=?, image_url=?, image_alt=?, sort_order=?, is_active=?
       WHERE id=?`,
      [
        String(badge_text || ''),
        String(title || '').trim(),
        String(subtitle || '').trim(),
        String(cta_text || 'Explore Plans').trim(),
        sanitizeUrl(String(cta_link || 'investments.html'), 'investments.html', false),
        sanitizeUrl(String(image_url || ''), '/assets/shimogy/partnership_65dac3a6.jpg', true),
        String(image_alt || title || '').trim(),
        Number(sort_order || 0),
        is_active === false || is_active === 0 ? 0 : 1,
        id
      ]
    );
    res.json({ success: true });
  })
);

app.delete(
  '/api/admin/hero-slides/:id',
  requireStaffRole('tech_market', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid hero slide ID.' });
      return;
    }
    await db.run('DELETE FROM hero_slides WHERE id = ?', [id]);
    res.json({ success: true });
  })
);

// Testimonials CRUD
app.post(
  '/api/admin/testimonials',
  requireStaffRole('tech_market', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const { client_name, role, location, quote, photo_url, photo_alt, sort_order, is_active } = req.body || {};
    if (!client_name || !quote) {
      res.status(400).json({ error: 'Client name and quote are required.' });
      return;
    }
    const info = await db.run(
      `INSERT INTO testimonials (client_name, role, location, quote, photo_url, photo_alt, sort_order, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        String(client_name).trim(),
        String(role || 'Verified Client').trim(),
        String(location || 'Kampala, Uganda').trim(),
        String(quote).trim(),
        sanitizeUrl(String(photo_url || '/assets/shimogy/josephine_a1a0850e.jpg'), '/assets/shimogy/josephine_a1a0850e.jpg', true),
        String(photo_alt || `Portrait of SHIMOGY client ${client_name}`).trim(),
        Number(sort_order || 0),
        is_active === false || is_active === 0 ? 0 : 1
      ]
    );
    res.status(201).json({ id: info.lastInsertRowid });
  })
);

app.put(
  '/api/admin/testimonials/:id',
  requireStaffRole('tech_market', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid testimonial ID.' });
      return;
    }
    const { client_name, role, location, quote, photo_url, photo_alt, sort_order, is_active } = req.body || {};
    await db.run(
      `UPDATE testimonials SET client_name=?, role=?, location=?, quote=?, photo_url=?, photo_alt=?, sort_order=?, is_active=?
       WHERE id=?`,
      [
        String(client_name || '').trim(),
        String(role || 'Verified Client').trim(),
        String(location || 'Kampala, Uganda').trim(),
        String(quote || '').trim(),
        sanitizeUrl(String(photo_url || '/assets/shimogy/josephine_a1a0850e.jpg'), '/assets/shimogy/josephine_a1a0850e.jpg', true),
        String(photo_alt || `Portrait of SHIMOGY client ${client_name}`).trim(),
        Number(sort_order || 0),
        is_active === false || is_active === 0 ? 0 : 1,
        id
      ]
    );
    res.json({ success: true });
  })
);

app.delete(
  '/api/admin/testimonials/:id',
  requireStaffRole('tech_market', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid testimonial ID.' });
      return;
    }
    await db.run('DELETE FROM testimonials WHERE id = ?', [id]);
    res.json({ success: true });
  })
);

// Clients CRUD & Search
app.get(
  '/api/admin/member/:phone',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const rawParam = String(req.params.phone || '').trim();
    const normalized = normalizePhone(rawParam);
    const isEmail = rawParam.includes('@');
    const member = isEmail
      ? await db.get<{ id: number }>('SELECT id FROM members WHERE lower(trim(email)) = lower(?) LIMIT 1', [rawParam])
      : await db.get<{ id: number }>('SELECT id FROM members WHERE phone = ? OR phone = ? LIMIT 1', [
          normalized,
          rawParam
        ]);
    if (!member) {
      res.status(404).json({ error: 'Client not found.' });
      return;
    }
    const profile = await getFullMemberProfile(Number(member.id), true);
    res.json({ member: profile });
  })
);

app.post(
  '/api/admin/members',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const phone = normalizePhone(b.phone || '');
    const email = String(b.email || '').trim().toLowerCase();
    const password = String(b.password || '').trim();

    if (!name || !phone || !password) {
      res.status(400).json({ error: 'Name, phone, and password are required.' });
      return;
    }

    const existingPhone = await db.get('SELECT id FROM members WHERE phone = ?', [phone]);
    if (existingPhone) {
      res.status(409).json({ error: 'A client with that phone number already exists.' });
      return;
    }
    if (email) {
      const existingEmail = await db.get('SELECT id FROM members WHERE lower(trim(email)) = lower(?)', [email]);
      if (existingEmail) {
        res.status(409).json({ error: 'A client with that email address already exists.' });
        return;
      }
    }

    const balNum = toNonNegativeNumber(b.balance, 0);
    const invNum = toNonNegativeNumber(b.total_invested, 0);
    if (balNum === null || invNum === null) {
      res.status(400).json({ error: 'Account balances must be valid non-negative numbers.' });
      return;
    }

    const nowTs = nowTimestampISO();

    const memberId = await db.transaction(async (tx) => {
      const info = await tx.run(
        `INSERT INTO members (name, phone, email, group_name, balance, total_invested, status, password_hash, pg_pass_hash, password_updated_at, password_changed_by, age_verified, guardian_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Admin', ?, ?)`,
        [
          name,
          phone,
          email,
          String(b.group_name || '').trim(),
          balNum,
          invNum,
          String(b.status || 'active'),
          hashPassword(password),
          hashPgPassword(password),
          nowTs,
          b.age_verified === false ? 0 : 1,
          String(b.guardian_name || '').trim()
        ]
      );
      const mid = info.lastInsertRowid;

      await tx.run(
        `INSERT INTO client_password_changes (member_id, member_name, member_phone, member_email, changed_by, change_source, change_note, changed_at)
         VALUES (?, ?, ?, ?, 'Admin', 'admin_console', 'Initial portal password set by Admin.', ?)`,
        [mid, name, phone, email, nowTs]
      );

      if (b.investment && b.investment.plan_name && Number(b.investment.amount) > 0) {
        const dur = String(b.investment.duration || '60 Days').trim();
        const returnsDate = computeReturnsDate(todayISO(), dur, b.investment.returns_date);
        const invAmount = Math.max(0, Math.round(Number(b.investment.amount || 0)));
        const invReturn = Math.max(0, Math.round(Number(b.investment.expected_return || invAmount)));
        await tx.run(
          `INSERT INTO investments (member_id, member_phone, member_name, plan_name, amount, expected_return, duration, returns_date, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
          [
            mid,
            phone,
            name,
            String(b.investment.plan_name).trim(),
            invAmount,
            invReturn,
            dur,
            returnsDate
          ]
        );
      }

      if (b.savings && b.savings.account_type) {
        const savType = String(b.savings.account_type).trim();
        const savBal = Math.max(0, Math.round(Number(b.savings.balance || 0)));
        await tx.run(
          `INSERT INTO savings (member_id, member_phone, member_name, account_type, balance, open_date, status)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [mid, phone, name, savType, savBal, todayISO(), normalizeSavingsStatus(savType, b.savings.status)]
        );
      }

      if (b.loan && Number(b.loan.amount) > 0) {
        const lDur = String(b.loan.duration || '30 days').trim();
        const returnDate = computeLoanReturnDate(todayISO(), lDur, b.loan.return_date);
        const loanAmt = Math.max(0, Math.round(Number(b.loan.amount || 0)));
        await tx.run(
          `INSERT INTO loans (member_id, member_phone, member_name, amount, purpose, duration, interest_rate, status, request_date, return_date)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            mid,
            phone,
            name,
            loanAmt,
            String(b.loan.purpose || 'Client Loan').trim(),
            lDur,
            String(b.loan.interest_rate || '10%').trim(),
            String(b.loan.status || 'active').trim(),
            todayISO(),
            returnDate
          ]
        );
      }

      if (b.cycle && b.cycle.cycle_name) {
        const totalMems = Math.max(2, Math.round(Number(b.cycle.number_of_members || 10)));
        const cNum = Math.min(totalMems, Math.max(1, Math.round(Number(b.cycle.cycle_number || 1))));
        const contrib = Math.max(0, Math.round(Number(b.cycle.contribution || 0)));
        const cType = String(b.cycle.cycle_type || 'public').toLowerCase() === 'custom' ? 'custom' : 'public';
        await tx.run(
          `INSERT INTO member_cycles (member_id, member_phone, member_name, cycle_name, contribution, payout_duration, number_of_members, cycle_number, cycle_type, join_date, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
          [
            mid,
            phone,
            name,
            String(b.cycle.cycle_name).trim(),
            contrib,
            String(b.cycle.payout_duration || 'Monthly').trim(),
            totalMems,
            cNum,
            cType,
            todayISO()
          ]
        );
      }

      return mid;
    });

    res.status(201).json({ id: memberId });
  })
);

app.put(
  '/api/admin/members/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid client ID.' });
      return;
    }
    const b = req.body || {};
    const existing = await db.get<Record<string, any>>('SELECT * FROM members WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Client not found.' });
      return;
    }

    const newPhone = normalizePhone(b.phone || existing.phone);
    if (newPhone !== existing.phone) {
      const phoneConflict = await db.get('SELECT id FROM members WHERE phone = ? AND id <> ?', [newPhone, id]);
      if (phoneConflict) {
        res.status(409).json({ error: 'Another client account already uses that phone number.' });
        return;
      }
    }
    const newEmail = String(b.email !== undefined ? b.email : existing.email || '').trim().toLowerCase();
    if (newEmail) {
      const emailConflict = await db.get('SELECT id FROM members WHERE lower(trim(email)) = lower(?) AND id <> ?', [
        newEmail,
        id
      ]);
      if (emailConflict) {
        res.status(409).json({ error: 'Another client account already uses that email address.' });
        return;
      }
    }
    const newName = String(b.name || existing.name).trim();
    const balNum = toNonNegativeNumber(b.balance ?? existing.balance, Number(existing.balance || 0));
    const invNum = toNonNegativeNumber(b.total_invested ?? existing.total_invested, Number(existing.total_invested || 0));
    if (balNum === null || invNum === null) {
      res.status(400).json({ error: 'Balances must be valid non-negative numbers.' });
      return;
    }

    const resetPass = String(b.password || '').trim();
    const nowTs = nowTimestampISO();

    await db.transaction(async (tx) => {
      await tx.run(
        `UPDATE members SET name=?, phone=?, email=?, group_name=?, balance=?, total_invested=?, status=?
         WHERE id=?`,
        [
          newName,
          newPhone,
          newEmail,
          String(b.group_name ?? existing.group_name).trim(),
          balNum,
          invNum,
          String(b.status ?? existing.status),
          id
        ]
      );

      if (resetPass.length > 0) {
        await tx.run(
          'UPDATE members SET password_hash = ?, pg_pass_hash = ?, password_updated_at = ?, password_changed_by = ? WHERE id = ?',
          [hashPassword(resetPass), hashPgPassword(resetPass), nowTs, 'Admin', id]
        );
        await tx.run("DELETE FROM auth_sessions WHERE role = 'member' AND user_id = ?", [id]);
        await tx.run(
          `INSERT INTO client_password_changes (member_id, member_name, member_phone, member_email, changed_by, change_source, change_note, changed_at)
           VALUES (?, ?, ?, ?, 'Admin', 'admin_console', 'Client portal password reset by Admin.', ?)`,
          [id, newName, newPhone, newEmail, nowTs]
        );
      }

      await tx.run('UPDATE investments SET member_phone = ?, member_name = ? WHERE member_id = ?', [newPhone, newName, id]);
      await tx.run('UPDATE savings SET member_phone = ?, member_name = ? WHERE member_id = ?', [newPhone, newName, id]);
      await tx.run('UPDATE loans SET member_phone = ?, member_name = ? WHERE member_id = ?', [newPhone, newName, id]);
      await tx.run('UPDATE member_cycles SET member_phone = ?, member_name = ? WHERE member_id = ?', [newPhone, newName, id]);
    });

    res.json({ success: true });
  })
);

app.post(
  '/api/admin/members/:id/reset-password',
  passwordLimiter,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    const newPass = String((req.body && (req.body.newPassword || req.body.new_password || req.body.password)) || '').trim();
    if (!id || newPass.length < 4) {
      res.status(400).json({ error: 'Valid client ID and a new password (min 4 characters) are required.' });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM members WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Client not found.' });
      return;
    }
    const nowTs = nowTimestampISO();
    const actorName = String(req.authSession!.staff_name || 'SHIMOGY Admin');
    await db.transaction(async (tx) => {
      await tx.run(
        'UPDATE members SET password_hash = ?, pg_pass_hash = ?, password_updated_at = ?, password_changed_by = ? WHERE id = ?',
        [hashPassword(newPass), hashPgPassword(newPass), nowTs, `Admin (${actorName})`, id]
      );
      await tx.run("DELETE FROM auth_sessions WHERE role = 'member' AND user_id = ?", [id]);
      await tx.run(
        `INSERT INTO client_password_changes (member_id, member_name, member_phone, member_email, changed_by, change_source, change_note, changed_at)
         VALUES (?, ?, ?, ?, 'Admin', 'admin_password_reset', 'Client portal password reset directly by Admin.', ?)`,
        [id, existing.name, existing.phone, existing.email || '', nowTs]
      );
      await tx.run(
        `INSERT INTO client_notifications (member_id, member_phone, notif_type, cycle_name, title, message, is_read)
         VALUES (?, ?, 'security_notice', 'Account Security', ?, ?, 0)`,
        [
          id,
          existing.phone,
          'Client Portal Password Updated',
          'Your SHIMOGY Client Portal password was reset by our Administration Desk. If you did not request this, contact +256 752 259 416 immediately.'
        ]
      );
    });
    await logAuditEvent(
      { id: Number(req.authSession!.user_id), name: actorName, role: String(req.authSession!.role || 'admin') },
      'CLIENT_PASSWORD_RESET_BY_ADMIN',
      'members',
      id,
      String(req.body?.reason || '')
    );
    res.json({ success: true, message: `Password reset for ${existing.name} (${existing.phone}).` });
  })
);

app.post(
  '/api/admin/members/:id/issue-reset-code',
  passwordLimiter,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid client ID.' });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM members WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Client not found.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const resetCode = String(crypto.randomInt(100000, 999999));
    const actorName = String(req.authSession!.staff_name || 'SHIMOGY Admin');
    await db.run(
      "UPDATE password_reset_tokens SET used_at = ? WHERE account_type = 'member' AND user_id = ? AND used_at = ''",
      [nowIso, id]
    );
    await db.run(
      `INSERT INTO password_reset_tokens (account_type, user_id, identifier, code_hash, delivery_channel, issued_by, attempts, expires_at, used_at)
       VALUES ('member', ?, ?, ?, 'admin_desk', ?, 0, ?, '')`,
      [id, String(existing.phone || existing.email || ''), hashResetCode(resetCode), actorName, expiresAt]
    );
    if (existing.phone) {
      try {
        await dispatchClientMessage({
          category: 'password_reset',
          recipientPhone: String(existing.phone),
          recipientName: String(existing.name || 'Client'),
          body: `SHIMOGY Password Reset Code: ${resetCode}. Valid for 15 minutes.`,
          senderName: actorName,
          isTransactional: true,
          includeWhatsappFallback: true
        });
      } catch {}
    }
    await logAuditEvent(
      { id: Number(req.authSession!.user_id), name: actorName, role: String(req.authSession!.role || 'admin') },
      'CLIENT_RESET_CODE_ISSUED',
      'members',
      id
    );
    res.json({
      success: true,
      resetCode,
      expiresAt,
      memberName: existing.name,
      identifier: existing.phone || existing.email || ''
    });
  })
);

app.delete(
  '/api/admin/members/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid client ID.' });
      return;
    }
    const member = await db.get<{ phone: string }>('SELECT phone FROM members WHERE id = ?', [id]);
    if (!member) {
      res.status(404).json({ error: 'Client not found.' });
      return;
    }
    await db.transaction(async (tx) => {
      await tx.run('DELETE FROM investments WHERE member_id = ? OR member_phone = ?', [id, member.phone]);
      await tx.run('DELETE FROM savings WHERE member_id = ? OR member_phone = ?', [id, member.phone]);
      await tx.run('DELETE FROM loans WHERE member_id = ? OR member_phone = ?', [id, member.phone]);
      await tx.run('DELETE FROM member_cycles WHERE member_id = ? OR member_phone = ?', [id, member.phone]);
      await tx.run('DELETE FROM cycle_exit_requests WHERE member_id = ? OR member_phone = ?', [id, member.phone]);
      await tx.run('DELETE FROM client_notifications WHERE member_id = ? OR member_phone = ?', [id, member.phone]);
      await tx.run('DELETE FROM client_password_changes WHERE member_id = ? OR member_phone = ?', [id, member.phone]);
      await tx.run("DELETE FROM auth_sessions WHERE role = 'member' AND user_id = ?", [id]);
      await tx.run('DELETE FROM members WHERE id = ?', [id]);
    });
    res.json({ success: true });
  })
);

async function resolveMember(identifierInput: string, fallbackName: string) {
  const raw = String(identifierInput || '').trim();
  const isEmail = raw.includes('@');
  const phone = isEmail ? '' : normalizePhone(raw);
  const m = isEmail
    ? await db.get<{ id: number; name: string; phone: string }>('SELECT id, name, phone FROM members WHERE lower(trim(email)) = lower(?) LIMIT 1', [raw])
    : await db.get<{ id: number; name: string; phone: string }>('SELECT id, name, phone FROM members WHERE phone = ? OR phone = ? LIMIT 1', [
        phone,
        raw
      ]);
  return {
    memberId: m ? Number(m.id) : null,
    memberPhone: m ? m.phone : phone,
    memberName: String(fallbackName || (m ? m.name : '')).trim() || 'Client',
    unresolvedEmail: Boolean(isEmail && !m)
  };
}

// Investments CRUD
app.post(
  '/api/admin/investments',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const ident = String(b.member_phone || b.member_email || b.member_identifier || '').trim();
    if (!ident || !b.plan_name || !b.amount) {
      res.status(400).json({ error: 'Client phone or email, plan name, and amount are required.' });
      return;
    }
    const amt = toNonNegativeNumber(b.amount);
    const expRet = toNonNegativeNumber(b.expected_return ?? b.amount);
    if (amt === null || expRet === null) {
      res.status(400).json({ error: 'Investment amounts must be valid non-negative numbers.' });
      return;
    }
    const m = await resolveMember(ident, b.member_name);
    if (m.unresolvedEmail) {
      res.status(404).json({ error: 'No client account found matching that email address.' });
      return;
    }
    const dur = String(b.duration || '60 Days').trim();
    const returnsDate = computeReturnsDate(todayISO(), dur, b.returns_date);
    const info = await db.run(
      `INSERT INTO investments (member_id, member_phone, member_name, plan_name, amount, expected_return, duration, returns_date, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [m.memberId, m.memberPhone, m.memberName, String(b.plan_name).trim(), amt, expRet, dur, returnsDate, String(b.status || 'active')]
    );
    if (m.memberId) {
      await db.run('UPDATE members SET total_invested = total_invested + ? WHERE id = ?', [amt, m.memberId]);
    }
    void db.run(
      `INSERT INTO client_notifications (member_id, member_phone, notif_type, cycle_name, title, message, is_read)
       VALUES (?, ?, 'account_update', ?, ?, ?, 0)`,
      [
        m.memberId,
        m.memberPhone,
        String(b.plan_name).trim(),
        'New Investment Recorded',
        `Your investment of UGX ${amt.toLocaleString('en-US')} in ${String(b.plan_name).trim()} has been added to your Client Portal.`
      ]
    ).catch(() => {});
    void sendPushToMember(m.memberId, m.memberPhone, {
      title: 'New Investment Recorded',
      body: `UGX ${amt.toLocaleString('en-US')} in ${String(b.plan_name).trim()} is now active on your account.`,
      url: './dashboard.html',
      tag: 'inv-' + info.lastInsertRowid,
      category: 'investment'
    });
    res.status(201).json({ id: info.lastInsertRowid });
  })
);

app.put(
  '/api/admin/investments/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid investment ID.' });
      return;
    }
    const b = req.body || {};
    const existing = await db.get<Record<string, any>>('SELECT * FROM investments WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Investment record not found.' });
      return;
    }
    const amt = toNonNegativeNumber(b.amount ?? existing.amount, Number(existing.amount || 0));
    const expRet = toNonNegativeNumber(b.expected_return ?? existing.expected_return, Number(existing.expected_return || 0));
    if (amt === null || expRet === null) {
      res.status(400).json({ error: 'Amounts must be valid non-negative numbers.' });
      return;
    }
    const dur = String(b.duration ?? existing.duration).trim() || '60 Days';
    const returnsDate = computeReturnsDate(
      String(existing.created_at || todayISO()),
      dur,
      b.returns_date ?? existing.returns_date
    );
    await db.transaction(async (tx) => {
      await tx.run(
        `UPDATE investments SET plan_name=?, amount=?, expected_return=?, duration=?, returns_date=?, status=? WHERE id=?`,
        [
          String(b.plan_name ?? existing.plan_name).trim(),
          amt,
          expRet,
          dur,
          returnsDate,
          String(b.status ?? existing.status),
          id
        ]
      );
      const delta = amt - Number(existing.amount || 0);
      if (delta !== 0 && existing.member_id) {
        await tx.run(
          'UPDATE members SET total_invested = CASE WHEN total_invested + ? < 0 THEN 0 ELSE total_invested + ? END WHERE id = ?',
          [delta, delta, existing.member_id]
        );
      }
    });
    res.json({ success: true });
  })
);

app.delete(
  '/api/admin/investments/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid investment ID.' });
      return;
    }
    await db.run('DELETE FROM investments WHERE id = ?', [id]);
    res.json({ success: true });
  })
);

// Savings CRUD
app.post(
  '/api/admin/savings',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const ident = String(b.member_phone || b.member_email || b.member_identifier || '').trim();
    if (!ident || !b.account_type) {
      res.status(400).json({ error: 'Client phone or email and account type are required.' });
      return;
    }
    const bal = toNonNegativeNumber(b.balance, 0);
    if (bal === null) {
      res.status(400).json({ error: 'Savings balance must be a valid non-negative number.' });
      return;
    }
    const m = await resolveMember(ident, b.member_name);
    if (m.unresolvedEmail) {
      res.status(404).json({ error: 'No client account found matching that email address.' });
      return;
    }
    const acctType = String(b.account_type).trim();
    const status = normalizeSavingsStatus(acctType, b.status);
    const info = await db.run(
      `INSERT INTO savings (member_id, member_phone, member_name, account_type, balance, open_date, status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [m.memberId, m.memberPhone, m.memberName, acctType, bal, todayISO(), status]
    );
    if (m.memberId && bal > 0) {
      await db.run('UPDATE members SET balance = balance + ? WHERE id = ?', [bal, m.memberId]);
    }
    void db.run(
      `INSERT INTO client_notifications (member_id, member_phone, notif_type, cycle_name, title, message, is_read)
       VALUES (?, ?, 'account_update', ?, ?, ?, 0)`,
      [
        m.memberId,
        m.memberPhone,
        acctType,
        'Savings Deposit Credited',
        `${acctType} balance updated by UGX ${bal.toLocaleString('en-US')} (${status}).`
      ]
    ).catch(() => {});
    void sendPushToMember(m.memberId, m.memberPhone, {
      title: 'Savings Deposit Credited',
      body: `${acctType} updated with UGX ${bal.toLocaleString('en-US')} (${status}).`,
      url: './dashboard.html',
      tag: 'sav-' + info.lastInsertRowid,
      category: 'savings'
    });
    res.status(201).json({ id: info.lastInsertRowid });
  })
);

app.put(
  '/api/admin/savings/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid savings ID.' });
      return;
    }
    const b = req.body || {};
    const existing = await db.get<Record<string, any>>('SELECT * FROM savings WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Savings record not found.' });
      return;
    }
    const bal = toNonNegativeNumber(b.balance ?? existing.balance, Number(existing.balance || 0));
    if (bal === null) {
      res.status(400).json({ error: 'Balance must be a valid non-negative number.' });
      return;
    }
    const acctType = String(b.account_type ?? existing.account_type).trim();
    const status = normalizeSavingsStatus(acctType, b.status ?? existing.status);
    await db.run('UPDATE savings SET account_type=?, balance=?, status=? WHERE id=?', [acctType, bal, status, id]);
    res.json({ success: true });
  })
);

app.delete(
  '/api/admin/savings/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid savings ID.' });
      return;
    }
    await db.run('DELETE FROM savings WHERE id = ?', [id]);
    res.json({ success: true });
  })
);

// Loans CRUD
app.post(
  '/api/admin/loans',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const ident = String(b.member_phone || b.member_email || b.member_identifier || '').trim();
    if (!ident || !b.amount) {
      res.status(400).json({ error: 'Client phone or email and loan amount are required.' });
      return;
    }
    const amt = toNonNegativeNumber(b.amount);
    if (amt === null) {
      res.status(400).json({ error: 'Loan amount must be a valid non-negative number.' });
      return;
    }
    const m = await resolveMember(ident, b.member_name);
    if (m.unresolvedEmail) {
      res.status(404).json({ error: 'No client account found matching that email address.' });
      return;
    }
    const dur = String(b.duration || '30 days').trim();
    const reqDate = String(b.request_date || todayISO());
    const returnDate = computeLoanReturnDate(reqDate, dur, b.return_date);
    const info = await db.run(
      `INSERT INTO loans (member_id, member_phone, member_name, amount, purpose, duration, interest_rate, status, request_date, return_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        m.memberId,
        m.memberPhone,
        m.memberName,
        amt,
        String(b.purpose || '').trim(),
        dur,
        String(b.interest_rate || '10%').trim(),
        String(b.status || 'active'),
        reqDate,
        returnDate
      ]
    );
    void db.run(
      `INSERT INTO client_notifications (member_id, member_phone, notif_type, cycle_name, title, message, is_read)
       VALUES (?, ?, 'loan_notice', ?, ?, ?, 0)`,
      [
        m.memberId,
        m.memberPhone,
        `LOAN_NEW:${info.lastInsertRowid}`,
        'Client Loan Recorded',
        `Loan of UGX ${amt.toLocaleString('en-US')} recorded. Repayment date: ${returnDate}.`
      ]
    ).catch(() => {});
    void sendPushToMember(m.memberId, m.memberPhone, {
      title: 'Client Loan Recorded',
      body: `UGX ${amt.toLocaleString('en-US')} loan recorded. Returning date: ${returnDate}.`,
      url: './dashboard.html',
      tag: 'loan-' + info.lastInsertRowid,
      category: 'loan_reminder'
    });
    res.status(201).json({ id: info.lastInsertRowid });
  })
);

app.post(
  '/api/admin/loans/:id/remind',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid loan ID.' });
      return;
    }
    const loan = await db.get<Record<string, any>>('SELECT * FROM loans WHERE id = ?', [id]);
    if (!loan) {
      res.status(404).json({ error: 'Loan record not found.' });
      return;
    }
    const info = buildLoanReminderText(loan);
    if (!info) {
      res.status(400).json({ error: 'This loan is already settled/paid.' });
      return;
    }
    const key = `LOAN:${loan.id}:${todayISO()}:manual`;
    await db.run(
      `INSERT INTO client_notifications (member_id, member_phone, notif_type, cycle_name, title, message, is_read)
       VALUES (?, ?, 'loan_reminder', ?, ?, ?, 0)`,
      [loan.member_id || null, String(loan.member_phone || ''), key, info.title, info.message]
    );
    const pushRes = await sendPushToMember(loan.member_id, String(loan.member_phone || ''), {
      title: info.title,
      body: info.message,
      url: './dashboard.html',
      tag: 'loan-remind-' + loan.id + '-' + Date.now(),
      category: 'loan_reminder'
    });
    res.json({ success: true, pushDelivered: pushRes.sent });
  })
);

app.put(
  '/api/admin/loans/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid loan ID.' });
      return;
    }
    const b = req.body || {};
    const existing = await db.get<Record<string, any>>('SELECT * FROM loans WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Loan record not found.' });
      return;
    }
    const amt = toNonNegativeNumber(b.amount ?? existing.amount, Number(existing.amount || 0));
    if (amt === null) {
      res.status(400).json({ error: 'Loan amount must be a valid non-negative number.' });
      return;
    }
    const dur = String(b.duration ?? existing.duration).trim() || '30 days';
    const reqDate = String(b.request_date ?? existing.request_date ?? todayISO());
    const returnDate = computeLoanReturnDate(reqDate, dur, b.return_date ?? existing.return_date);
    await db.run(
      `UPDATE loans SET amount=?, purpose=?, duration=?, interest_rate=?, return_date=?, status=? WHERE id=?`,
      [
        amt,
        String(b.purpose ?? existing.purpose).trim(),
        dur,
        String(b.interest_rate ?? existing.interest_rate).trim(),
        returnDate,
        String(b.status ?? existing.status),
        id
      ]
    );
    res.json({ success: true });
  })
);

app.delete(
  '/api/admin/loans/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid loan ID.' });
      return;
    }
    await db.run('DELETE FROM loans WHERE id = ?', [id]);
    res.json({ success: true });
  })
);

// Client Cycles CRUD
app.post(
  '/api/admin/member-cycles',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    if (!b.cycle_name) {
      res.status(400).json({ error: 'Cycle name is required.' });
      return;
    }
    const contrib = toNonNegativeNumber(b.contribution, 0);
    if (contrib === null) {
      res.status(400).json({ error: 'Contribution must be a valid non-negative number.' });
      return;
    }
    const ident = String(b.member_phone || b.member_email || b.member_identifier || '').trim();
    const m = await resolveMember(ident, b.member_name || '');
    if (m.unresolvedEmail) {
      res.status(404).json({ error: 'No client account found matching that email address.' });
      return;
    }
    const totalClients = Math.max(2, Number(b.number_of_members || 10));
    const cycleNum = Math.min(totalClients, Math.max(1, Number(b.cycle_number || 1)));
    const cycleType = String(b.cycle_type || 'public').toLowerCase() === 'custom' ? 'custom' : 'public';
    const info = await db.run(
      `INSERT INTO member_cycles (member_id, member_phone, member_name, cycle_name, contribution, payout_duration, number_of_members, cycle_number, cycle_type, join_date, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        m.memberId,
        m.memberPhone,
        m.memberName,
        String(b.cycle_name).trim(),
        contrib,
        String(b.payout_duration || 'Monthly').trim(),
        totalClients,
        cycleNum,
        cycleType,
        String(b.join_date || todayISO()),
        String(b.status || 'active')
      ]
    );
    void sendPushToMember(m.memberId, m.memberPhone, {
      title: 'Added to Savings Cycle',
      body: `You were added to ${String(b.cycle_name).trim()} (Cycle Turn #${cycleNum}).`,
      url: './dashboard.html',
      tag: 'cyc-' + info.lastInsertRowid,
      category: 'cycle'
    });
    res.status(201).json({ id: info.lastInsertRowid });
  })
);

async function notifyCyclePeersOnExit(
  tx: Pick<DatabaseManager, 'all' | 'get' | 'run'>,
  exitingCycle: {
    cycle_name: string;
    member_id?: number | null;
    member_phone: string;
    member_name?: string;
  },
  fallbackExiterName?: string
) {
  const cycleName = String(exitingCycle.cycle_name || '').trim();
  if (!cycleName) return;

  const exiterMemberId =
    exitingCycle.member_id !== null && exitingCycle.member_id !== undefined ? Number(exitingCycle.member_id) : null;
  const exiterPhone = normalizePhone(String(exitingCycle.member_phone || ''));

  let exiterName = String(fallbackExiterName || exitingCycle.member_name || '').trim();
  if (exiterMemberId) {
    const mRow = await tx.get<{ name: string }>('SELECT name FROM members WHERE id = ?', [exiterMemberId]);
    if (mRow && mRow.name) exiterName = String(mRow.name).trim();
  }
  if (!exiterName) exiterName = 'A client';

  const peers = await tx.all<Record<string, any>>(
    `SELECT member_id, member_phone, member_name
     FROM member_cycles
     WHERE LOWER(TRIM(cycle_name)) = LOWER(TRIM(?))
       AND LOWER(COALESCE(status, 'active')) NOT IN ('exited', 'stopped')`,
    [cycleName]
  );

  const seenRecipients = new Set<string>();
  for (const p of peers) {
    const pId = p.member_id !== null && p.member_id !== undefined ? Number(p.member_id) : null;
    const pPhone = normalizePhone(String(p.member_phone || ''));
    const isSelf = (pId !== null && exiterMemberId !== null && pId === exiterMemberId) || (pPhone !== '' && pPhone === exiterPhone);
    if (isSelf) continue;

    const dedupKey = pId !== null ? `id:${pId}` : `ph:${pPhone}`;
    if (seenRecipients.has(dedupKey)) continue;
    seenRecipients.add(dedupKey);

    await tx.run(
      `INSERT INTO client_notifications (member_id, member_phone, notif_type, cycle_name, title, message, is_read)
       VALUES (?, ?, 'cycle_exit', ?, ?, ?, 0)`,
      [
        pId,
        pPhone || String(p.member_phone || ''),
        cycleName,
        'Client Left Your Cycle',
        `${exiterName} has left your cycle (${cycleName}).`
      ]
    );
  }
}

app.put(
  '/api/admin/member-cycles/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid cycle record ID.' });
      return;
    }
    const b = req.body || {};
    const existing = await db.get<Record<string, any>>('SELECT * FROM member_cycles WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Cycle record not found.' });
      return;
    }
    const contrib = toNonNegativeNumber(b.contribution ?? existing.contribution, Number(existing.contribution || 0));
    if (contrib === null) {
      res.status(400).json({ error: 'Contribution must be a valid non-negative number.' });
      return;
    }
    const totalClients = Math.max(2, Number(b.number_of_members ?? existing.number_of_members ?? 10));
    const cycleNum = Math.min(totalClients, Math.max(1, Number(b.cycle_number ?? existing.cycle_number ?? 1)));
    const cycleType = String(b.cycle_type ?? existing.cycle_type ?? 'public').toLowerCase() === 'custom' ? 'custom' : 'public';
    const nextStatus = String(b.status ?? existing.status);
    const prevStatusLower = String(existing.status || 'active').toLowerCase();
    const nextStatusLower = nextStatus.toLowerCase();
    const transitioningToExited =
      prevStatusLower !== 'exited' &&
      prevStatusLower !== 'stopped' &&
      (nextStatusLower === 'exited' || nextStatusLower === 'stopped');

    await db.transaction(async (tx) => {
      await tx.run(
        `UPDATE member_cycles SET cycle_name=?, contribution=?, payout_duration=?, number_of_members=?, cycle_number=?, cycle_type=?, status=? WHERE id=?`,
        [
          String(b.cycle_name ?? existing.cycle_name).trim(),
          contrib,
          String(b.payout_duration ?? existing.payout_duration).trim(),
          totalClients,
          cycleNum,
          cycleType,
          nextStatus,
          id
        ]
      );

      if (transitioningToExited) {
        const processedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
        await tx.run(
          "UPDATE cycle_exit_requests SET status = 'approved', processed_at = ? WHERE member_cycle_id = ? AND status = 'pending'",
          [processedAt, id]
        );
        await notifyCyclePeersOnExit(tx, {
          cycle_name: String(b.cycle_name ?? existing.cycle_name).trim(),
          member_id: existing.member_id,
          member_phone: existing.member_phone,
          member_name: existing.member_name
        });
      }
    });
    res.json({ success: true });
  })
);

app.delete(
  '/api/admin/member-cycles/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid cycle record ID.' });
      return;
    }
    await db.transaction(async (tx) => {
      await tx.run('DELETE FROM cycle_exit_requests WHERE member_cycle_id = ?', [id]);
      await tx.run('DELETE FROM member_cycles WHERE id = ?', [id]);
    });
    res.json({ success: true });
  })
);

// Investment Plans CRUD (public catalog)
app.post(
  '/api/admin/plans',
  requireStaffRole('tech_market', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    if (!b.name || !b.price) {
      res.status(400).json({ error: 'Plan name and investment price are required.' });
      return;
    }
    const price = toNonNegativeNumber(b.price);
    const expRet = toNonNegativeNumber(b.expected_return ?? b.price);
    if (price === null || expRet === null) {
      res.status(400).json({ error: 'Plan prices must be valid non-negative numbers.' });
      return;
    }
    const minRet = toNonNegativeNumber(b.min_return ?? b.expected_return ?? b.price, price);
    const maxRet = toNonNegativeNumber(b.max_return ?? b.expected_return ?? b.price, expRet);
    const risk = String(b.risk || 'Low');
    const riskLevel = risk === 'High' ? 3 : risk === 'Medium' ? 2 : 1;
    const info = await db.run(
      `INSERT INTO investment_plans (name, price, expected_return, min_return, max_return, duration, risk, risk_level, description, image_url, image_alt, slots_left, status, badge)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        String(b.name).trim(),
        price,
        expRet,
        minRet ?? price,
        maxRet ?? expRet,
        String(b.duration || '30 Days').trim(),
        risk,
        riskLevel,
        String(b.description || '').trim(),
        sanitizeUrl(String(b.image_url || '/assets/shimogy/graph_ddbd7244.jpg'), '/assets/shimogy/graph_ddbd7244.jpg', true),
        String(b.image_alt || `${b.name} investment plan`).trim(),
        Math.max(0, Number(b.slots_left ?? 5)),
        String(b.status || 'available'),
        String(b.badge || '').trim()
      ]
    );
    void sendPushToAll({
      title: 'New Investment Plan Available',
      body: `${String(b.name).trim()} · Capital UGX ${price.toLocaleString('en-US')} -> Est. Return UGX ${expRet.toLocaleString('en-US')}`,
      url: './investments.html',
      tag: 'plan-' + info.lastInsertRowid,
      category: 'plan'
    });
    res.status(201).json({ id: info.lastInsertRowid });
  })
);

app.put(
  '/api/admin/plans/:id',
  requireStaffRole('tech_market', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid plan ID.' });
      return;
    }
    const b = req.body || {};
    const existing = await db.get<Record<string, any>>('SELECT * FROM investment_plans WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Plan not found.' });
      return;
    }
    const risk = String(b.risk ?? existing.risk);
    const riskLevel = risk === 'High' ? 3 : risk === 'Medium' ? 2 : 1;
    const priceNum = toNonNegativeNumber(b.price ?? existing.price, Number(existing.price || 0));
    const expRetNum = toNonNegativeNumber(b.expected_return ?? existing.expected_return, Number(existing.expected_return || 0));
    const minRetNum = toNonNegativeNumber(b.min_return ?? existing.min_return ?? priceNum, Number(priceNum || 0));
    const maxRetNum = toNonNegativeNumber(b.max_return ?? existing.max_return ?? expRetNum, Number(expRetNum || 0));
    const slotsNum = toNonNegativeNumber(b.slots_left ?? existing.slots_left, Number(existing.slots_left || 0));
    if (priceNum === null || expRetNum === null || slotsNum === null) {
      res.status(400).json({ error: 'Plan prices and slot counts must be valid non-negative numbers.' });
      return;
    }
    const nextPlanName = String(b.name ?? existing.name).trim();
    await db.run(
      `UPDATE investment_plans
       SET name=?, price=?, expected_return=?, min_return=?, max_return=?, duration=?, risk=?, risk_level=?, description=?, image_url=?, image_alt=?, slots_left=?, status=?, badge=?
       WHERE id=?`,
      [
        nextPlanName,
        priceNum,
        expRetNum,
        minRetNum ?? priceNum,
        maxRetNum ?? expRetNum,
        String(b.duration ?? existing.duration).trim(),
        risk,
        riskLevel,
        String(b.description ?? existing.description).trim(),
        sanitizeUrl(String(b.image_url ?? existing.image_url), '/assets/shimogy/graph_ddbd7244.jpg', true),
        String(b.image_alt ?? existing.image_alt).trim(),
        slotsNum,
        String(b.status ?? existing.status),
        String(b.badge ?? existing.badge).trim(),
        id
      ]
    );
    // Propagate updated returns range to all booked investment slots matching this plan across accounts
    await db.run(
      `UPDATE investments
       SET expected_return = ?, min_return = ?, max_return = ?
       WHERE LOWER(TRIM(plan_name)) = LOWER(TRIM(?)) OR LOWER(TRIM(plan_name)) = LOWER(TRIM(?))`,
      [expRetNum, minRetNum ?? priceNum, maxRetNum ?? expRetNum, String(existing.name || ''), nextPlanName]
    );
    res.json({ success: true });
  })
);

app.delete(
  '/api/admin/plans/:id',
  requireStaffRole('tech_market', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid plan ID.' });
      return;
    }
    await db.run('DELETE FROM investment_plans WHERE id = ?', [id]);
    res.json({ success: true });
  })
);

// Public Cycles CRUD
app.post(
  '/api/admin/public-cycles',
  requireStaffRole('tech_market', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    if (!b.name || !b.contribution) {
      res.status(400).json({ error: 'Cycle name and contribution amount are required.' });
      return;
    }
    const contribNum = toNonNegativeNumber(b.contribution);
    if (contribNum === null) {
      res.status(400).json({ error: 'Cycle contribution must be a valid non-negative number.' });
      return;
    }
    const info = await db.run(
      `INSERT INTO public_cycles (name, contribution, payout_duration, description, image_url, image_alt, status)
       VALUES (?, ?, ?, ?, ?, ?, 'Active')`,
      [
        String(b.name).trim(),
        contribNum,
        String(b.payout_duration || 'Monthly').trim(),
        String(b.description || '').trim(),
        sanitizeUrl(String(b.image_url || '/assets/shimogy/partnership_65dac3a6.jpg'), '/assets/shimogy/partnership_65dac3a6.jpg', true),
        String(b.image_alt || `${b.name} savings cycle`).trim()
      ]
    );
    void sendPushToAll({
      title: 'New Savings Cycle Open',
      body: `${String(b.name).trim()} · Contribution UGX ${contribNum.toLocaleString('en-US')} (${String(b.payout_duration || 'Monthly').trim()})`,
      url: './cycles.html',
      tag: 'pub-cycle-' + info.lastInsertRowid,
      category: 'cycle'
    });
    res.status(201).json({ id: info.lastInsertRowid });
  })
);

app.put(
  '/api/admin/public-cycles/:id',
  requireStaffRole('tech_market', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid public cycle ID.' });
      return;
    }
    const b = req.body || {};
    const existing = await db.get<Record<string, any>>('SELECT * FROM public_cycles WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Public cycle not found.' });
      return;
    }
    const contribNum = toNonNegativeNumber(b.contribution ?? existing.contribution, Number(existing.contribution || 0));
    if (contribNum === null) {
      res.status(400).json({ error: 'Cycle contribution must be a valid non-negative number.' });
      return;
    }
    await db.run(
      `UPDATE public_cycles SET name=?, contribution=?, payout_duration=?, description=?, image_url=?, image_alt=?, status='Active'
       WHERE id=?`,
      [
        String(b.name ?? existing.name).trim(),
        contribNum,
        String(b.payout_duration ?? existing.payout_duration).trim(),
        String(b.description ?? existing.description).trim(),
        sanitizeUrl(String(b.image_url ?? existing.image_url), '/assets/shimogy/partnership_65dac3a6.jpg', true),
        String(b.image_alt ?? existing.image_alt).trim(),
        id
      ]
    );
    res.json({ success: true });
  })
);

app.delete(
  '/api/admin/public-cycles/:id',
  requireStaffRole('tech_market', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid public cycle ID.' });
      return;
    }
    await db.run('DELETE FROM public_cycles WHERE id = ?', [id]);
    res.json({ success: true });
  })
);

// Updates CRUD
app.post(
  '/api/admin/updates',
  requireStaffRole('tech_market', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    if (!b.title || !b.excerpt || !b.detail) {
      res.status(400).json({ error: 'Title, excerpt, and full detail are required.' });
      return;
    }
    const imgUrl = sanitizeUrl(String(b.image_url || '/assets/shimogy/graph_ddbd7244.jpg'), '/assets/shimogy/graph_ddbd7244.jpg', true);
    const info = await db.run(
      `INSERT INTO updates (title, category, excerpt, detail, image_url, image_alt, published_date, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'published')`,
      [
        String(b.title).trim(),
        String(b.category || 'news'),
        String(b.excerpt).trim(),
        String(b.detail).trim(),
        imgUrl,
        String(b.image_alt || b.title).trim(),
        String(b.published_date || todayISO())
      ]
    );
    void sendPushToAll({
      title: 'SHIMOGY Update: ' + String(b.title).trim(),
      body: String(b.excerpt).trim(),
      url: './updates.html',
      tag: 'update-' + info.lastInsertRowid,
      category: 'update',
      image: imgUrl
    });
    res.status(201).json({ id: info.lastInsertRowid });
  })
);

app.post(
  '/api/admin/pwa/broadcast',
  requireStaffRole('tech_market', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const title = String(b.title || '').trim().slice(0, 120);
    const message = String(b.body !== undefined ? b.body : (b.message || '')).trim().slice(0, 320);
    const url = sanitizeSameOriginPath(String(b.url || './updates.html'), './updates.html');
    const image = sanitizeUrl(String(b.image || b.image_url || ''), '', true);
    if (!title || !message) {
      res.status(400).json({ error: 'Notification title and message are required.' });
      return;
    }
    const pushRes = await sendPushToAll({
      title,
      body: message,
      url,
      tag: 'admin-broadcast-' + Date.now(),
      category: 'broadcast',
      image
    });
    await logAuditEvent(
      { id: req.authSession!.user_id, name: req.authSession!.staff_name, role: req.authSession!.role },
      'PWA_PUSH_BROADCAST',
      'push_subscriptions',
      title,
      '',
      { sent: pushRes.sent, failed: pushRes.failed, has_image: Boolean(image) }
    );
    res.json({ success: true, sent: pushRes.sent, failed: pushRes.failed, image });
  })
);

app.delete(
  '/api/admin/updates/:id',
  requireStaffRole('tech_market', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid update ID.' });
      return;
    }
    await db.run('DELETE FROM updates WHERE id = ?', [id]);
    res.json({ success: true });
  })
);

// Service Requests
app.put(
  '/api/admin/requests/:id',
  requireStaffRole('operations', 'manager', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid request ID.' });
      return;
    }
    const { status } = req.body || {};
    await db.run('UPDATE service_requests SET status = ? WHERE id = ?', [String(status || 'reviewed'), id]);
    res.json({ success: true });
  })
);

app.delete(
  '/api/admin/requests/:id',
  requireStaffRole('operations', 'manager', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid request ID.' });
      return;
    }
    await db.run('DELETE FROM service_requests WHERE id = ?', [id]);
    res.json({ success: true });
  })
);

// Route Inbound Service Request directly into Transaction Request or Account Application
app.post(
  '/api/staff/service-requests/:id/route',
  requireStaffRole('operations', 'manager', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid service request ID.' });
      return;
    }
    const sr = await db.get<Record<string, any>>('SELECT * FROM service_requests WHERE id = ?', [id]);
    if (!sr) {
      res.status(404).json({ error: 'Service request not found.' });
      return;
    }
    const b = req.body || {};
    const routeTo = String(b.route_to || (String(sr.request_type || '').toLowerCase().includes('sav') ? 'account' : 'transaction')).toLowerCase();
    const session = req.authSession!;
    const now = nowTimestampISO();
    let parsedDetails: Record<string, any> = {};
    try {
      parsedDetails = JSON.parse(String(sr.details_json || '{}'));
    } catch {}

    const normPhone = normalizePhone(String(sr.applicant_phone || ''));
    let member = await db.get<Record<string, any>>('SELECT * FROM members WHERE phone = ? OR id = ? LIMIT 1', [
      normPhone,
      Number(parsedDetails.member_id || 0)
    ]);

    if (routeTo === 'account') {
      const appCode = `ACC-${new Date().getUTCFullYear()}-${Date.now().toString().slice(-4)}${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
      const productType = String(b.product_type || parsedDetails.product_type || 'Secure Savings').trim();
      const serviceTeam = deriveServiceTeam(productType, sr.request_type, b.service_team || sr.service_team);
      const info = await db.run(
        `INSERT INTO account_applications
         (application_code, member_id, duplicate_match_id, full_legal_name, primary_phone, product_type, service_team, kyc_id_captured, kyc_details_checked, terms_accepted, comm_pref_recorded, status, created_by_id, created_by_name, opening_balance, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 1, 1, 'DRAFT', ?, ?, 0, ?, ?)`,
        [
          appCode,
          member ? Number(member.id) : null,
          member ? Number(member.id) : null,
          String(sr.applicant_name || 'Applicant'),
          normPhone,
          ACCOUNT_PRODUCT_PREFIX[productType] ? productType : 'Secure Savings',
          serviceTeam,
          Number(session.user_id),
          String(session.staff_name || session.identifier),
          now,
          now
        ]
      );
      await db.run("UPDATE service_requests SET status = 'routed', service_team = ? WHERE id = ?", [serviceTeam, id]);
      await logAuditEvent(
        { id: session.user_id, name: session.staff_name, role: session.role },
        'SERVICE_REQUEST_ROUTED_ACCOUNT',
        'account_applications',
        appCode,
        '',
        { source_request_id: id, service_team: serviceTeam }
      );
      const record = await db.get('SELECT * FROM account_applications WHERE id = ?', [info.lastInsertRowid]);
      res.status(201).json({ routedTo: 'account', record });
      return;
    }

    if (!member) {
      res.status(409).json({
        error: `No active Client profile found for ${sr.applicant_name} (${sr.applicant_phone}). Route as "Open Account" first to register and KYC this client.`
      });
      return;
    }

    const reqType = String(sr.request_type || '').toLowerCase();
    const serviceCode = reqType.includes('loan')
      ? 'smart_loans'
      : reqType.includes('cycle')
      ? 'saving_cycles'
      : reqType.includes('invest')
      ? 'smart_investments'
      : 'secure_savings';
    const txType = reqType.includes('loan')
      ? 'loan_disbursement'
      : reqType.includes('withdraw')
      ? 'withdrawal'
      : reqType.includes('invest')
      ? 'investment_contribution'
      : 'deposit';
    const serviceTeam = deriveServiceTeam(serviceCode, txType, b.service_team || sr.service_team);
    const rawAmountCandidate =
      b.amount !== undefined && b.amount !== null && String(b.amount).trim() !== ''
        ? b.amount
        : parsedDetails.amount !== undefined && parsedDetails.amount !== null && String(parsedDetails.amount).trim() !== ''
          ? parsedDetails.amount
          : parsedDetails.requested_amount !== undefined
            ? parsedDetails.requested_amount
            : parsedDetails.capital !== undefined
              ? parsedDetails.capital
              : null;
    const cleanedAmt =
      rawAmountCandidate !== null ? Number(String(rawAmountCandidate).replace(/[^\d.]/g, '')) : NaN;
    if (!Number.isFinite(cleanedAmt) || cleanedAmt <= 0) {
      res.status(400).json({
        error: 'Cannot route request without a valid amount. Enter the exact UGX amount from the client request before routing.'
      });
      return;
    }
    const amountNum = Math.round(cleanedAmt);
    const { finance_simple_tx_limit: simpleTxLimit } = await getGovernanceLimits();
    const isSimpleDirect = amountNum <= simpleTxLimit;
    const txStatus = isSimpleDirect ? 'APPROVED_AWAITING_FINANCE' : 'PENDING';
    const routingTier = isSimpleDirect ? 'SIMPLE_DIRECT_FINANCE' : 'MANAGER_APPROVAL_REQUIRED';
    const reqChannelRaw = String(b.channel || parsedDetails.channel || 'MOMO').trim().toUpperCase();
    const reqChannel = reqChannelRaw === 'CASH' ? 'CASH' : reqChannelRaw === 'BANK' ? 'BANK' : 'MOMO';
    const reqDest = String(b.destination || parsedDetails.destination || member.name || '').trim().slice(0, 160);
    const accRow = parsedDetails.account_id
      ? await db.get<{ id: number; account_number: string }>('SELECT id, account_number FROM accounts WHERE id = ? AND member_id = ?', [
          Number(parsedDetails.account_id),
          member.id
        ])
      : await db.get<{ id: number; account_number: string }>('SELECT id, account_number FROM accounts WHERE member_id = ? ORDER BY id ASC LIMIT 1', [
          member.id
        ]);
    const reqCode = parsedDetails.request_code && /^SG-/i.test(String(parsedDetails.request_code))
      ? String(parsedDetails.request_code).toUpperCase()
      : `SG-RT-${Date.now().toString().slice(-5)}${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
    const info = await db.run(
      `INSERT INTO transaction_requests
       (request_code, member_id, member_name, member_phone, account_id, account_number, service_code, service_team, routing_tier, transaction_type, amount, purpose, proposed_beneficiary, proposed_channel, intake_reference, supporting_docs_json, status, created_by_id, created_by_name, created_by_role, manager_name, manager_decision_at, decision_reason, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        reqCode,
        member.id,
        String(member.name),
        String(member.phone),
        accRow ? accRow.id : null,
        accRow ? accRow.account_number : '',
        serviceCode,
        serviceTeam,
        routingTier,
        txType,
        amountNum,
        String(parsedDetails.purpose || parsedDetails.title || parsedDetails.notes || `Routed from enquiry #${id}`).slice(0, 380),
        reqDest,
        reqChannel,
        `SR-${id}`,
        txStatus,
        Number(session.user_id),
        String(session.staff_name || session.identifier),
        String(session.role || 'operations'),
        isSimpleDirect ? 'Simple Tx Policy (Operations → Finance)' : '',
        isSimpleDirect ? now : '',
        isSimpleDirect ? `Routed directly to Finance (<= UGX ${simpleTxLimit.toLocaleString('en-US')})` : '',
        now,
        now
      ]
    );
    await db.run("UPDATE service_requests SET status = 'routed', service_team = ? WHERE id = ?", [serviceTeam, id]);
    await logAuditEvent(
      { id: session.user_id, name: session.staff_name, role: session.role },
      'SERVICE_REQUEST_ROUTED_TX',
      'transaction_requests',
      reqCode,
      '',
      { source_request_id: id, amount: amountNum, service_team: serviceTeam, routing_tier: routingTier }
    );
    const record = await db.get('SELECT * FROM transaction_requests WHERE id = ?', [info.lastInsertRowid]);
    res.status(201).json({ routedTo: 'transaction', record });
  })
);

// Data Deletion Request Processing
app.post(
  '/api/admin/deletion-requests/:id/process',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid deletion request ID.' });
      return;
    }
    const { action } = req.body || {};
    const reqRow = await db.get<Record<string, any>>('SELECT * FROM deletion_requests WHERE id = ?', [id]);
    if (!reqRow) {
      res.status(404).json({ error: 'Deletion request not found.' });
      return;
    }

    await db.transaction(async (tx) => {
      const processedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
      if (action === 'purge') {
        const phone = normalizePhone(reqRow.phone);
        const member = await tx.get<{ id: number; phone: string }>('SELECT id, phone FROM members WHERE phone = ?', [phone]);
        if (member) {
          await tx.run('DELETE FROM investments WHERE member_id = ? OR member_phone = ?', [member.id, member.phone]);
          await tx.run('DELETE FROM savings WHERE member_id = ? OR member_phone = ?', [member.id, member.phone]);
          await tx.run('DELETE FROM loans WHERE member_id = ? OR member_phone = ?', [member.id, member.phone]);
          await tx.run('DELETE FROM member_cycles WHERE member_id = ? OR member_phone = ?', [member.id, member.phone]);
          await tx.run('DELETE FROM cycle_exit_requests WHERE member_id = ? OR member_phone = ?', [member.id, member.phone]);
          await tx.run('DELETE FROM client_notifications WHERE member_id = ? OR member_phone = ?', [member.id, member.phone]);
          await tx.run('DELETE FROM client_password_changes WHERE member_id = ? OR member_phone = ?', [member.id, member.phone]);
          await tx.run("DELETE FROM auth_sessions WHERE role = 'member' AND user_id = ?", [member.id]);
          await tx.run('DELETE FROM members WHERE id = ?', [member.id]);
        }
        await tx.run('DELETE FROM service_requests WHERE applicant_phone = ?', [phone]);
        await tx.run("UPDATE deletion_requests SET status = 'completed', processed_at = ? WHERE id = ?", [processedAt, id]);
      } else if (action === 'reject') {
        await tx.run("UPDATE deletion_requests SET status = 'rejected', processed_at = ? WHERE id = ?", [processedAt, id]);
      } else {
        await tx.run("UPDATE deletion_requests SET status = 'completed', processed_at = ? WHERE id = ?", [processedAt, id]);
      }
    });

    res.json({ success: true });
  })
);

// Cycle Exit Approval / Decline Processing
app.post(
  '/api/admin/cycle-exit-requests/:id/process',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    const action = String((req.body && req.body.action) || '').toLowerCase();
    if (!id || (action !== 'approve' && action !== 'decline')) {
      res.status(400).json({ error: 'Valid request ID and action (approve or decline) are required.' });
      return;
    }

    const reqRow = await db.get<Record<string, any>>('SELECT * FROM cycle_exit_requests WHERE id = ?', [id]);
    if (!reqRow) {
      res.status(404).json({ error: 'Cycle exit request not found.' });
      return;
    }
    if (String(reqRow.status || 'pending').toLowerCase() !== 'pending') {
      res.status(409).json({ error: 'This cycle exit request has already been processed.' });
      return;
    }

    const processedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);

    await db.transaction(async (tx) => {
      if (action === 'approve') {
        const cycleRow = await tx.get<Record<string, any>>('SELECT * FROM member_cycles WHERE id = ?', [
          reqRow.member_cycle_id
        ]);
        const finalCycleStatus = String(reqRow.action_type || 'exit').toLowerCase() === 'stop' ? 'stopped' : 'exited';

        if (cycleRow) {
          await tx.run('UPDATE member_cycles SET status = ? WHERE id = ?', [finalCycleStatus, cycleRow.id]);
        }
        await tx.run("UPDATE cycle_exit_requests SET status = 'approved', processed_at = ? WHERE id = ?", [
          processedAt,
          id
        ]);

        // Notify all other active clients sharing this cycle
        await notifyCyclePeersOnExit(
          tx,
          {
            cycle_name: String((cycleRow && cycleRow.cycle_name) || reqRow.cycle_name),
            member_id: cycleRow ? cycleRow.member_id : reqRow.member_id,
            member_phone: String((cycleRow && cycleRow.member_phone) || reqRow.member_phone),
            member_name: String((cycleRow && cycleRow.member_name) || reqRow.member_name)
          },
          String(reqRow.member_name || 'A client')
        );

        // Notify the requesting client that Admin accepted their exit
        await tx.run(
          `INSERT INTO client_notifications (member_id, member_phone, notif_type, cycle_name, title, message, is_read)
           VALUES (?, ?, 'cycle_exit_approved', ?, ?, ?, 0)`,
          [
            reqRow.member_id || null,
            String(reqRow.member_phone || ''),
            String(reqRow.cycle_name || ''),
            'Cycle Exit Approved',
            `Your request to exit ${reqRow.cycle_name} was approved by Admin.`
          ]
        );
      } else {
        await tx.run("UPDATE cycle_exit_requests SET status = 'declined', processed_at = ? WHERE id = ?", [
          processedAt,
          id
        ]);
        await tx.run("UPDATE member_cycles SET status = 'active' WHERE id = ? AND LOWER(status) = 'exit_pending'", [
          reqRow.member_cycle_id
        ]);

        await tx.run(
          `INSERT INTO client_notifications (member_id, member_phone, notif_type, cycle_name, title, message, is_read)
           VALUES (?, ?, 'cycle_exit_declined', ?, ?, ?, 0)`,
          [
            reqRow.member_id || null,
            String(reqRow.member_phone || ''),
            String(reqRow.cycle_name || ''),
            'Cycle Exit Declined',
            `Your request to exit ${reqRow.cycle_name} was declined by Admin. Your cycle remains active.`
          ]
        );
      }
    });

    if (action === 'approve') {
      void sendPushToMember(reqRow.member_id, String(reqRow.member_phone || ''), {
        title: 'Cycle Exit Approved',
        body: `Your request to exit ${reqRow.cycle_name} was approved by Admin.`,
        url: './dashboard.html',
        tag: 'exit-ok-' + id,
        category: 'cycle'
      });
    } else {
      void sendPushToMember(reqRow.member_id, String(reqRow.member_phone || ''), {
        title: 'Cycle Exit Declined',
        body: `Your request to exit ${reqRow.cycle_name} was declined. Your cycle remains active.`,
        url: './dashboard.html',
        tag: 'exit-no-' + id,
        category: 'cycle'
      });
    }

    res.json({ success: true, status: action === 'approve' ? 'approved' : 'declined' });
  })
);

// ============================================================
// V2.0 STAFF OPERATIONS, LEDGER, RECEIPTS, ADVISORY & COMMS API
// ============================================================

const ACCOUNT_PRODUCT_PREFIX: Record<string, string> = {
  'Secure Savings': 'SAV',
  'Current Account': 'SAV',
  'Fixed Deposit': 'SAV',
  Savings: 'SAV',
  'Smart Loans': 'LON',
  Loans: 'LON',
  'Smart Investment Opportunities': 'INV',
  Investment: 'INV',
  Investments: 'INV',
  'Saving Cycles': 'CYC',
  'Saving Cycle': 'CYC'
};

function getBucketAndDirectionForTx(transactionType: string, serviceCode: string): {
  bucket: 'savings' | 'investments' | 'cycles' | 'loans' | 'fees';
  direction: 'CREDIT' | 'DEBIT';
} {
  const tx = String(transactionType || '').toLowerCase();
  const svc = String(serviceCode || '').toLowerCase();
  if (tx.includes('loan_disbursement')) return { bucket: 'loans', direction: 'DEBIT' };
  if (tx.includes('loan_repayment')) return { bucket: 'loans', direction: 'CREDIT' };
  if (tx.includes('investment_contribution')) return { bucket: 'investments', direction: 'CREDIT' };
  if (tx.includes('investment_return')) return { bucket: 'investments', direction: 'DEBIT' };
  if (tx.includes('cycle_contribution')) return { bucket: 'cycles', direction: 'CREDIT' };
  if (tx.includes('cycle_payout')) return { bucket: 'cycles', direction: 'DEBIT' };
  if (tx.includes('withdrawal') || tx.includes('refund')) {
    if (svc.includes('invest')) return { bucket: 'investments', direction: 'DEBIT' };
    if (svc.includes('cycle')) return { bucket: 'cycles', direction: 'DEBIT' };
    return { bucket: 'savings', direction: 'DEBIT' };
  }
  if (tx.includes('fee')) return { bucket: 'fees', direction: 'CREDIT' };
  if (svc.includes('invest')) return { bucket: 'investments', direction: 'CREDIT' };
  if (svc.includes('cycle')) return { bucket: 'cycles', direction: 'CREDIT' };
  if (svc.includes('loan')) return { bucket: 'loans', direction: 'CREDIT' };
  return { bucket: 'savings', direction: 'CREDIT' };
}

function containsCredentialLeak(body: string): string | null {
  const txt = String(body || '');
  if (/\b(?:password|passcode|otp|secret\s*key)\b/i.test(txt) || /\bpin\s*(?:number|code|is|:)\b/i.test(txt)) {
    return 'Security policy: Passwords, PINs, OTPs, and login credentials must NEVER be included in SMS or WhatsApp messages.';
  }
  return null;
}

function containsSensitiveBulkData(body: string): string | null {
  const credErr = containsCredentialLeak(body);
  if (credErr) return credErr;
  const txt = String(body || '');
  if (/SHM-(?:SAV|LON|INV|CYC|R)-\d{4,}/i.test(txt) || /SIG-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/i.test(txt)) {
    return 'Full account numbers or receipt numbers (SIG-...) cannot be sent in bulk SMS.';
  }
  if (/\b(?:UGX|USH)\s*[\d,]{4,}/i.test(txt)) {
    return 'Specific UGX balances or loan amounts cannot be sent in bulk SMS.';
  }
  if (/\b(?:CM|CF)[A-Z0-9]{10,14}\b/i.test(txt)) {
    return 'National ID numbers (NIN) cannot be exposed in bulk SMS.';
  }
  return null;
}

function csvCell(v: unknown): string {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    s = "'" + s;
  }
  return '"' + s.replace(/"/g, '""') + '"';
}

function resolveSigAccountServiceCode(productType: string): string {
  const pt = String(productType || '').toLowerCase();
  if (pt.includes('invest')) return '0201';
  if (pt.includes('loan')) return '0203';
  if (pt.includes('cycle')) return '0204';
  return '0202';
}

async function generateUniqueAccountNumber(productType: string, runner: { get: typeof db.get; all: typeof db.all }): Promise<string> {
  const svc4 = resolveSigAccountServiceCode(productType);
  const [accRows, appRows] = await Promise.all([
    runner.all<{ account_number: string }>("SELECT account_number FROM accounts WHERE account_number LIKE 'SIG-%'"),
    runner.all<{ generated_account_number: string }>("SELECT generated_account_number FROM account_applications WHERE generated_account_number LIKE 'SIG-%'")
  ]);
  const used = new Set<string>();
  let maxGrp = 1;
  let maxSeq = 0;
  const sigRe = new RegExp(`^SIG-${svc4}-([0-9]{4})-([0-9]{4})$`, 'i');
  for (const r of [...accRows.map((x) => x.account_number), ...appRows.map((x) => x.generated_account_number)]) {
    const code = String(r || '').trim().toUpperCase();
    if (!code) continue;
    used.add(code);
    const m = code.match(sigRe);
    if (m) {
      const grp = Number(m[1]);
      const seq = Number(m[2]);
      if (Number.isFinite(grp) && Number.isFinite(seq)) {
        if (grp > maxGrp || (grp === maxGrp && seq > maxSeq)) {
          maxGrp = grp;
          maxSeq = seq;
        }
      }
    }
  }
  let nextGrp = maxGrp || 1;
  let nextSeq = maxSeq + 1;
  if (nextSeq > 9999) {
    nextGrp += 1;
    nextSeq = 1;
  }
  let candidate = `SIG-${svc4}-${String(nextGrp).padStart(4, '0')}-${String(nextSeq).padStart(4, '0')}`;
  while (used.has(candidate)) {
    nextSeq += 1;
    if (nextSeq > 9999) {
      nextGrp += 1;
      nextSeq = 1;
    }
    candidate = `SIG-${svc4}-${String(nextGrp).padStart(4, '0')}-${String(nextSeq).padStart(4, '0')}`;
  }
  return candidate;
}

function resolveSigServiceCode(serviceCode?: unknown, transactionType?: unknown): string {
  const combined = `${String(serviceCode || '')} ${String(transactionType || '')}`.toLowerCase();
  if (combined.includes('invest')) return '0201';
  if (combined.includes('cycle')) return '0204';
  if (combined.includes('loan')) return '0203';
  if (combined.includes('advis') || combined.includes('consult') || combined.includes('partner') || combined.includes('fee')) {
    return '0205';
  }
  return '0202';
}

async function generatePermanentReceiptNumber(
  runner: { all: typeof db.all },
  serviceCode?: unknown,
  transactionType?: unknown
): Promise<string> {
  const svcCode = resolveSigServiceCode(serviceCode, transactionType);
  const d = new Date();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yy = String(d.getUTCFullYear()).slice(-2);
  const mmyy = `${mm}${yy}`;
  const rows = await runner.all<{ receipt_number: string }>(
    'SELECT receipt_number FROM receipts WHERE receipt_number LIKE ? OR receipt_number LIKE ?',
    [`%-${mmyy}-%`, `SIG-%-${mmyy}-%`]
  );
  let maxSeq = 0;
  for (const r of rows) {
    const m = String(r.receipt_number || '').match(/^(?:SIG-)?\d{4}-\d{4}-(\d+)$/i);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${svcCode}-${mmyy}-${String(maxSeq + 1).padStart(4, '0')}`;
}

interface DispatchMessageOpts {
  category: string;
  recipientPhone: string;
  recipientName: string;
  body: string;
  senderName: string;
  approverName?: string;
  templateVersion?: string;
  relatedReceiptNumber?: string;
  campaignId?: number | null;
  forceChannel?: 'SMS' | 'WHATSAPP';
  isTransactional?: boolean;
  includeWhatsappFallback?: boolean;
  simulateWhatsappFailure?: boolean;
  simulateSmsFailure?: boolean;
}

async function dispatchClientMessage(opts: DispatchMessageOpts) {
  const phone = normalizePhone(opts.recipientPhone);
  const consent = await db.get<Record<string, any>>(
    'SELECT * FROM communications_consent WHERE phone = ? LIMIT 1',
    [phone]
  );

  const optedOut = Number(consent?.opted_out || 0) === 1;
  const smsOptIn = consent ? Number(consent.sms_opt_in ?? 1) === 1 : true;
  const waOptIn = consent ? Number(consent.whatsapp_opt_in ?? 0) === 1 : false;
  const promoOptIn = consent ? Number(consent.promotional_opt_in ?? 1) === 1 : true;
  const isTransactional = Boolean(opts.isTransactional);

  if (containsCredentialLeak(opts.body)) {
    return {
      smsStatus: 'BLOCKED_SECURITY_POLICY',
      whatsappStatus: 'BLOCKED_SECURITY_POLICY',
      deliveries: [
        {
          channel: opts.forceChannel || 'SMS',
          recipient_phone: phone,
          status: 'BLOCKED_SECURITY_POLICY',
          delivery_status: 'BLOCKED_SECURITY_POLICY'
        }
      ] as Array<Record<string, any>>
    };
  }
  if (optedOut && !isTransactional) {
    return {
      smsStatus: 'BLOCKED_OPT_OUT',
      whatsappStatus: 'BLOCKED_OPT_OUT',
      deliveries: [
        {
          channel: opts.forceChannel || 'SMS',
          recipient_phone: phone,
          status: 'BLOCKED_OPT_OUT',
          delivery_status: 'BLOCKED_OPT_OUT'
        }
      ] as Array<Record<string, any>>
    };
  }
  if (!isTransactional && !promoOptIn) {
    return {
      smsStatus: 'BLOCKED_PREFERENCE',
      whatsappStatus: 'BLOCKED_PREFERENCE',
      deliveries: [
        {
          channel: opts.forceChannel || 'SMS',
          recipient_phone: phone,
          status: 'BLOCKED_PREFERENCE',
          delivery_status: 'BLOCKED_PREFERENCE'
        }
      ] as Array<Record<string, any>>
    };
  }

  const deliveries: Array<Record<string, any>> = [];
  const now = nowTimestampISO();

  const trySendChannel = async (channel: 'SMS' | 'WHATSAPP') => {
    let deliveryStatus = 'SENT';
    let failureReason = '';
    let providerId = `${channel === 'SMS' ? 'GW-SMS' : 'GW-WA'}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    if (channel === 'SMS' && opts.simulateSmsFailure) {
      deliveryStatus = 'FAILED';
      failureReason = 'Simulated SMS gateway timeout';
      providerId = '';
    } else if (channel === 'WHATSAPP' && opts.simulateWhatsappFailure) {
      deliveryStatus = 'FAILED';
      failureReason = 'Simulated WhatsApp Business API delivery failure';
      providerId = '';
    } else if (channel === 'SMS' && process.env.SMS_GATEWAY_URL && process.env.SMS_API_KEY) {
      try {
        const resp = await fetch(process.env.SMS_GATEWAY_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${process.env.SMS_API_KEY}`
          },
          body: JSON.stringify({ to: phone, message: opts.body, category: opts.category })
        });
        if (!resp.ok) {
          deliveryStatus = 'FAILED';
          failureReason = `SMS gateway HTTP ${resp.status}`;
          providerId = '';
        }
      } catch (e: any) {
        deliveryStatus = 'FAILED';
        failureReason = String(e?.message || 'SMS gateway unreachable');
        providerId = '';
      }
    } else if (channel === 'SMS' && process.env.EGOSMS_USERNAME && process.env.EGOSMS_PASSWORD) {
      const egoRes = await sendEgoSmsText(phone, opts.body);
      if (!egoRes.sent) {
        deliveryStatus = 'FAILED';
        failureReason = egoRes.error || 'SMS delivery failed';
        providerId = '';
      }
    } else if (channel === 'WHATSAPP') {
      const waCfg = getMetaWhatsappConfig();
      if (waCfg.configured) {
        try {
          const intlPhone = toUgandaIntlPhone(phone);
          const metaCategory = getMetaWhatsappCategory(opts.category);
          const templateName = metaCategory === 'authentication' ? waCfg.authTemplate : waCfg.utilityTemplate;
          const payload: Record<string, any> = templateName
            ? {
                messaging_product: 'whatsapp',
                recipient_type: 'individual',
                to: intlPhone,
                type: 'template',
                template: {
                  name: templateName,
                  language: { code: waCfg.templateLang || 'en' },
                  components: [
                    {
                      type: 'body',
                      parameters: [{ type: 'text', text: String(opts.body || '').slice(0, 1000) }]
                    }
                  ]
                }
              }
            : {
                messaging_product: 'whatsapp',
                recipient_type: 'individual',
                to: intlPhone,
                type: 'text',
                text: { preview_url: false, body: String(opts.body || '').slice(0, 1024) }
              };
          const resp = await fetch(waCfg.apiUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${waCfg.accessToken}`
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(12000)
          });
          const respData: any = await resp.json().catch(() => null);
          if (!resp.ok) {
            deliveryStatus = 'FAILED';
            failureReason = String(respData?.error?.message || `WhatsApp Business API HTTP ${resp.status}`).slice(0, 220);
            console.warn(`[WhatsApp] HTTP ${resp.status} to ${intlPhone}: ${failureReason}`);
            providerId = '';
          } else if (respData?.messages?.[0]?.id) {
            providerId = String(respData.messages[0].id);
          }
        } catch (e: any) {
          deliveryStatus = 'FAILED';
          failureReason = String(e?.message || 'WhatsApp Business API unreachable').slice(0, 220);
          console.warn(`[WhatsApp] Request error: ${failureReason}`);
          providerId = '';
        }
      }
    }

    const info = await db.run(
      `INSERT INTO message_deliveries
       (campaign_id, category, channel, recipient_phone, recipient_name, template_version, message_body, sender_name, approver_name, provider_message_id, delivery_status, failure_reason, related_receipt_number, sent_at, delivered_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        opts.campaignId || null,
        opts.category,
        channel,
        phone,
        opts.recipientName,
        opts.templateVersion || 'v1',
        opts.body.slice(0, 1000),
        opts.senderName,
        opts.approverName || '',
        providerId,
        deliveryStatus,
        failureReason,
        opts.relatedReceiptNumber || '',
        now,
        deliveryStatus === 'SENT' ? now : '',
        now
      ]
    );
    const rec = {
      id: info.lastInsertRowid,
      channel,
      recipient_phone: phone,
      delivery_status: deliveryStatus,
      provider_message_id: providerId,
      failure_reason: failureReason
    };
    deliveries.push(rec);
    return rec;
  };

  let smsStatus = 'SKIPPED';
  let whatsappStatus = 'SKIPPED';

  if (opts.forceChannel === 'WHATSAPP') {
    if (waOptIn || isTransactional) {
      const r = await trySendChannel('WHATSAPP');
      whatsappStatus = r.delivery_status;
    } else {
      whatsappStatus = 'BLOCKED_OPT_OUT';
      deliveries.push({
        channel: 'WHATSAPP',
        recipient_phone: phone,
        status: 'BLOCKED_OPT_OUT',
        delivery_status: 'BLOCKED_OPT_OUT'
      });
    }
  } else if (opts.forceChannel === 'SMS') {
    if (smsOptIn || isTransactional) {
      const r = await trySendChannel('SMS');
      smsStatus = r.delivery_status;
    } else {
      smsStatus = 'BLOCKED_OPT_OUT';
      deliveries.push({
        channel: 'SMS',
        recipient_phone: phone,
        status: 'BLOCKED_OPT_OUT',
        delivery_status: 'BLOCKED_OPT_OUT'
      });
    }
  } else {
    if (smsOptIn || isTransactional) {
      const r = await trySendChannel('SMS');
      smsStatus = r.delivery_status;
    }
    if (opts.includeWhatsappFallback || waOptIn) {
      const rWa = await trySendChannel('WHATSAPP');
      whatsappStatus = rWa.delivery_status;
    }
  }

  return { smsStatus, whatsappStatus, deliveries };
}

// 1. Staff Operational Console Snapshot
app.get(
  '/api/staff/dashboard',
  requireStaffRole(),
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    const staffRow = await db.get<Record<string, any>>(
      "SELECT id, email, name, role, approval_limit, is_active, phone, staff_code, COALESCE(service_team, '') AS service_team FROM admin_users WHERE id = ?",
      [session.user_id]
    );
    const role = String(staffRow?.role || session.role || 'operations').toLowerCase();
    const dept = normalizeDepartmentKey(role);
    const isMdAdmin = dept === 'md_board';
    const isTechMarket = dept === 'tech_market';
    const isFinance = dept === 'finance';
    const isManager = dept === 'manager';
    const isOperations = dept === 'operations';

    const emptyRecon = () => ({
      CASH: { pending_count: 0, pending_amount: 0, posted_count: 0, posted_amount: 0 },
      MOMO: { pending_count: 0, pending_amount: 0, posted_count: 0, posted_amount: 0 },
      BANK: { pending_count: 0, pending_amount: 0, posted_count: 0, posted_amount: 0 },
      Cash: { count: 0, total_ugx: 0 },
      'Mobile Money': { count: 0, total_ugx: 0 },
      Bank: { count: 0, total_ugx: 0 }
    });

    const [
      servicesCatalogue,
      routingRules,
      rawMembers,
      rawAccounts,
      accountApplications,
      rawTransactionRequests,
      financeExecutions,
      ledgerEntries,
      rawReceipts,
      reversals,
      advisoryEnquiries,
      commConsent,
      templates,
      campaigns,
      deliveries,
      auditEvents,
      rawBoardRoomMessages,
      staffDirectory,
      cmsCountsRow,
      clientChatUnreadRow,
      scheduledAppointments,
      internalExpenses,
      rawStaffTasks,
      opsLimits
    ] = await Promise.all([
      db.all('SELECT * FROM services_catalogue ORDER BY sort_order ASC'),
      db.all('SELECT * FROM transaction_routing_rules ORDER BY transaction_type ASC'),
      isMdAdmin || isOperations || isManager
        ? db.all('SELECT id, name, phone, group_name, balance, total_invested, status, age_verified, national_id, email, created_at FROM members ORDER BY id DESC')
        : Promise.resolve([]),
      !isTechMarket
        ? db.all('SELECT * FROM accounts ORDER BY id DESC')
        : Promise.resolve([]),
      isMdAdmin || isOperations || isManager
        ? db.all(
            'SELECT id, application_code, member_id, full_legal_name, primary_phone, email, national_id, address_location, occupation, alternative_contact, product_type, service_team, status, generated_account_number, kyc_id_captured, kyc_details_checked, terms_accepted, comm_pref_recorded, preferred_channel, sms_opt_in, whatsapp_opt_in, review_feedback, review_reason, reviewed_by_name, signup_source, auth_provider, created_at, updated_at FROM account_applications ORDER BY id DESC LIMIT 120'
          )
        : Promise.resolve([]),
      !isTechMarket
        ? db.all('SELECT * FROM transaction_requests ORDER BY id DESC LIMIT 120')
        : Promise.resolve([]),
      isMdAdmin || isFinance
        ? db.all('SELECT * FROM finance_executions ORDER BY id DESC LIMIT 120')
        : Promise.resolve([]),
      isMdAdmin || isFinance
        ? db.all('SELECT * FROM ledger_entries ORDER BY id DESC LIMIT 150')
        : Promise.resolve([]),
      isMdAdmin || isFinance || isOperations || isManager
        ? db.all('SELECT * FROM receipts ORDER BY id DESC LIMIT 150')
        : Promise.resolve([]),
      isMdAdmin
        ? db.all('SELECT * FROM reversals ORDER BY id DESC LIMIT 80')
        : Promise.resolve([]),
      isMdAdmin || isOperations || isManager
        ? db.all('SELECT * FROM advisory_enquiries ORDER BY id DESC LIMIT 120')
        : Promise.resolve([]),
      isMdAdmin || isOperations || isManager
        ? db.all('SELECT * FROM communications_consent ORDER BY id DESC LIMIT 150')
        : Promise.resolve([]),
      isMdAdmin || isOperations || isManager
        ? db.all('SELECT * FROM message_templates ORDER BY id ASC')
        : Promise.resolve([]),
      isMdAdmin || isOperations || isManager
        ? db.all('SELECT * FROM message_campaigns ORDER BY id DESC LIMIT 60')
        : Promise.resolve([]),
      isMdAdmin || isOperations || isManager
        ? db.all('SELECT id, campaign_id, recipient_phone, recipient_name, channel, category, message_body, message_body AS body, delivery_status, provider_message_id, sent_at, created_at FROM message_deliveries ORDER BY id DESC LIMIT 120')
        : Promise.resolve([]),
      isMdAdmin || isManager
        ? db.all('SELECT id, event_code, actor_id, actor_name, actor_role, action, entity_type, entity_id, reason, created_at FROM audit_events ORDER BY id DESC LIMIT 120')
        : Promise.resolve([]),
      db.all('SELECT * FROM board_room_messages ORDER BY id DESC LIMIT 100'),
      isMdAdmin
        ? db.all(
            "SELECT id, email, name, COALESCE(role, 'admin') AS role, COALESCE(approval_limit, 0) AS approval_limit, COALESCE(is_active, 1) AS is_active, COALESCE(phone, '') AS phone, COALESCE(staff_code, '') AS staff_code, COALESCE(service_team, '') AS service_team, created_at FROM admin_users ORDER BY id ASC"
          )
        : !isTechMarket
          ? db.all(
              "SELECT id, name, COALESCE(role, 'operations') AS role, COALESCE(staff_code, '') AS staff_code, COALESCE(service_team, '') AS service_team, COALESCE(is_active, 1) AS is_active FROM admin_users WHERE COALESCE(is_active, 1) = 1 ORDER BY id ASC"
            )
          : Promise.resolve([]),
      isTechMarket || isMdAdmin
        ? db.get<Record<string, any>>(`
            SELECT
              (SELECT COUNT(*) FROM investment_plans) AS plans_count,
              (SELECT COUNT(*) FROM public_cycles) AS cycles_count,
              (SELECT COUNT(*) FROM updates) AS updates_count,
              (SELECT COUNT(*) FROM hero_slides WHERE is_active = 1) AS slides_count,
              (SELECT COUNT(*) FROM testimonials WHERE is_active = 1) AS testimonials_count
          `)
        : Promise.resolve(null),
      isMdAdmin || isOperations
        ? db.get<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM client_support_messages WHERE sender_type = 'member' AND is_read_by_admin = 0")
        : Promise.resolve({ cnt: 0 }),
      isMdAdmin || isOperations || isManager
        ? db.all('SELECT * FROM scheduled_appointments ORDER BY scheduled_for ASC, id DESC LIMIT 120')
        : Promise.resolve([]),
      isMdAdmin || isFinance || isManager
        ? db.all('SELECT * FROM internal_expenses ORDER BY id DESC LIMIT 150')
        : Promise.resolve([]),
      db.all('SELECT * FROM staff_tasks ORDER BY id DESC LIMIT 150'),
      getGovernanceLimits()
    ]);

    const boardRoomMessages = filterBoardRoomMessagesForStaff(
      rawBoardRoomMessages,
      dept,
      Number(session.user_id),
      isMdAdmin
    );

    const staffTasks = isMdAdmin || isManager
      ? rawStaffTasks
      : rawStaffTasks.filter(
          (tk: any) =>
            Number(tk.assigned_to_id || 0) === Number(session.user_id) ||
            normalizeDepartmentKey(String(tk.assigned_department || '')) === dept
        );

    const members = isMdAdmin
      ? rawMembers.map(sanitizeMember)
      : isManager
        ? rawMembers.map((m: any) => ({
            id: m.id,
            name: m.name,
            phone: m.phone,
            email: m.email || '',
            national_id: m.national_id || '',
            balance: Number(m.balance || 0),
            total_invested: Number(m.total_invested || 0),
            group_name: m.group_name || '',
            status: m.status,
            created_at: m.created_at
          }))
        : rawMembers.map((m: any) => ({
            id: m.id,
            name: m.name,
            phone: m.phone,
            status: m.status
          }));

    const financeAllowedStatuses = new Set([
      'APPROVED_AWAITING_FINANCE',
      'APPROVED_PENDING_EXECUTION',
      'IN_PROGRESS',
      'EXECUTION_IN_PROGRESS',
      'EXECUTED_POSTED',
      'FAILED',
      'EXECUTION_FAILED',
      'RETURNED_FOR_CORRECTION',
      'REVERSED'
    ]);
    const opsAllowedStatuses = new Set(['DRAFT', 'PENDING', 'SUBMITTED', 'APPROVED_AWAITING_FINANCE', 'RETURNED_FOR_CORRECTION']);

    const scopedRawTx = rawTransactionRequests.filter((tr: any) => {
      const st = String(tr.status || '').toUpperCase();
      if (isMdAdmin) return true;
      if (isFinance) return financeAllowedStatuses.has(st);
      if (isOperations) {
        return Number(tr.created_by_id) === Number(session.user_id) || opsAllowedStatuses.has(st);
      }
      if (isManager) {
        return st !== 'REVERSED';
      }
      return false;
    });

    const opsOwnReqIds = new Set(
      scopedRawTx
        .filter((tr: any) => Number(tr.created_by_id) === Number(session.user_id))
        .map((tr: any) => Number(tr.id))
    );
    const receipts = isMdAdmin || isFinance || isManager
      ? rawReceipts
      : isOperations
        ? rawReceipts.filter((rc: any) => rc.request_id && opsOwnReqIds.has(Number(rc.request_id)))
        : [];

    const receiptByRequestId = new Map<number, string>();
    for (const rc of receipts) {
      if (rc.request_id) receiptByRequestId.set(Number(rc.request_id), String(rc.receipt_number || ''));
    }

    const transactionRequests: any[] = scopedRawTx.map((tr: any) => ({
      ...tr,
      maker_id: tr.created_by_id,
      maker_name: tr.created_by_name,
      approver_id: tr.manager_id,
      approver_name: tr.manager_name,
      return_reason: tr.decision_reason,
      supporting_docs: tr.supporting_docs_json,
      receipt_number: receiptByRequestId.get(Number(tr.id)) || ''
    }));

    const finMemberIds = new Set(transactionRequests.map((tr: any) => Number(tr.member_id || 0)).filter(Boolean));
    const accounts = isMdAdmin || isManager
      ? rawAccounts
      : isFinance
        ? rawAccounts
            .filter((a: any) => finMemberIds.has(Number(a.member_id || 0)))
            .map((a: any) => ({
              id: a.id,
              account_number: a.account_number,
              member_id: a.member_id,
              member_name: a.member_name,
              product_type: a.product_type,
              status: a.status,
              balance: a.balance
            }))
        : isOperations
          ? rawAccounts.map((a: any) => ({
              id: a.id,
              account_number: a.account_number,
              member_id: a.member_id,
              member_name: a.member_name,
              product_type: a.product_type,
              status: a.status
            }))
          : [];

    if (isTechMarket) {
      res.json({
        staffUser: {
          id: Number(staffRow?.id || session.user_id),
          email: String(staffRow?.email || session.identifier),
          name: String(staffRow?.name || session.staff_name || session.identifier),
          role,
          approval_limit: 0,
          staff_code: String(staffRow?.staff_code || ''),
          service_team: String(staffRow?.service_team || '')
        },
        kpis: {
          activeMembers: 0,
          totalSavingsLedger: 0,
          totalLoanPortfolio: 0,
          totalInvestmentsLedger: 0,
          totalCyclesLedger: 0,
          pendingApprovals: 0,
          pendingTxApprovals: 0,
          pendingAcctApprovals: 0,
          awaitingFinance: 0,
          executedToday: 0,
          exceptionsCount: 0,
          auditEventsCount: 0,
          receiptsCount: 0,
          smsDeliveryRate: 100,
          tx_submitted: 0,
          tx_approved_pending: 0,
          tx_posted: 0,
          accounts_pending: 0,
          enquiries_new: 0,
          plansCount: Number(cmsCountsRow?.plans_count || 0),
          cyclesCount: Number(cmsCountsRow?.cycles_count || 0),
          updatesCount: Number(cmsCountsRow?.updates_count || 0),
          slidesCount: Number(cmsCountsRow?.slides_count || 0),
          testimonialsCount: Number(cmsCountsRow?.testimonials_count || 0)
        },
        channelReconciliation: emptyRecon(),
        servicesCatalogue,
        routingRules,
        members: [],
        accounts: [],
        accountApplications: [],
        transactionRequests: [],
        financeExecutions: [],
        ledgerEntries: [],
        receipts: [],
        reversals: [],
        advisoryEnquiries: [],
        commConsent: [],
        templates: [],
        campaigns: [],
        deliveries: [],
        auditEvents: [],
        boardRoomMessages,
        staffUsers: [],
        scheduledAppointments: [],
        internalExpenses: [],
        staffTasks,
        opsLimits,
        clientChatUnreadCount: 0,
        onlineStaffUsers: getOnlineStaffList(),
        backupStatus: {
          databaseMode: db.mode,
          lastVerifiedAt: nowTimestampISO(),
          smsGatewayConfigured: Boolean(process.env.SMS_GATEWAY_URL || (process.env.EGOSMS_USERNAME && process.env.EGOSMS_PASSWORD)),
          whatsappConfigured: getMetaWhatsappConfig().configured
        }
      });
      return;
    }

    // Reproducible KPI aggregates strictly scoped to the signed-in department
    const activeMembers = isMdAdmin || isOperations || isManager
      ? members.filter((m) => String(m.status || 'active').toLowerCase() === 'active').length
      : 0;
    let totalSavingsLedger = 0;
    let totalLoanPortfolio = 0;
    let totalInvestmentsLedger = 0;
    let totalCyclesLedger = 0;
    if (isMdAdmin) {
      for (const acc of rawAccounts) {
        const bal = Math.round(Number(acc.balance || 0));
        const p = String(acc.product_type || '').toLowerCase();
        if (p.includes('loan')) totalLoanPortfolio += bal;
        else if (p.includes('invest')) totalInvestmentsLedger += bal;
        else if (p.includes('cycle')) totalCyclesLedger += bal;
        else totalSavingsLedger += bal;
      }
    }

    const pendingTxApprovals = isFinance
      ? 0
      : transactionRequests.filter((t) => ['PENDING', 'SUBMITTED'].includes(String(t.status))).length;
    const pendingAcctApprovals = isFinance
      ? 0
      : accountApplications.filter((a) =>
          ['PENDING_MANAGER', 'PENDING_MANAGER_APPROVAL'].includes(String(a.status))
        ).length;
    const awaitingFinance = isMdAdmin || isFinance || isManager
      ? transactionRequests.filter((t) =>
          ['APPROVED_AWAITING_FINANCE', 'APPROVED_PENDING_EXECUTION', 'IN_PROGRESS', 'EXECUTION_IN_PROGRESS'].includes(String(t.status))
        ).length
      : 0;
    const txPosted = isMdAdmin || isFinance || isManager
      ? transactionRequests.filter((t) => String(t.status) === 'EXECUTED_POSTED').length
      : 0;
    const exceptionsCount = transactionRequests.filter((t) =>
      ['FAILED', 'EXECUTION_FAILED', 'RETURNED_FOR_CORRECTION'].includes(String(t.status))
    ).length;
    const enquiriesNew = isFinance
      ? 0
      : advisoryEnquiries.filter((e) => String(e.status || 'NEW').toUpperCase() === 'NEW').length;
    const todayPrefix = todayISO();
    const executedToday = isMdAdmin || isFinance
      ? financeExecutions.filter(
          (f) => String(f.status) === 'EXECUTED_POSTED' && String(f.execution_timestamp || '').startsWith(todayPrefix)
        ).length
      : 0;

    const smsDeliveries = deliveries.filter((d) => String(d.channel) === 'SMS');
    const smsSent = smsDeliveries.filter((d) => String(d.delivery_status) === 'SENT').length;
    const smsDeliveryRate = smsDeliveries.length > 0 ? Math.round((smsSent / smsDeliveries.length) * 1000) / 10 : 100;

    const normChannelCode = (val: unknown): 'CASH' | 'MOMO' | 'BANK' => {
      const s = String(val || '').trim().toLowerCase();
      if (s === 'cash') return 'CASH';
      if (s === 'bank' || s.includes('bank')) return 'BANK';
      return 'MOMO';
    };
    const channelReconciliation: Record<string, any> = emptyRecon();
    if (isMdAdmin || isFinance) {
      for (const tr of transactionRequests) {
        if (['APPROVED_AWAITING_FINANCE', 'APPROVED_PENDING_EXECUTION', 'IN_PROGRESS', 'EXECUTION_IN_PROGRESS'].includes(String(tr.status))) {
          const key = normChannelCode(tr.proposed_channel);
          channelReconciliation[key].pending_count += 1;
          channelReconciliation[key].pending_amount += Math.round(Number(tr.amount || 0));
        }
      }
      for (const fx of financeExecutions) {
        if (String(fx.status) !== 'EXECUTED_POSTED') continue;
        const code = normChannelCode(fx.actual_channel);
        const disp = code === 'CASH' ? 'Cash' : code === 'BANK' ? 'Bank' : 'Mobile Money';
        const amt = Math.round(Number(fx.actual_amount || 0));
        channelReconciliation[code].posted_count += 1;
        channelReconciliation[code].posted_amount += amt;
        channelReconciliation[disp].count += 1;
        channelReconciliation[disp].total_ugx += amt;
      }
    }

    res.json({
      staffUser: {
        id: Number(staffRow?.id || session.user_id),
        email: String(staffRow?.email || session.identifier),
        name: String(staffRow?.name || session.staff_name || session.identifier),
        role,
        approval_limit: Number(staffRow?.approval_limit || 0),
        staff_code: String(staffRow?.staff_code || ''),
        service_team: String(staffRow?.service_team || '')
      },
      kpis: {
        activeMembers,
        totalSavingsLedger,
        totalLoanPortfolio,
        totalInvestmentsLedger,
        totalCyclesLedger,
        pendingApprovals: pendingTxApprovals + pendingAcctApprovals,
        pendingTxApprovals,
        pendingAcctApprovals,
        awaitingFinance,
        executedToday,
        exceptionsCount,
        auditEventsCount: auditEvents.length,
        receiptsCount: receipts.length,
        smsDeliveryRate,
        tx_submitted: pendingTxApprovals,
        tx_approved_pending: awaitingFinance,
        tx_posted: txPosted,
        accounts_pending: pendingAcctApprovals,
        enquiries_new: enquiriesNew,
        plansCount: Number(cmsCountsRow?.plans_count || 0),
        cyclesCount: Number(cmsCountsRow?.cycles_count || 0),
        updatesCount: Number(cmsCountsRow?.updates_count || 0),
        slidesCount: Number(cmsCountsRow?.slides_count || 0),
        testimonialsCount: Number(cmsCountsRow?.testimonials_count || 0)
      },
      channelReconciliation,
      servicesCatalogue,
      routingRules,
      members,
      accounts,
      accountApplications,
      transactionRequests,
      financeExecutions,
      ledgerEntries,
      receipts,
      reversals,
      advisoryEnquiries,
      commConsent,
      templates,
      campaigns,
      deliveries,
      auditEvents,
      boardRoomMessages,
      staffUsers: staffDirectory,
      scheduledAppointments,
      internalExpenses,
      staffTasks,
      opsLimits,
      clientChatUnreadCount: Number(clientChatUnreadRow?.cnt || 0),
      onlineStaffUsers: getOnlineStaffList(),
      backupStatus: {
        databaseMode: db.mode,
        lastVerifiedAt: nowTimestampISO(),
        smsGatewayConfigured: Boolean(process.env.SMS_GATEWAY_URL || (process.env.EGOSMS_USERNAME && process.env.EGOSMS_PASSWORD)),
        whatsappConfigured: getMetaWhatsappConfig().configured
      }
    });
  })
);

// 2. Staff Users, Roles & Limits Management (Admin Only)
app.post(
  '/api/staff/users',
  requireStaffRole('admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const email = String(b.email || '').trim().toLowerCase();
    const name = String(b.name || '').trim().slice(0, 120);
    const rawRole = String(b.role || 'operations').trim().toLowerCase();
    const role = STAFF_ROLES.has(rawRole) ? rawRole : 'operations';
    const approvalLimit = Math.max(0, Math.round(Number(b.approval_limit || 0) || 0));
    const phone = String(b.phone || '').trim().slice(0, 32);
    const serviceTeam = role === 'operations' ? String(b.service_team || 'savings').trim().toLowerCase() : '';
    const validTeam = (OPERATIONS_TEAM_KEYS as readonly string[]).includes(serviceTeam) ? serviceTeam : (role === 'operations' ? 'savings' : '');
    const password = String(b.password || '').trim();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name) {
      res.status(400).json({ error: 'Valid staff name and email address are required.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'An initial password of at least 8 characters is required to register the staff user in Auth.' });
      return;
    }
    const existing = await db.get<{ id: number }>('SELECT id FROM admin_users WHERE lower(email) = lower(?)', [email]);
    if (existing) {
      res.status(409).json({ error: 'A staff account with that email already exists.' });
      return;
    }
    const staffCode = `STF-${role.slice(0, 3).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const hasSupabase = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
    let sbProv: { ok: boolean; emailConfirmed?: boolean; error?: string } = { ok: false, emailConfirmed: false };
    if (hasSupabase) {
      sbProv = await provisionSupabaseAuthStaffUser({
        email,
        password,
        name,
        role,
        staff_code: staffCode
      });
      if (!sbProv.ok && /already registered|different password/i.test(String(sbProv.error || ''))) {
        res.status(400).json({ error: sbProv.error });
        return;
      }
    }
    const passHash = hashPassword(password);
    const info = await db.run(
      `INSERT INTO admin_users (email, name, password_hash, role, approval_limit, is_active, phone, staff_code, service_team)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      [email, name, passHash, role, approvalLimit, phone, staffCode, validTeam]
    );
    await logAuditEvent(
      { id: req.authSession!.user_id, name: req.authSession!.staff_name, role: 'admin' },
      'STAFF_USER_CREATED',
      'admin_users',
      info.lastInsertRowid,
      '',
      { email, role, approval_limit: approvalLimit, staff_code: staffCode, service_team: validTeam, supabase_auth: Boolean(hasSupabase && sbProv.ok) }
    );
    res.status(201).json({
      id: info.lastInsertRowid,
      email,
      name,
      role,
      approval_limit: approvalLimit,
      staff_code: staffCode,
      service_team: validTeam,
      supabaseAuthCreated: Boolean(hasSupabase && sbProv.ok),
      emailConfirmationRequired: false
    });
  })
);

app.put(
  '/api/staff/users/:id',
  requireStaffRole('admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid staff user ID.' });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM admin_users WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Staff user not found.' });
      return;
    }
    const b = req.body || {};
    const prevEmail = String(existing.email || '').trim().toLowerCase();
    const nextEmail = String(b.email ?? existing.email ?? '').trim().toLowerCase();
    if (!nextEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      res.status(400).json({ error: 'Valid staff email address is required.' });
      return;
    }
    if (nextEmail !== prevEmail) {
      const conflict = await db.get<{ id: number }>(
        'SELECT id FROM admin_users WHERE lower(email) = lower(?) AND id <> ?',
        [nextEmail, id]
      );
      if (conflict) {
        res.status(409).json({ error: 'Another staff account already uses that email address.' });
        return;
      }
    }
    const nextRoleRaw = String(b.role ?? existing.role ?? 'admin').trim().toLowerCase();
    const nextRole = STAFF_ROLES.has(nextRoleRaw) ? nextRoleRaw : String(existing.role || 'admin');
    const nextName = String(b.name ?? existing.name).trim().slice(0, 120) || String(existing.name || 'SHIMOGY Staff');
    const nextLimit = Math.max(0, Math.round(Number(b.approval_limit ?? existing.approval_limit ?? 0) || 0));
    const nextActive = b.is_active === false || b.is_active === 0 || b.is_active === '0' ? 0 : 1;
    const nextPhone = String(b.phone ?? existing.phone ?? '').trim().slice(0, 32);
    const rawTeam = String(b.service_team ?? existing.service_team ?? '').trim().toLowerCase();
    const nextTeam = nextRole === 'operations'
      ? ((OPERATIONS_TEAM_KEYS as readonly string[]).includes(rawTeam) ? rawTeam : 'savings')
      : '';

    if (id === Number(req.authSession!.user_id) && (nextActive === 0 || !isMdOrAdmin(nextRole))) {
      res.status(400).json({ error: 'You cannot suspend or downgrade your own active MD/Admin account.' });
      return;
    }
    if (isMdOrAdmin(String(existing.role || 'admin')) && (nextActive === 0 || !isMdOrAdmin(nextRole))) {
      const otherActiveAdmins = await db.get<{ cnt: number }>(
        "SELECT COUNT(*) AS cnt FROM admin_users WHERE id <> ? AND COALESCE(is_active, 1) = 1 AND lower(COALESCE(role, 'admin')) IN ('admin', 'md_board')",
        [id]
      );
      if (Number(otherActiveAdmins?.cnt || 0) === 0) {
        res.status(400).json({ error: 'At least one active MD / Admin account must remain.' });
        return;
      }
    }

    const newPass = typeof b.password === 'string' ? b.password.trim() : '';
    if (newPass && newPass.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }

    let supabaseSyncNote = '';
    if (id === Number(req.authSession!.user_id) && req.authSession!.token.startsWith('sb_adm_') && (newPass || nextEmail !== prevEmail)) {
      const sbSelf = await updateSupabaseAuthUser(req.authSession!.token.slice(7), {
        email: nextEmail !== prevEmail ? nextEmail : undefined,
        password: newPass || undefined
      });
      if (!sbSelf.ok) {
        res.status(400).json({ error: sbSelf.error || 'Could not update Auth credentials.' });
        return;
      }
    } else if (newPass || nextEmail !== prevEmail || nextRole !== String(existing.role || 'admin').toLowerCase()) {
      const sbSync = await syncSupabaseAuthStaffUserByAdminApi(prevEmail, {
        nextEmail,
        password: newPass || undefined,
        name: nextName,
        role: nextRole,
        staff_code: String(existing.staff_code || '')
      });
      if (!sbSync.synced && newPass) {
        await triggerSupabaseRecoveryEmail(nextEmail);
        supabaseSyncNote = ` Auth recovery link sent to ${nextEmail} to complete credential sync.`;
      }
    }

    await db.transaction(async (tx) => {
      await tx.run(
        'UPDATE admin_users SET email = ?, name = ?, role = ?, approval_limit = ?, is_active = ?, phone = ?, service_team = ? WHERE id = ?',
        [nextEmail, nextName, nextRole, nextLimit, nextActive, nextPhone, nextTeam, id]
      );
      if (newPass) {
        await tx.run('UPDATE admin_users SET password_hash = ? WHERE id = ?', [hashPassword(newPass), id]);
      }
      if (newPass || nextActive === 0 || nextRole !== String(existing.role || 'admin').toLowerCase()) {
        await tx.run("DELETE FROM auth_sessions WHERE role <> 'member' AND user_id = ? AND token <> ?", [
          id,
          req.authSession!.token
        ]);
      }
    });
    if (nextActive === 0) {
      evictDeletedStaffConnections(id, nextEmail);
    }
    await logAuditEvent(
      { id: req.authSession!.user_id, name: req.authSession!.staff_name, role: 'admin' },
      'STAFF_USER_UPDATED',
      'admin_users',
      id,
      String(b.reason || ''),
      { email: nextEmail, role: nextRole, approval_limit: nextLimit, is_active: nextActive }
    );
    res.json({ success: true, supabaseSyncNote });
  })
);

app.delete(
  '/api/staff/users/:id',
  requireStaffRole('admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid staff user ID.' });
      return;
    }
    if (id === Number(req.authSession!.user_id)) {
      res.status(400).json({ error: 'You cannot delete the currently signed-in account.' });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM admin_users WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Staff user not found.' });
      return;
    }
    if (isMdOrAdmin(String(existing.role || 'admin'))) {
      const otherActiveAdmins = await db.get<{ cnt: number }>(
        "SELECT COUNT(*) AS cnt FROM admin_users WHERE id <> ? AND COALESCE(is_active, 1) = 1 AND lower(COALESCE(role, 'admin')) IN ('admin', 'md_board')",
        [id]
      );
      if (Number(otherActiveAdmins?.cnt || 0) === 0) {
        res.status(400).json({ error: 'At least one active MD / Admin account must remain.' });
        return;
      }
    }
    await db.transaction(async (tx) => {
      await tx.run("DELETE FROM password_reset_tokens WHERE account_type = 'admin' AND (user_id = ? OR lower(identifier) = lower(?))", [
        id,
        String(existing.email || '')
      ]);
      await tx.run("DELETE FROM auth_sessions WHERE role <> 'member' AND user_id = ?", [id]);
      await tx.run('DELETE FROM admin_users WHERE id = ?', [id]);
    });
    evictDeletedStaffConnections(id, String(existing.email || ''));
    await deleteSupabaseAuthUserByEmail(String(existing.email || ''));
    await logAuditEvent(
      { id: req.authSession!.user_id, name: req.authSession!.staff_name, role: 'admin' },
      'STAFF_USER_DELETED',
      'admin_users',
      id,
      '',
      { email: existing.email, role: existing.role }
    );
    res.json({ success: true });
  })
);

// 3. Service Catalogue & Transaction Routing Rules (Admin Only)
app.put(
  '/api/staff/services/:code',
  requireStaffRole('admin'),
  asyncHandler(async (req, res) => {
    const code = String(req.params.code || '').trim().toLowerCase();
    const existing = await db.get<Record<string, any>>('SELECT * FROM services_catalogue WHERE code = ?', [code]);
    if (!existing) {
      res.status(404).json({ error: 'Service catalogue entry not found.' });
      return;
    }
    const b = req.body || {};
    await db.run(
      `UPDATE services_catalogue SET name = ?, description = ?, reporting_category = ?, is_active = ?, updated_at = ? WHERE code = ?`,
      [
        String(b.name ?? existing.name).trim(),
        String(b.description ?? existing.description).trim(),
        String(b.reporting_category ?? existing.reporting_category).trim(),
        b.is_active === false || b.is_active === 0 ? 0 : 1,
        nowTimestampISO(),
        code
      ]
    );
    await logAuditEvent(
      { id: req.authSession!.user_id, name: req.authSession!.staff_name, role: 'admin' },
      'SERVICE_CATALOGUE_UPDATED',
      'services_catalogue',
      code
    );
    res.json({ success: true });
  })
);

app.put(
  '/api/staff/routing/:transactionType',
  requireStaffRole('admin'),
  asyncHandler(async (req, res) => {
    const txType = String(req.params.transactionType || '').trim().toLowerCase();
    const existing = await db.get<Record<string, any>>(
      'SELECT * FROM transaction_routing_rules WHERE transaction_type = ?',
      [txType]
    );
    if (!existing) {
      res.status(404).json({ error: 'Routing rule not found.' });
      return;
    }
    const b = req.body || {};
    const reqMgr = b.requires_manager_approval === false || b.requires_manager_approval === 0 ? 0 : 1;
    const reqFin = b.requires_finance_execution === false || b.requires_finance_execution === 0 ? 0 : 1;
    const allowIntakeRef = b.allow_teller_intake_ref === true || b.allow_teller_intake_ref === 1 ? 1 : 0;
    await db.run(
      `UPDATE transaction_routing_rules
       SET requires_manager_approval = ?, requires_finance_execution = ?, allow_teller_intake_ref = ?, updated_at = ?
       WHERE transaction_type = ?`,
      [reqMgr, reqFin, allowIntakeRef, nowTimestampISO(), txType]
    );
    await logAuditEvent(
      { id: req.authSession!.user_id, name: req.authSession!.staff_name, role: 'admin' },
      'ROUTING_RULE_UPDATED',
      'transaction_routing_rules',
      txType,
      '',
      { requires_manager_approval: reqMgr, requires_finance_execution: reqFin, allow_teller_intake_ref: allowIntakeRef }
    );
    res.json({ success: true });
  })
);

// 4. Dedicated Open New Member Account Workflow (Duplicate Check, KYC, Manager Review, Activation)
app.get(
  '/api/staff/accounts/duplicate-check',
  requireStaffRole('operations', 'manager', 'admin'),
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q || q.length < 2) {
      res.json({ matches: [] });
      return;
    }
    const norm = normalizePhone(q);
    const likeQ = `%${q.toLowerCase()}%`;
    const rows = await db.all<Record<string, any>>(
      `SELECT id, name, phone, email, national_id, status
       FROM members
       WHERE LOWER(name) LIKE ? OR phone = ? OR LOWER(email) LIKE ? OR LOWER(national_id) LIKE ?
       ORDER BY id DESC LIMIT 12`,
      [likeQ, norm || q, likeQ, likeQ]
    );
    res.json({ matches: rows });
  })
);

app.post(
  '/api/staff/account-applications',
  requireStaffRole('operations', 'manager', 'admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const fullName = String(b.full_legal_name || '').trim().slice(0, 140);
    const primaryPhone = normalizePhone(String(b.primary_phone || ''));
    const productType = String(b.product_type || 'Secure Savings').trim();
    const serviceTeam = deriveServiceTeam(productType, '', b.service_team);
    const submitNow = Boolean(b.submit);
    if (!fullName || !primaryPhone) {
      res.status(400).json({ error: 'Full legal name and primary phone number are required.' });
      return;
    }
    if (!ACCOUNT_PRODUCT_PREFIX[productType]) {
      res.status(400).json({ error: 'Select an approved product: Secure Savings, Smart Loans, Smart Investment Opportunities, or Saving Cycles.' });
      return;
    }

    const kycId = b.kyc_id_captured ? 1 : 0;
    const kycDetails = b.kyc_details_checked ? 1 : 0;
    const termsAcc = b.terms_accepted ? 1 : 0;
    const commRec = b.comm_pref_recorded ? 1 : 0;
    if (submitNow && (!kycId || !kycDetails || !termsAcc || !commRec)) {
      res.status(400).json({ error: 'Complete all KYC, terms acceptance, and communication preference checks before submitting to Manager.' });
      return;
    }

    // Strengthened duplicate detection across phone, email, National ID, and exact legal name
    let linkedMemberId = parsePositiveId(b.member_id);
    const normName = normalizeFullName(fullName);
    const cleanNatId = String(b.national_id || '').trim();
    const cleanEmail = String(b.email || '').trim().toLowerCase();
    if (!linkedMemberId) {
      const dupMatch = await db.get<Record<string, any>>(
        `SELECT id, name, phone, email, national_id FROM members
         WHERE phone = ?
            OR (? <> '' AND lower(trim(email)) = lower(?))
            OR (? <> '' AND lower(trim(national_id)) = lower(?))
            OR lower(trim(name)) = ?
         LIMIT 1`,
        [primaryPhone, cleanEmail, cleanEmail, cleanNatId, cleanNatId, normName]
      );
      if (dupMatch) {
        await createSystemAlert({
          alertType: 'DUPLICATE_ACCOUNT',
          severity: 'HIGH',
          scope: 'client',
          actorType: 'staff',
          actorId: Number(req.authSession!.user_id),
          actorName: String(req.authSession!.staff_name || ''),
          actorRole: String(req.authSession!.role || ''),
          title: `Duplicate Client Profile Detected: ${fullName}`,
          details: `Staff account opening matched existing client #${dupMatch.id} (${dupMatch.name}, ${dupMatch.phone}). Link new product accounts to the existing member profile instead of creating a duplicate.`
        });
        linkedMemberId = Number(dupMatch.id);
      }
    }
    const existingPendingSame = await db.get<{ id: number; application_code: string }>(
      `SELECT id, application_code FROM account_applications
       WHERE (primary_phone = ? OR lower(trim(full_legal_name)) = ?)
         AND LOWER(TRIM(product_type)) = LOWER(TRIM(?))
         AND UPPER(status) NOT IN ('REJECTED', 'ACTIVE')
       LIMIT 1`,
      [primaryPhone, normName, productType]
    );
    if (existingPendingSame && !b.allow_existing_member_product) {
      await createSystemAlert({
        alertType: 'DUPLICATE_ACCOUNT',
        severity: 'MEDIUM',
        scope: 'client',
        actorType: 'staff',
        actorId: Number(req.authSession!.user_id),
        actorName: String(req.authSession!.staff_name || ''),
        actorRole: String(req.authSession!.role || ''),
        title: `Duplicate Account Application Blocked: ${fullName}`,
        details: `Application for ${productType} matched open application ${existingPendingSame.application_code} (${primaryPhone}).`
      });
      res.status(409).json({
        error: `Duplicate application detected: ${existingPendingSame.application_code} is already open for ${fullName} (${productType}).`
      });
      return;
    }

    const appCode = `ACC-${new Date().getUTCFullYear()}-${Date.now().toString().slice(-4)}${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
    const status = submitNow ? 'PENDING_MANAGER' : 'DRAFT';
    const now = nowTimestampISO();

    const info = await db.run(
      `INSERT INTO account_applications
       (application_code, member_id, duplicate_match_id, full_legal_name, primary_phone, alternative_contact, address_location, national_id, occupation, product_type, service_team, kyc_id_captured, kyc_details_checked, kyc_doc_url, kyc_verified_by, kyc_verified_at, terms_accepted, comm_pref_recorded, sms_opt_in, whatsapp_opt_in, preferred_channel, status, created_by_id, created_by_name, opening_balance, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [
        appCode,
        linkedMemberId || null,
        linkedMemberId || null,
        fullName,
        primaryPhone,
        String(b.alternative_contact || '').trim().slice(0, 64),
        String(b.address_location || '').trim().slice(0, 180),
        String(b.national_id || '').trim().slice(0, 48),
        String(b.occupation || '').trim().slice(0, 80),
        productType,
        serviceTeam,
        kycId,
        kycDetails,
        sanitizeUrl(String(b.kyc_doc_url || ''), '', true),
        kycDetails ? String(req.authSession!.staff_name || req.authSession!.identifier) : '',
        kycDetails ? now : '',
        termsAcc,
        commRec,
        b.sms_opt_in === false || b.sms_opt_in === 0 ? 0 : 1,
        b.whatsapp_opt_in ? 1 : 0,
        String(b.preferred_channel || 'SMS').toUpperCase() === 'WHATSAPP' ? 'WHATSAPP' : 'SMS',
        status,
        Number(req.authSession!.user_id),
        String(req.authSession!.staff_name || req.authSession!.identifier),
        now,
        now
      ]
    );

    await logAuditEvent(
      { id: req.authSession!.user_id, name: req.authSession!.staff_name, role: req.authSession!.role },
      submitNow ? 'ACCOUNT_APP_SUBMITTED' : 'ACCOUNT_APP_DRAFTED',
      'account_applications',
      info.lastInsertRowid,
      '',
      { application_code: appCode, product_type: productType, service_team: serviceTeam, opening_balance: 0 }
    );
    const created = await db.get('SELECT * FROM account_applications WHERE id = ?', [info.lastInsertRowid]);
    res.status(201).json({ application: created });
  })
);

app.put(
  '/api/staff/account-applications/:id',
  requireStaffRole('operations', 'manager', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid application ID.' });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM account_applications WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Account application not found.' });
      return;
    }
    if (!['DRAFT', 'RETURNED_FOR_CORRECTION'].includes(String(existing.status))) {
      res.status(409).json({ error: 'Only DRAFT or RETURNED_FOR_CORRECTION applications can be edited.' });
      return;
    }
    const b = req.body || {};
    const submitNow = Boolean(b.submit);
    const kycId = b.kyc_id_captured !== undefined ? (b.kyc_id_captured ? 1 : 0) : Number(existing.kyc_id_captured || 0);
    const kycDetails = b.kyc_details_checked !== undefined ? (b.kyc_details_checked ? 1 : 0) : Number(existing.kyc_details_checked || 0);
    const termsAcc = b.terms_accepted !== undefined ? (b.terms_accepted ? 1 : 0) : Number(existing.terms_accepted || 0);
    const commRec = b.comm_pref_recorded !== undefined ? (b.comm_pref_recorded ? 1 : 0) : Number(existing.comm_pref_recorded || 0);
    if (submitNow && (!kycId || !kycDetails || !termsAcc || !commRec)) {
      res.status(400).json({ error: 'Complete all KYC and consent checklist items before submitting.' });
      return;
    }
    const nextProductType = String(b.product_type ?? existing.product_type).trim();
    const nextTeam = deriveServiceTeam(nextProductType, '', b.service_team ?? existing.service_team);
    const nextStatus = submitNow ? 'PENDING_MANAGER' : String(existing.status);
    await db.run(
      `UPDATE account_applications
       SET full_legal_name = ?, primary_phone = ?, alternative_contact = ?, address_location = ?, national_id = ?, occupation = ?, product_type = ?, service_team = ?, kyc_id_captured = ?, kyc_details_checked = ?, terms_accepted = ?, comm_pref_recorded = ?, sms_opt_in = ?, whatsapp_opt_in = ?, status = ?, updated_at = ?
       WHERE id = ?`,
      [
        String(b.full_legal_name ?? existing.full_legal_name).trim(),
        normalizePhone(String(b.primary_phone ?? existing.primary_phone)),
        String(b.alternative_contact ?? existing.alternative_contact).trim(),
        String(b.address_location ?? existing.address_location).trim(),
        String(b.national_id ?? existing.national_id).trim(),
        String(b.occupation ?? existing.occupation).trim(),
        nextProductType,
        nextTeam,
        kycId,
        kycDetails,
        termsAcc,
        commRec,
        b.sms_opt_in !== undefined ? (b.sms_opt_in ? 1 : 0) : Number(existing.sms_opt_in ?? 1),
        b.whatsapp_opt_in !== undefined ? (b.whatsapp_opt_in ? 1 : 0) : Number(existing.whatsapp_opt_in ?? 0),
        nextStatus,
        nowTimestampISO(),
        id
      ]
    );
    await logAuditEvent(
      { id: req.authSession!.user_id, name: req.authSession!.staff_name, role: req.authSession!.role },
      submitNow ? 'ACCOUNT_APP_RESUBMITTED' : 'ACCOUNT_APP_UPDATED',
      'account_applications',
      id
    );
    const updated = await db.get('SELECT * FROM account_applications WHERE id = ?', [id]);
    res.json({ application: updated });
  })
);

app.post(
  '/api/staff/account-applications/:id/review',
  requireStaffRole('manager', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid application ID.' });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM account_applications WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Account application not found.' });
      return;
    }
    if (String(existing.status) !== 'PENDING_MANAGER') {
      res.status(409).json({ error: 'This application is not awaiting Manager review.' });
      return;
    }

    const session = req.authSession!;
    const b = req.body || {};
    const decision = String(b.decision || '').trim().toLowerCase();
    const reason = String(b.reason || '').trim();
    const overrideReason = String(b.override_reason || '').trim();
    const isSelfManager = normalizeDepartmentKey(session.role) === 'manager' && Number(existing.created_by_id) === Number(session.user_id);

    const isPortalSignup = ['self_signup', 'client_portal'].includes(String(existing.signup_source || ''));
    if (Number(existing.created_by_id) === Number(session.user_id) && !isSelfManager && !isPortalSignup) {
      if (!isMdOrAdmin(session.role) || overrideReason.length < 8) {
        res.status(403).json({
          error: 'Separation of duties: You cannot review an account application you initiated.'
        });
        return;
      }
    }
    if (!['approve', 'return', 'reject'].includes(decision)) {
      res.status(400).json({ error: 'Decision must be approve, return, or reject.' });
      return;
    }
    if ((decision === 'return' || decision === 'reject') && reason.length < 4) {
      res.status(400).json({ error: 'A clear decision reason is mandatory when returning or rejecting an application.' });
      return;
    }

    const now = nowTimestampISO();
    let nextStatus = 'APPROVED_PENDING_SETUP';
    let generatedAccNo = String(existing.generated_account_number || '');
    if (decision === 'return') nextStatus = 'RETURNED_FOR_CORRECTION';
    else if (decision === 'reject') nextStatus = 'REJECTED';
    else if (!generatedAccNo || !/^SIG-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(generatedAccNo)) {
      generatedAccNo = await generateUniqueAccountNumber(String(existing.product_type), db);
    }

    await db.run(
      `UPDATE account_applications
       SET status = ?, reviewed_by_id = ?, reviewed_by_name = ?, review_reason = ?, review_feedback = ?, generated_account_number = ?, updated_at = ?
       WHERE id = ?`,
      [
        nextStatus,
        Number(session.user_id),
        String(session.staff_name || session.identifier),
        reason || overrideReason || 'Approved by Manager',
        String(b.review_feedback || reason || overrideReason || '').trim().slice(0, 500),
        generatedAccNo,
        now,
        id
      ]
    );

    await logAuditEvent(
      { id: session.user_id, name: session.staff_name, role: session.role },
      `ACCOUNT_APP_${decision.toUpperCase()}`,
      'account_applications',
      id,
      reason || overrideReason,
      { generated_account_number: generatedAccNo, override: Boolean(overrideReason) }
    );
    const updated = await db.get('SELECT * FROM account_applications WHERE id = ?', [id]);
    res.json({ application: updated });
  })
);

app.post(
  '/api/staff/account-applications/:id/activate',
  requireStaffRole('operations', 'manager', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid application ID.' });
      return;
    }
    const appRow = await db.get<Record<string, any>>('SELECT * FROM account_applications WHERE id = ?', [id]);
    if (!appRow) {
      res.status(404).json({ error: 'Account application not found.' });
      return;
    }
    if (String(appRow.status) !== 'APPROVED_PENDING_SETUP') {
      res.status(409).json({ error: 'Application must be Manager-approved (APPROVED_PENDING_SETUP) before activation.' });
      return;
    }
    const isSelfSignup = ['self_signup', 'client_portal'].includes(String(appRow.signup_source || ''));
    if (
      (!isSelfSignup &&
        (!appRow.kyc_id_captured ||
          !appRow.kyc_details_checked ||
          !appRow.terms_accepted ||
          !appRow.comm_pref_recorded)) ||
      !appRow.generated_account_number
    ) {
      res.status(400).json({ error: 'Setup checks incomplete: KYC, consent, and generated account number are required.' });
      return;
    }

    const session = req.authSession!;
    const now = nowTimestampISO();
    let memberId = appRow.member_id ? Number(appRow.member_id) : 0;

    await db.transaction(async (tx) => {
      if (!memberId) {
        const existingMember = await tx.get<Record<string, any>>(
          "SELECT * FROM members WHERE phone = ? OR (? <> '' AND lower(trim(email)) = lower(?)) LIMIT 1",
          [appRow.primary_phone, String(appRow.email || ''), String(appRow.email || '')]
        );
        if (existingMember) {
          memberId = Number(existingMember.id);
          if (!existingMember.email && appRow.email) {
            await tx.run('UPDATE members SET email = ? WHERE id = ?', [String(appRow.email).toLowerCase(), memberId]);
          }
        } else {
          const tempPass = crypto.randomBytes(24).toString('hex');
          const chosenScrypt = String(appRow.password_hash || '') || hashPassword(tempPass);
          const chosenPg = String(appRow.pg_pass_hash || '') || hashPgPassword(tempPass);
          const mInfo = await tx.run(
            `INSERT INTO members (name, phone, email, national_id, password_hash, pg_pass_hash, status, joined_date, notes)
             VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
            [
              appRow.full_legal_name,
              appRow.primary_phone,
              String(appRow.email || '').trim().toLowerCase(),
              appRow.national_id || '',
              chosenScrypt,
              chosenPg,
              todayISO(),
              `Onboarded via ${appRow.application_code} (Address: ${appRow.address_location || 'Kampala'})`
            ]
          );
          memberId = Number(mInfo.lastInsertRowid);
        }
      }

      // Opening balance is strictly UGX 0 (no assumed deposit)
      await tx.run(
        `INSERT INTO accounts (account_number, member_id, member_phone, member_name, product_type, status, balance, opened_by, approved_by, activated_at, created_at)
         VALUES (?, ?, ?, ?, ?, 'ACTIVE', 0, ?, ?, ?, ?)
         ON CONFLICT(account_number) DO NOTHING`,
        [
          appRow.generated_account_number,
          memberId,
          appRow.primary_phone,
          appRow.full_legal_name,
          appRow.product_type,
          appRow.created_by_name,
          appRow.reviewed_by_name,
          now,
          now
        ]
      );

      await tx.run(
        `INSERT INTO communications_consent (phone, member_id, member_name, sms_opt_in, whatsapp_opt_in, promotional_opt_in, preferred_channel, opted_out, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, 0, ?)
         ON CONFLICT(phone) DO UPDATE SET
           member_id = excluded.member_id,
           member_name = excluded.member_name,
           sms_opt_in = excluded.sms_opt_in,
           whatsapp_opt_in = excluded.whatsapp_opt_in,
           preferred_channel = excluded.preferred_channel,
           updated_at = excluded.updated_at`,
        [
          appRow.primary_phone,
          memberId,
          appRow.full_legal_name,
          appRow.sms_opt_in ?? 1,
          appRow.whatsapp_opt_in ?? 0,
          appRow.preferred_channel || 'SMS',
          now
        ]
      );

      await tx.run(
        `UPDATE account_applications SET member_id = ?, status = 'ACTIVE', opening_balance = 0, updated_at = ? WHERE id = ?`,
        [memberId, now, id]
      );

      await tx.run(
        `INSERT INTO client_notifications (member_id, member_phone, notif_type, cycle_name, title, message, is_read)
         VALUES (?, ?, 'account_activated', ?, ?, ?, 0)`,
        [
          memberId,
          appRow.primary_phone,
          appRow.generated_account_number,
          'SHIMOGY Account Activated',
          `Welcome ${appRow.full_legal_name}. Your ${appRow.product_type} account (${appRow.generated_account_number}) is now ACTIVE with opening balance UGX 0.`
        ]
      );
    });

    await logAuditEvent(
      { id: session.user_id, name: session.staff_name, role: session.role },
      'ACCOUNT_ACTIVATED',
      'accounts',
      appRow.generated_account_number,
      '',
      { member_id: memberId, opening_balance: 0 }
    );

    // Welcome SMS after activation ONLY — strictly NEVER contains passwords or PINs
    let commResult: any = null;
    try {
      const welcomeText = `Welcome to SHIMOGY Investment Group, ${appRow.full_legal_name}. Your ${appRow.product_type} account (${appRow.generated_account_number}) is now active. Visit Kawempe Tula or our portal for support.`;
      commResult = await dispatchClientMessage({
        category: 'account_welcome',
        recipientPhone: String(appRow.primary_phone),
        recipientName: String(appRow.full_legal_name),
        body: welcomeText,
        senderName: String(session.staff_name || 'SHIMOGY Operations'),
        approverName: String(appRow.reviewed_by_name || ''),
        isTransactional: true,
        includeWhatsappFallback: Number(appRow.whatsapp_opt_in || 0) === 1
      });
    } catch (e) {
      console.warn('Non-blocking welcome SMS warning:', e);
    }

    const updated = await db.get('SELECT * FROM account_applications WHERE id = ?', [id]);
    const account = await db.get('SELECT * FROM accounts WHERE account_number = ?', [appRow.generated_account_number]);
    res.json({ application: updated, account, welcomeNotification: commResult });
  })
);

// 5. Transaction Requests & Maker-Checker Workflow
app.post(
  '/api/staff/transaction-requests',
  requireStaffRole('operations', 'admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const memberId = parsePositiveId(b.member_id);
    const serviceCode = String(b.service_code || '').trim().toLowerCase();
    const transactionType = String(b.transaction_type || '').trim().toLowerCase();
    const amountNum = toNonNegativeNumber(b.amount);
    const submitNow = b.submit !== false;

    if (!memberId || !serviceCode || !transactionType || !amountNum || amountNum <= 0) {
      res.status(400).json({ error: 'Member, service, transaction type, and positive integer UGX amount are required.' });
      return;
    }
    const member = await db.get<Record<string, any>>('SELECT * FROM members WHERE id = ?', [memberId]);
    if (!member) {
      res.status(404).json({ error: 'Selected member was not found.' });
      return;
    }

    let accountId = parsePositiveId(b.account_id);
    let accountNumber = String(b.account_number || '').trim();
    if (accountId && !accountNumber) {
      const acc = await db.get<{ account_number: string }>('SELECT account_number FROM accounts WHERE id = ?', [accountId]);
      if (acc) accountNumber = acc.account_number;
    } else if (!accountId) {
      const acc = await db.get<{ id: number; account_number: string }>(
        'SELECT id, account_number FROM accounts WHERE member_id = ? ORDER BY id ASC LIMIT 1',
        [memberId]
      );
      if (acc) {
        accountId = Number(acc.id);
        accountNumber = acc.account_number;
      }
    }

    const docs = Array.isArray(b.supporting_docs)
      ? b.supporting_docs.map((d: unknown) => String(d).trim()).filter(Boolean).slice(0, 8)
      : String(b.supporting_docs || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 8);

    const requestCode = `SG-${new Date().getUTCFullYear()}-${Date.now().toString().slice(-5)}${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
    const serviceTeam = deriveServiceTeam(serviceCode, transactionType, b.service_team);
    const { finance_simple_tx_limit: simpleTxLimit } = await getGovernanceLimits();
    const isSimpleDirect = submitNow && amountNum <= simpleTxLimit;
    const status = !submitNow
      ? 'DRAFT'
      : isSimpleDirect
        ? 'APPROVED_AWAITING_FINANCE'
        : 'PENDING';
    const routingTier = isSimpleDirect ? 'SIMPLE_DIRECT_FINANCE' : 'MANAGER_APPROVAL_REQUIRED';
    const now = nowTimestampISO();
    const session = req.authSession!;

    // Optional intake reference + dynamic MoMo phone / Bank Account source
    const rawChan = String(b.proposed_channel || 'MOMO').trim();
    const chanUpper = rawChan.toUpperCase();
    const rawPayPhone = String(b.payment_phone || b.momo_phone || '').trim().slice(0, 48);
    const rawBankAcc = String(b.bank_account_no || b.bank_account || '').trim().slice(0, 64);
    const rawBankName = String(b.bank_name || '').trim().slice(0, 64);
    const paySrc = chanUpper.includes('MOMO') || chanUpper.includes('MOBILE')
      ? (rawPayPhone || String(b.payment_source || '').trim().slice(0, 64))
      : chanUpper.includes('BANK')
        ? (rawBankAcc || String(b.payment_source || '').trim().slice(0, 64))
        : '';

    const rawIntakeRef = String(b.intake_reference || '').trim().slice(0, 80);
    const intakeRef = paySrc
      ? ((chanUpper.includes('BANK') ? `Bank Acc: ${rawBankName ? rawBankName + ' ' : ''}${paySrc}` : `MoMo: ${paySrc}`) + (rawIntakeRef ? ` | Ref: ${rawIntakeRef}` : '')).slice(0, 120)
      : rawIntakeRef.slice(0, 120);
    const basePurpose = String(b.purpose || '').trim().slice(0, 320);
    const fullPurpose = paySrc
      ? `${basePurpose}${basePurpose ? ' ' : ''}(${chanUpper.includes('BANK') ? 'Bank Acc No: ' + (rawBankName ? rawBankName + ' - ' : '') : 'MoMo No: '}${paySrc})`.slice(0, 400)
      : basePurpose;

    const info = await db.run(
      `INSERT INTO transaction_requests
       (request_code, member_id, member_name, member_phone, account_id, account_number, service_code, service_team, routing_tier, transaction_type, amount, purpose, proposed_beneficiary, proposed_channel, intake_reference, supporting_docs_json, status, created_by_id, created_by_name, created_by_role, manager_name, manager_decision_at, decision_reason, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        requestCode,
        memberId,
        String(member.name || 'Member'),
        String(member.phone || ''),
        accountId || null,
        accountNumber,
        serviceCode,
        serviceTeam,
        routingTier,
        transactionType,
        amountNum,
        fullPurpose,
        String(b.proposed_beneficiary || member.name || '').trim().slice(0, 160),
        rawChan.slice(0, 60) || 'Mobile Money',
        intakeRef,
        JSON.stringify(docs),
        status,
        Number(session.user_id),
        String(session.staff_name || session.identifier),
        String(session.role || 'operations'),
        isSimpleDirect ? 'Simple Tx Policy (Operations → Finance)' : '',
        isSimpleDirect ? now : '',
        isSimpleDirect ? `Routed directly to Finance (<= UGX ${simpleTxLimit.toLocaleString('en-US')})` : '',
        now,
        now
      ]
    );

    await logAuditEvent(
      { id: session.user_id, name: session.staff_name, role: session.role },
      submitNow ? (isSimpleDirect ? 'TX_REQUEST_SIMPLE_DIRECT_FINANCE' : 'TX_REQUEST_SUBMITTED') : 'TX_REQUEST_DRAFTED',
      'transaction_requests',
      requestCode,
      '',
      { transaction_type: transactionType, amount: amountNum, service_team: serviceTeam, routing_tier: routingTier, ledger_impact: 'NONE' }
    );

    const row = await db.get('SELECT * FROM transaction_requests WHERE id = ?', [info.lastInsertRowid]);
    res.status(201).json({ request: row, ledger_impact: 'NONE', routing_tier: routingTier });
  })
);

app.put(
  '/api/staff/transaction-requests/:id',
  requireStaffRole('operations', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid transaction request ID.' });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM transaction_requests WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Transaction request not found.' });
      return;
    }
    if (!['DRAFT', 'RETURNED_FOR_CORRECTION'].includes(String(existing.status))) {
      res.status(409).json({ error: 'Only DRAFT or RETURNED_FOR_CORRECTION requests can be modified.' });
      return;
    }
    const session = req.authSession!;
    if (!isMdOrAdmin(session.role) && Number(existing.created_by_id) !== Number(session.user_id)) {
      res.status(403).json({ error: 'You may only edit drafts or returned requests that you initiated.' });
      return;
    }
    const b = req.body || {};
    const amountNum = b.amount !== undefined ? toNonNegativeNumber(b.amount) : Number(existing.amount);
    if (!amountNum || amountNum <= 0) {
      res.status(400).json({ error: 'Amount must be a positive integer in UGX.' });
      return;
    }
    const submitNow = Boolean(b.submit);
    const { finance_simple_tx_limit: simpleTxLimit } = await getGovernanceLimits();
    const isSimpleDirect = submitNow && amountNum <= simpleTxLimit;
    const nextStatus = !submitNow
      ? String(existing.status)
      : isSimpleDirect
        ? 'APPROVED_AWAITING_FINANCE'
        : 'PENDING';
    const nextTier = isSimpleDirect ? 'SIMPLE_DIRECT_FINANCE' : 'MANAGER_APPROVAL_REQUIRED';
    const nextTeam = deriveServiceTeam(existing.service_code, existing.transaction_type, b.service_team ?? existing.service_team);
    const nextChannel = String(b.proposed_channel ?? existing.proposed_channel).trim().slice(0, 60);
    const chanUpper = nextChannel.toUpperCase();
    const paySrc = chanUpper.includes('BANK')
      ? String(b.bank_account_no || b.payment_source || '').trim().slice(0, 64)
      : chanUpper.includes('MOMO') || chanUpper.includes('MOBILE')
        ? String(b.payment_phone || b.payment_source || '').trim().slice(0, 48)
        : '';
    const rawIntakeRef = String(b.intake_reference ?? existing.intake_reference).trim().slice(0, 80);
    const nextIntakeRef = paySrc && !rawIntakeRef.includes(paySrc)
      ? (`${chanUpper.includes('BANK') ? 'Bank Acc' : 'MoMo'}: ${paySrc}${rawIntakeRef ? ' | Ref: ' + rawIntakeRef : ''}`).slice(0, 120)
      : String(b.intake_reference ?? existing.intake_reference).trim().slice(0, 120);
    const now = nowTimestampISO();
    await db.run(
      `UPDATE transaction_requests
       SET amount = ?, service_team = ?, routing_tier = ?, purpose = ?, proposed_beneficiary = ?, proposed_channel = ?, intake_reference = ?, status = ?, manager_name = CASE WHEN ? = 'SIMPLE_DIRECT_FINANCE' THEN 'Simple Tx Policy (Operations → Finance)' ELSE manager_name END, manager_decision_at = CASE WHEN ? = 'SIMPLE_DIRECT_FINANCE' THEN ? ELSE manager_decision_at END, requires_reapproval = 0, updated_at = ?
       WHERE id = ?`,
      [
        amountNum,
        nextTeam,
        nextTier,
        String(b.purpose ?? existing.purpose).trim().slice(0, 400),
        String(b.proposed_beneficiary ?? existing.proposed_beneficiary).trim().slice(0, 160),
        nextChannel,
        nextIntakeRef,
        nextStatus,
        nextTier,
        nextTier,
        now,
        now,
        id
      ]
    );
    await logAuditEvent(
      { id: session.user_id, name: session.staff_name, role: session.role },
      submitNow ? 'TX_REQUEST_RESUBMITTED' : 'TX_REQUEST_UPDATED',
      'transaction_requests',
      String(existing.request_code)
    );
    const updated = await db.get('SELECT * FROM transaction_requests WHERE id = ?', [id]);
    res.json({ request: updated });
  })
);

// Bulk Account Provisioning (Excel/CSV Upload or Paste -> SIG-XXXX-XXXX-XXXX)
app.post(
  '/api/staff/accounts/bulk-import',
  requireStaffRole('operations', 'manager', 'admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const rowsInput = Array.isArray(b.rows) ? b.rows : [];
    if (!rowsInput.length) {
      res.status(400).json({ error: 'Provide at least one parsed row to import.' });
      return;
    }
    if (rowsInput.length > 500) {
      res.status(400).json({ error: 'Bulk import supports up to 500 client accounts per batch.' });
      return;
    }
    const mode = String(b.mode || 'activate_now').trim().toLowerCase() === 'pending_approval' ? 'pending_approval' : 'activate_now';
    const session = req.authSession!;
    const now = nowTimestampISO();
    const today = todayISO();

    const createdAccounts: Array<Record<string, any>> = [];
    const errors: Array<{ row: number; name: string; phone: string; reason: string }> = [];
    let skippedCount = 0;

    await db.transaction(async (tx) => {
      for (let i = 0; i < rowsInput.length; i++) {
        const raw = rowsInput[i] || {};
        const name = String(raw.full_legal_name || raw.full_name || raw.name || raw.client_name || '').trim().slice(0, 140);
        const rawPhone = String(raw.primary_phone || raw.phone || raw.contact || raw.mobile || '').trim();
        const phone = normalizePhone(rawPhone);
        const email = String(raw.email || '').trim().toLowerCase().slice(0, 160);
        const nationalId = String(raw.national_id || raw.nin || '').trim().slice(0, 48);
        const location = String(raw.address_location || raw.location || raw.address || 'Kampala').trim().slice(0, 180);
        const occupation = String(raw.occupation || '').trim().slice(0, 80);
        const rawProduct = String(raw.product_type || raw.product || 'Secure Savings').trim();
        const productType = ACCOUNT_PRODUCT_PREFIX[rawProduct] ? rawProduct : 'Secure Savings';
        const serviceTeam = deriveServiceTeam(productType, '', raw.service_team);
        const customAcc = String(raw.account_number || '').trim().toUpperCase();

        if (name.length < 2 || !phone || phone.replace(/\D/g, '').length < 9) {
          errors.push({ row: i + 1, name, phone: rawPhone, reason: 'Valid Full Legal Name and Phone Number (min 9 digits) are required.' });
          skippedCount += 1;
          continue;
        }

        let memberRow = await tx.get<Record<string, any>>(
          "SELECT * FROM members WHERE phone = ? OR (? <> '' AND lower(trim(email)) = lower(?)) LIMIT 1",
          [phone, email, email]
        );
        let memberId = memberRow ? Number(memberRow.id) : 0;

        if (memberId) {
          const dupSameProd = await tx.get<{ account_number: string }>(
            'SELECT account_number FROM accounts WHERE member_id = ? AND lower(trim(product_type)) = lower(?) LIMIT 1',
            [memberId, productType]
          );
          if (dupSameProd && !customAcc) {
            errors.push({
              row: i + 1,
              name,
              phone,
              reason: `Client already holds an active ${productType} account (${dupSameProd.account_number}).`
            });
            skippedCount += 1;
            continue;
          }
        }

        let accNo = /^SIG-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(customAcc) ? customAcc : '';
        if (accNo) {
          const existsAcc = await tx.get('SELECT id FROM accounts WHERE UPPER(account_number) = UPPER(?) LIMIT 1', [accNo]);
          if (existsAcc) accNo = '';
        }
        if (!accNo) {
          accNo = await generateUniqueAccountNumber(productType, tx);
        }

        if (!memberId) {
          const tempPass = crypto.randomBytes(24).toString('hex');
          const mInfo = await tx.run(
            `INSERT INTO members (name, phone, email, national_id, password_hash, pg_pass_hash, status, group_name, joined_date, notes)
             VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
            [
              name,
              phone,
              email,
              nationalId,
              hashPassword(tempPass),
              hashPgPassword(tempPass),
              location,
              today,
              `Bulk provisioned by ${session.staff_name || session.identifier}`
            ]
          );
          memberId = Number(mInfo.lastInsertRowid);
        }

        const appCode = `APP-${new Date().getUTCFullYear()}-B${String(i + 1).padStart(3, '0')}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        const appStatus = mode === 'activate_now' ? 'ACTIVE' : 'PENDING_MANAGER';

        await tx.run(
          `INSERT INTO account_applications
           (application_code, member_id, duplicate_match_id, full_legal_name, primary_phone, email, address_location, national_id, occupation, product_type, service_team,
            kyc_id_captured, kyc_details_checked, terms_accepted, comm_pref_recorded, sms_opt_in, preferred_channel,
            generated_account_number, reviewed_by_id, reviewed_by_name, review_reason, status, created_by_id, created_by_name, signup_source, opening_balance, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, 1, 1, 'SMS', ?, ?, ?, ?, ?, ?, ?, 'bulk_import', 0, ?, ?)`,
          [
            appCode,
            memberId,
            memberId,
            name,
            phone,
            email,
            location,
            nationalId,
            occupation,
            productType,
            serviceTeam,
            mode === 'activate_now' ? accNo : '',
            mode === 'activate_now' ? Number(session.user_id) : null,
            mode === 'activate_now' ? String(session.staff_name || session.identifier) : '',
            mode === 'activate_now' ? 'Bulk spreadsheet account provisioning' : '',
            appStatus,
            Number(session.user_id),
            String(session.staff_name || session.identifier),
            now,
            now
          ]
        );

        if (mode === 'activate_now') {
          await tx.run(
            `INSERT INTO accounts (account_number, member_id, member_phone, member_name, product_type, status, balance, opened_by, approved_by, activated_at, created_at)
             VALUES (?, ?, ?, ?, ?, 'ACTIVE', 0, ?, ?, ?, ?)
             ON CONFLICT(account_number) DO NOTHING`,
            [
              accNo,
              memberId,
              phone,
              name,
              productType,
              String(session.staff_name || session.identifier),
              String(session.staff_name || session.identifier),
              now,
              now
            ]
          );

          await tx.run(
            `INSERT INTO communications_consent (phone, member_id, member_name, sms_opt_in, whatsapp_opt_in, promotional_opt_in, preferred_channel, opted_out, updated_at)
             VALUES (?, ?, ?, 1, 0, 1, 'SMS', 0, ?)
             ON CONFLICT(phone) DO UPDATE SET
               member_id = excluded.member_id,
               member_name = excluded.member_name,
               updated_at = excluded.updated_at`,
            [phone, memberId, name, now]
          );
        }

        createdAccounts.push({
          member_id: memberId,
          full_legal_name: name,
          primary_phone: phone,
          product_type: productType,
          account_number: mode === 'activate_now' ? accNo : 'Pending Approval',
          application_code: appCode,
          status: appStatus
        });
      }
    });

    await logAuditEvent(
      { id: session.user_id, name: session.staff_name, role: session.role },
      'BULK_ACCOUNT_IMPORT',
      'accounts',
      `BATCH-${createdAccounts.length}`,
      '',
      { mode, importedCount: createdAccounts.length, skippedCount }
    );

    res.status(201).json({
      success: true,
      mode,
      importedCount: createdAccounts.length,
      skippedCount,
      createdAccounts,
      errors,
      message: `${createdAccounts.length} client account(s) ${mode === 'activate_now' ? 'provisioned with SIG numbers' : 'queued for Manager approval'}${skippedCount ? ` (${skippedCount} skipped)` : ''}.`
    });
  })
);

app.post(
  '/api/staff/transaction-requests/:id/decision',
  requireStaffRole('manager', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid transaction request ID.' });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM transaction_requests WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Transaction request not found.' });
      return;
    }
    if (!['PENDING', 'SUBMITTED', 'RETURNED_FOR_CORRECTION'].includes(String(existing.status))) {
      res.status(409).json({ error: `Cannot decide request in status "${existing.status}".` });
      return;
    }

    const session = req.authSession!;
    const b = req.body || {};
    const decision = String(b.decision || '').trim().toLowerCase();
    const reason = String(b.reason || '').trim();
    const overrideReason = String(b.override_reason || '').trim();

    if (!['approve', 'return', 'reject'].includes(decision)) {
      res.status(400).json({ error: 'Decision must be approve, return, or reject.' });
      return;
    }

    // Strict Maker-Checker separation
    if (Number(existing.created_by_id) === Number(session.user_id)) {
      if (!isMdOrAdmin(session.role) || overrideReason.length < 8) {
        res.status(403).json({
          error: 'Maker-checker enforcement: The initiator cannot approve or decide their own transaction request.'
        });
        return;
      }
    }

    // Enforce Manager approval limit if set > 0
    if (decision === 'approve' && session.role === 'manager') {
      const limit = Number(session.approval_limit || 0);
      if (limit > 0 && Number(existing.amount) > limit) {
        const penalty = await handleStaffUnauthorizedAttempt(
          session,
          'Approval Limit Exceeded',
          `Manager ${session.staff_name || session.identifier} attempted to approve ${existing.request_code} for UGX ${Number(existing.amount).toLocaleString('en-US')} above limit UGX ${limit.toLocaleString('en-US')}.`
        );
        if (penalty.disabled) {
          clearSessionCookie(req, res);
          res.status(403).json({
            lockedOut: true,
            error: 'Account disabled after 3 unauthorized attempts (exceeding approval limit). Contact MD to reopen your account.'
          });
          return;
        }
        res.status(403).json({
          error: `Requested UGX ${Number(existing.amount).toLocaleString('en-US')} exceeds your Manager approval limit (UGX ${limit.toLocaleString('en-US')}). Reported (${penalty.attempts}/3). Escalate to MD.`
        });
        return;
      }
    }

    if ((decision === 'return' || decision === 'reject') && reason.length < 4) {
      res.status(400).json({ error: 'A mandatory decision reason is required when returning or rejecting a request.' });
      return;
    }

    const now = nowTimestampISO();
    let nextStatus = 'APPROVED_AWAITING_FINANCE';
    if (decision === 'return') nextStatus = 'RETURNED_FOR_CORRECTION';
    if (decision === 'reject') nextStatus = 'REJECTED';

    await db.run(
      `UPDATE transaction_requests
       SET status = ?, manager_id = ?, manager_name = ?, manager_decision_at = ?, decision_reason = ?, requires_reapproval = 0, updated_at = ?
       WHERE id = ?`,
      [
        nextStatus,
        Number(session.user_id),
        String(session.staff_name || session.identifier),
        now,
        reason || overrideReason || 'Approved for Finance execution',
        now,
        id
      ]
    );

    await logAuditEvent(
      { id: session.user_id, name: session.staff_name, role: session.role },
      overrideReason ? 'MANAGER_DECISION_ADMIN_OVERRIDE' : `MANAGER_DECISION_${decision.toUpperCase()}`,
      'transaction_requests',
      String(existing.request_code),
      reason || overrideReason,
      { status: nextStatus, amount: Number(existing.amount), receipt_issued: false, ledger_impact: 'NONE' }
    );

    const updated = await db.get('SELECT * FROM transaction_requests WHERE id = ?', [id]);
    res.json({
      request: updated,
      internal_acknowledgement: decision === 'approve' ? `ACK-${existing.request_code}` : null,
      receipt_issued: false,
      ledger_impact: 'NONE'
    });
  })
);

// 6. Finance Execution Queue & Atomic Ledger Posting
app.post(
  '/api/staff/finance-executions',
  requireStaffRole('finance', 'admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const requestId = parsePositiveId(b.request_id);
    const action = String(b.action || 'confirm').trim().toLowerCase(); // 'start' | 'fail' | 'confirm'
    if (!requestId) {
      res.status(400).json({ error: 'Valid transaction request ID is required.' });
      return;
    }
    if (!['start', 'fail', 'confirm'].includes(action)) {
      res.status(400).json({ error: 'Action must be start, fail, or confirm.' });
      return;
    }

    const session = req.authSession!;
    const reqRow = await db.get<Record<string, any>>('SELECT * FROM transaction_requests WHERE id = ?', [requestId]);
    if (!reqRow) {
      res.status(404).json({ error: 'Transaction request not found.' });
      return;
    }

    const idempotencyKey = String(b.idempotency_key || `IDEMP-${reqRow.request_code}`).trim().slice(0, 120);

    // Idempotent retry check for already executed request or idempotency key
    if (action === 'confirm') {
      const existingExec = await db.get<Record<string, any>>(
        "SELECT * FROM finance_executions WHERE (request_id = ? OR idempotency_key = ?) AND status = 'EXECUTED_POSTED' LIMIT 1",
        [requestId, idempotencyKey]
      );
      if (existingExec) {
        const existingReceipt = await db.get('SELECT * FROM receipts WHERE request_id = ?', [requestId]);
        const existingLedger = await db.get('SELECT * FROM ledger_entries WHERE request_id = ?', [requestId]);
        res.json({
          idempotent: true,
          execution: existingExec,
          receipt: existingReceipt,
          ledgerEntry: existingLedger,
          request: reqRow
        });
        return;
      }
    }

    // Cannot execute unapproved requests
    if (!['APPROVED_AWAITING_FINANCE', 'IN_PROGRESS'].includes(String(reqRow.status))) {
      res.status(403).json({
        error: `Finance cannot execute request "${reqRow.request_code}" because its status is "${reqRow.status}". Manager approval is required first.`
      });
      return;
    }

    // Strict execution separation (Finance cannot be initiator or approver unless Admin explicit override)
    const overrideReason = String(b.override_reason || '').trim();
    const isSelfInvolved =
      Number(reqRow.created_by_id) === Number(session.user_id) ||
      Number(reqRow.manager_id || 0) === Number(session.user_id);
    if (isSelfInvolved) {
      if (!isMdOrAdmin(session.role) || overrideReason.length < 8) {
        res.status(403).json({
          error: 'Maker-checker-execution separation: You cannot execute a request you created or approved.'
        });
        return;
      }
    }

    const now = nowTimestampISO();

    if (action === 'start') {
      await db.run("UPDATE transaction_requests SET status = 'IN_PROGRESS', updated_at = ? WHERE id = ?", [
        now,
        requestId
      ]);
      await logAuditEvent(
        { id: session.user_id, name: session.staff_name, role: session.role },
        'FINANCE_EXECUTION_STARTED',
        'transaction_requests',
        String(reqRow.request_code)
      );
      res.json({ success: true, status: 'IN_PROGRESS' });
      return;
    }

    if (action === 'fail') {
      const failureReason = String(b.failure_reason || b.notes || '').trim();
      if (failureReason.length < 4) {
        res.status(400).json({ error: 'A clear failure reason is required to mark execution as failed.' });
        return;
      }
      await db.transaction(async (tx) => {
        await tx.run("UPDATE transaction_requests SET status = 'FAILED', updated_at = ? WHERE id = ?", [now, requestId]);
        await tx.run(
          `INSERT INTO finance_executions
           (request_id, request_code, finance_user_id, finance_user_name, actual_channel, provider, provider_tx_id, actual_amount, actual_beneficiary, execution_timestamp, evidence_key, evidence_url, notes, idempotency_key, status, failure_reason, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'FAILED', ?, ?, ?)
           ON CONFLICT(request_id) DO UPDATE SET
             status = 'FAILED',
             failure_reason = excluded.failure_reason,
             notes = excluded.notes,
             updated_at = excluded.updated_at`,
          [
            requestId,
            String(reqRow.request_code),
            Number(session.user_id),
            String(session.staff_name || session.identifier),
            String(b.actual_channel || reqRow.proposed_channel || 'Mobile Money'),
            String(b.provider || '').trim(),
            '',
            Number(reqRow.amount),
            String(reqRow.proposed_beneficiary || reqRow.member_name),
            now,
            '',
            '',
            String(b.notes || '').trim(),
            `${idempotencyKey}-FAIL`,
            failureReason,
            now,
            now
          ]
        );
      });
      await logAuditEvent(
        { id: session.user_id, name: session.staff_name, role: session.role },
        'FINANCE_EXECUTION_FAILED',
        'transaction_requests',
        String(reqRow.request_code),
        failureReason,
        { ledger_posted: false, receipt_issued: false }
      );
      res.json({ success: true, status: 'FAILED', ledger_posted: false, receipt_issued: false });
      return;
    }

    // Confirm Execution & Atomic Ledger Posting
    const actualChannel = String(b.actual_channel || reqRow.proposed_channel || 'Mobile Money').trim();
    const provider = String(b.provider || '').trim();
    const providerTxId = String(b.provider_tx_id || '').trim();
    const actualAmount = toNonNegativeNumber(b.actual_amount);
    const actualBeneficiary = String(b.actual_beneficiary ?? reqRow.proposed_beneficiary ?? '').trim();
    const executionTimestamp = String(b.execution_timestamp || now).trim();
    const evidenceKey = String(b.evidence_key || '').trim();
    const evidenceUrl = sanitizeUrl(String(b.evidence_url || ''), '', true);
    const notes = String(b.notes || '').trim().slice(0, 500);

    if (!actualAmount || actualAmount <= 0) {
      res.status(400).json({ error: 'Actual executed UGX amount is required.' });
      return;
    }

    // Validation Rule 1: Exact amount & beneficiary match with Manager approval
    const normApprovedBen = String(reqRow.proposed_beneficiary || reqRow.member_name || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const normActualBen = actualBeneficiary.toLowerCase().replace(/\s+/g, ' ');
    const amountMismatch = Math.round(actualAmount) !== Math.round(Number(reqRow.amount));
    const beneficiaryMismatch = Boolean(normApprovedBen && normActualBen && normApprovedBen !== normActualBen);

    if (amountMismatch || beneficiaryMismatch) {
      const reasonMsg = amountMismatch
        ? `Executed amount (UGX ${actualAmount.toLocaleString('en-US')}) differs from Manager-approved amount (UGX ${Number(reqRow.amount).toLocaleString('en-US')}). Returned for Manager re-approval.`
        : `Beneficiary ("${actualBeneficiary}") differs from Manager-approved beneficiary ("${reqRow.proposed_beneficiary}"). Returned for Manager re-approval.`;

      await db.run(
        `UPDATE transaction_requests
         SET status = 'RETURNED_FOR_CORRECTION', requires_reapproval = 1, decision_reason = ?, updated_at = ?
         WHERE id = ?`,
        [reasonMsg, now, requestId]
      );
      await logAuditEvent(
        { id: session.user_id, name: session.staff_name, role: session.role },
        'FINANCE_MISMATCH_RETURNED',
        'transaction_requests',
        String(reqRow.request_code),
        reasonMsg
      );
      res.status(409).json({
        error: reasonMsg,
        returnedForReapproval: true,
        status: 'RETURNED_FOR_CORRECTION'
      });
      return;
    }

    // Validation Rule 2: Channel-specific mandatory reference or Cash evidence
    const isCash = actualChannel.toLowerCase() === 'cash';
    if (isCash) {
      if (!evidenceKey && !evidenceUrl) {
        res.status(400).json({
          error: 'Cash execution requires a signed voucher number or SIG-approved evidence attachment before completion.'
        });
        return;
      }
    } else {
      if (providerTxId.length < 4) {
        res.status(400).json({
          error: `${actualChannel} execution requires the actual provider transaction ID / bank reference before completion.`
        });
        return;
      }
      // Unique provider reference check
      const dupRef = await db.get<{ request_code: string }>(
        "SELECT request_code FROM finance_executions WHERE lower(provider_tx_id) = lower(?) AND status = 'EXECUTED_POSTED' AND request_id <> ?",
        [providerTxId, requestId]
      );
      if (dupRef) {
        res.status(409).json({
          error: `Duplicate provider reference "${providerTxId}": already used on posted request ${dupRef.request_code}.`
        });
        return;
      }
    }

    const { bucket, direction } = getBucketAndDirectionForTx(String(reqRow.transaction_type), String(reqRow.service_code));
    const serviceRow = await db.get<{ name: string }>('SELECT name FROM services_catalogue WHERE code = ?', [
      String(reqRow.service_code)
    ]);
    const serviceName = String(serviceRow?.name || reqRow.service_code || 'SHIMOGY Service');

    let executionRecord: Record<string, any> | null = null;
    let ledgerRecord: Record<string, any> | null = null;
    let receiptRecord: Record<string, any> | null = null;
    let receiptNumberStr = '';

    await db.transaction(async (tx) => {
      // Determine authoritative account & integer balance snapshot
      let accountRow = reqRow.account_id
        ? await tx.get<Record<string, any>>('SELECT * FROM accounts WHERE id = ?', [reqRow.account_id])
        : null;
      if (!accountRow) {
        accountRow = await tx.get<Record<string, any>>(
          'SELECT * FROM accounts WHERE member_id = ? ORDER BY id ASC LIMIT 1',
          [reqRow.member_id]
        );
      }

      const ledgerEntriesForBucket = await tx.all<{ direction: string; amount: number }>(
        'SELECT direction, amount FROM ledger_entries WHERE member_id = ? AND ledger_bucket = ?',
        [reqRow.member_id, bucket]
      );

      let balBefore = 0;
      if (accountRow && (bucket === 'savings' || String(accountRow.product_type || '').toLowerCase().includes(bucket))) {
        balBefore = Math.round(Number(accountRow.balance || 0));
      } else {
        for (const le of ledgerEntriesForBucket) {
          balBefore += String(le.direction) === 'CREDIT' ? Math.round(Number(le.amount)) : -Math.round(Number(le.amount));
        }
      }

      // Note: For loans, DISBURSEMENT (DEBIT from treasury -> increases borrower principal outstanding), REPAYMENT reduces principal.
      let delta = direction === 'CREDIT' ? actualAmount : -actualAmount;
      if (bucket === 'loans') {
        delta = String(reqRow.transaction_type).includes('disbursement') ? actualAmount : -actualAmount;
      }
      const balAfter = balBefore + delta;

      const execInfo = await tx.run(
        `INSERT INTO finance_executions
         (request_id, request_code, finance_user_id, finance_user_name, actual_channel, provider, provider_tx_id, actual_amount, actual_beneficiary, execution_timestamp, evidence_key, evidence_url, notes, idempotency_key, status, failure_reason, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'EXECUTED_POSTED', '', ?, ?)`,
        [
          requestId,
          String(reqRow.request_code),
          Number(session.user_id),
          String(session.staff_name || session.identifier),
          actualChannel,
          provider || actualChannel,
          providerTxId || evidenceKey,
          actualAmount,
          actualBeneficiary || String(reqRow.member_name),
          executionTimestamp,
          evidenceKey,
          evidenceUrl,
          notes,
          idempotencyKey,
          now,
          now
        ]
      );
      const executionId = Number(execInfo.lastInsertRowid);

      const entryCode = `LED-${new Date().getUTCFullYear()}-${Date.now().toString().slice(-5)}${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
      let principalPart = 0;
      let interestPart = 0;
      let feePart = 0;
      let penaltyPart = 0;
      if (bucket === 'loans' && String(reqRow.transaction_type).includes('repayment')) {
        principalPart = Math.round(Number(b.principal_part ?? actualAmount));
        interestPart = Math.round(Number(b.interest_part ?? 0));
        feePart = Math.round(Number(b.fee_part ?? 0));
        penaltyPart = Math.round(Number(b.penalty_part ?? 0));
      }

      const ledInfo = await tx.run(
        `INSERT INTO ledger_entries
         (entry_code, request_id, execution_id, member_id, account_id, account_number, ledger_bucket, transaction_type, direction, amount, principal_part, interest_part, fee_part, penalty_part, balance_before, balance_after, is_reversal, posted_by_id, posted_by_name, posted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
        [
          entryCode,
          requestId,
          executionId,
          Number(reqRow.member_id),
          accountRow ? Number(accountRow.id) : null,
          accountRow ? String(accountRow.account_number) : String(reqRow.account_number || ''),
          bucket,
          String(reqRow.transaction_type),
          direction,
          actualAmount,
          principalPart,
          interestPart,
          feePart,
          penaltyPart,
          balBefore,
          balAfter,
          Number(session.user_id),
          String(session.staff_name || session.identifier),
          now
        ]
      );
      const ledgerEntryId = Number(ledInfo.lastInsertRowid);

      if (accountRow) {
        await tx.run('UPDATE accounts SET balance = ? WHERE id = ?', [balAfter, accountRow.id]);
      }

      // Sync legacy product & member balance tables so Client Portal / Overview stays accurate
      if (bucket === 'savings') {
        const memRow = await tx.get<{ balance: number }>('SELECT balance FROM members WHERE id = ?', [reqRow.member_id]);
        if (memRow) {
          const curMemBal = Math.round(Number(memRow.balance || 0));
          const nextMemBal = direction === 'CREDIT' ? curMemBal + actualAmount : Math.max(0, curMemBal - actualAmount);
          await tx.run('UPDATE members SET balance = ? WHERE id = ?', [nextMemBal, reqRow.member_id]);
        }
        if (direction === 'CREDIT') {
          await tx.run(
            `INSERT INTO savings (member_id, member_phone, member_name, account_type, balance, open_date, status)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              reqRow.member_id,
              reqRow.member_phone,
              String(reqRow.member_name || 'Member'),
              accountRow ? String(accountRow.product_type || 'Secure Savings') : 'Mandatory Saving',
              actualAmount,
              todayISO(),
              'Available'
            ]
          );
        } else {
          let remDebit = actualAmount;
          const availRows = await tx.all<{ id: number; balance: number }>(
            "SELECT id, balance FROM savings WHERE member_id = ? AND LOWER(COALESCE(status, 'available')) = 'available' AND balance > 0 ORDER BY id ASC",
            [reqRow.member_id]
          );
          for (const sr of availRows) {
            if (remDebit <= 0) break;
            const srBal = Math.round(Number(sr.balance || 0));
            const deduct = Math.min(srBal, remDebit);
            await tx.run('UPDATE savings SET balance = ? WHERE id = ?', [srBal - deduct, sr.id]);
            remDebit -= deduct;
          }
        }
      } else if (bucket === 'loans' && String(reqRow.transaction_type).includes('disbursement')) {
        await tx.run(
          `INSERT INTO loans (member_id, member_phone, member_name, amount, purpose, duration, interest_rate, status, request_date, return_date)
           VALUES (?, ?, ?, ?, ?, '30 days', '10%', 'active', ?, ?)`,
          [
            reqRow.member_id,
            reqRow.member_phone,
            String(reqRow.member_name || 'Member'),
            actualAmount,
            reqRow.purpose || 'Loan disbursement',
            todayISO(),
            computeLoanReturnDate(todayISO(), '30 days')
          ]
        );
      } else if (bucket === 'investments' && String(reqRow.transaction_type).includes('contribution')) {
        await tx.run(
          `INSERT INTO investments (member_id, member_phone, member_name, plan_name, amount, expected_return, duration, returns_date, status)
           VALUES (?, ?, ?, 'Investment Allocation', ?, ?, '60 Days', ?, 'active')`,
          [
            reqRow.member_id,
            reqRow.member_phone,
            String(reqRow.member_name || 'Member'),
            actualAmount,
            Math.round(actualAmount * 0.15),
            computeReturnsDate(todayISO(), '60 Days')
          ]
        );
      }

      const memberRec = await tx.get<{ national_id: string }>('SELECT national_id FROM members WHERE id = ?', [
        reqRow.member_id
      ]);
      const receiptNo = await generatePermanentReceiptNumber(tx, reqRow.service_code, reqRow.transaction_type);
      receiptNumberStr = receiptNo;
      const realAccNo = accountRow
        ? String(accountRow.account_number)
        : String(reqRow.account_number || '');
      const realRefNo = String(providerTxId || reqRow.intake_reference || reqRow.member_phone || reqRow.request_code || receiptNo);
      const rcpInfo = await tx.run(
        `INSERT INTO receipts
         (receipt_number, request_id, execution_id, ledger_entry_id, member_id, member_name, member_phone, account_number, service_name, service_code, client_national_id, transaction_type, amount, balance_before, balance_after, payment_reference, provider_tx_id, channel, provider, issued_at, issued_by_name, approved_by_name, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Success')`,
        [
          receiptNo,
          requestId,
          executionId,
          ledgerEntryId,
          Number(reqRow.member_id),
          String(reqRow.member_name),
          String(reqRow.member_phone),
          realAccNo,
          serviceName,
          resolveSigServiceCode(reqRow.service_code, reqRow.transaction_type),
          '',
          String(reqRow.transaction_type),
          actualAmount,
          balBefore,
          balAfter,
          realRefNo,
          providerTxId || evidenceKey || '',
          actualChannel,
          provider || actualChannel,
          now,
          String(session.staff_name || session.identifier),
          String(reqRow.manager_name || 'Simple Tx Policy (Operations → Finance)')
        ]
      );

      await tx.run("UPDATE transaction_requests SET status = 'Success', updated_at = ? WHERE id = ?", [
        now,
        requestId
      ]);

      await logAuditEvent(
        { id: session.user_id, name: session.staff_name, role: session.role },
        overrideReason ? 'FINANCE_EXECUTION_ADMIN_OVERRIDE' : 'FINANCE_EXECUTION_POSTED',
        'receipts',
        receiptNo,
        overrideReason,
        {
          request_code: reqRow.request_code,
          amount: actualAmount,
          channel: actualChannel,
          provider_tx_id: providerTxId || evidenceKey,
          balance_before: balBefore,
          balance_after: balAfter
        },
        tx
      );

      await tx.run(
        `INSERT INTO client_notifications (member_id, member_phone, notif_type, cycle_name, title, message, is_read)
         VALUES (?, ?, 'transaction_receipt', ?, ?, ?, 0)`,
        [
          reqRow.member_id,
          reqRow.member_phone,
          receiptNo,
          `Official Receipt ${receiptNo}`,
          `Dear ${reqRow.member_name}, your ${serviceName} (${reqRow.transaction_type.replace(/_/g, ' ')}) of UGX ${actualAmount.toLocaleString('en-US')} has been posted. Receipt: ${receiptNo}.`
        ]
      );

      executionRecord = (await tx.get<Record<string, any>>('SELECT * FROM finance_executions WHERE id = ?', [executionId])) || null;
      ledgerRecord = (await tx.get<Record<string, any>>('SELECT * FROM ledger_entries WHERE id = ?', [ledgerEntryId])) || null;
      receiptRecord = (await tx.get<Record<string, any>>('SELECT * FROM receipts WHERE id = ?', [rcpInfo.lastInsertRowid])) || null;
    });

    // Non-blocking SMS + optional WhatsApp + Web Push notifications AFTER successful posting
    let notificationDelivery: Record<string, any> = { smsStatus: 'SKIPPED', whatsappStatus: 'SKIPPED', deliveries: [] };
    try {
      const msgBody = `SHIMOGY: Dear ${reqRow.member_name}, your ${serviceName} ${reqRow.transaction_type.replace(/_/g, ' ')} of UGX ${actualAmount.toLocaleString('en-US')} has been successfully processed. Receipt: ${receiptNumberStr}. Thank you for choosing SHIMOGY.`;
      notificationDelivery = await dispatchClientMessage({
        category: 'transaction_notice',
        recipientPhone: String(reqRow.member_phone),
        recipientName: String(reqRow.member_name),
        body: msgBody,
        senderName: String(session.staff_name || 'SHIMOGY Finance'),
        approverName: String(reqRow.manager_name || ''),
        relatedReceiptNumber: receiptNumberStr,
        isTransactional: true,
        includeWhatsappFallback: Boolean(b.include_whatsapp),
        simulateWhatsappFailure: Boolean(b.simulate_whatsapp_failure),
        simulateSmsFailure: Boolean(b.simulate_sms_failure)
      });
    } catch (commErr) {
      console.warn('Non-blocking post-receipt notification warning:', commErr);
    }

    void sendPushToMember(Number(reqRow.member_id), String(reqRow.member_phone || ''), {
      title: `Official Receipt ${receiptNumberStr}`,
      body: `${serviceName}: UGX ${actualAmount.toLocaleString('en-US')} posted.`,
      url: './dashboard.html',
      tag: 'rcp-' + String(receiptNumberStr || requestId),
      category: 'receipt'
    });

    res.json({
      success: true,
      idempotent: false,
      execution: executionRecord,
      ledgerEntry: ledgerRecord,
      receipt: receiptRecord,
      notificationDelivery,
      request: await db.get('SELECT * FROM transaction_requests WHERE id = ?', [requestId])
    });
  })
);

// 7. Receipts & Admin Controlled Reversals
app.get(
  '/api/staff/receipts/:receiptNumber',
  requireStaffRole('operations', 'manager', 'finance', 'admin'),
  asyncHandler(async (req, res) => {
    const rNo = String(req.params.receiptNumber || '').trim();
    const receipt = await db.get<Record<string, any>>(
      'SELECT * FROM receipts WHERE UPPER(receipt_number) = UPPER(?) LIMIT 1',
      [rNo]
    );
    if (!receipt) {
      res.status(404).json({ error: 'Official receipt not found.' });
      return;
    }
    const session = req.authSession!;
    const isOps = normalizeDepartmentKey(session.role) === 'operations';
    if (isOps) {
      const reqRow = receipt.request_id
        ? await db.get<{ created_by_id: number }>('SELECT created_by_id FROM transaction_requests WHERE id = ?', [receipt.request_id])
        : null;
      if (!reqRow || Number(reqRow.created_by_id) !== Number(session.user_id)) {
        res.status(403).json({ error: 'Operations officers may only view receipts for transactions they initiated.' });
        return;
      }
    }
    const [execution, ledger, memberInfo] = await Promise.all([
      receipt.execution_id ? db.get('SELECT * FROM finance_executions WHERE id = ?', [receipt.execution_id]) : Promise.resolve(null),
      !isOps && receipt.ledger_entry_id
        ? db.get('SELECT * FROM ledger_entries WHERE id = ?', [receipt.ledger_entry_id])
        : Promise.resolve(null),
      receipt.member_id
        ? db.get<{ national_id: string; balance: number }>('SELECT national_id, balance FROM members WHERE id = ?', [receipt.member_id])
        : Promise.resolve(null)
    ]);
    const enrichedReceipt = {
      ...receipt,
      client_national_id: String(receipt.client_national_id || memberInfo?.national_id || ''),
      balance_after:
        receipt.balance_after !== null && receipt.balance_after !== undefined
          ? Number(receipt.balance_after)
          : ledger && (ledger as any).balance_after !== undefined
            ? Number((ledger as any).balance_after)
            : Number(memberInfo?.balance || 0),
      provider_tx_id: String(receipt.provider_tx_id || (execution as any)?.provider_tx_id || receipt.payment_reference || ''),
      service_code: String(receipt.service_code || resolveSigServiceCode(receipt.service_name, receipt.transaction_type))
    };
    res.json({ receipt: enrichedReceipt, execution, ledger });
  })
);

app.post(
  '/api/staff/reversals',
  requireStaffRole('admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const requestId = parsePositiveId(b.request_id);
    const reason = String(b.reason || '').trim();
    if (!requestId || reason.length < 6) {
      res.status(400).json({ error: 'Valid posted request ID and detailed reversal reason (at least 6 characters) are required.' });
      return;
    }
    const origReq = await db.get<Record<string, any>>('SELECT * FROM transaction_requests WHERE id = ?', [requestId]);
    if (!origReq || String(origReq.status) !== 'EXECUTED_POSTED') {
      res.status(409).json({ error: 'Only EXECUTED_POSTED transactions can be reversed via controlled counter-entry.' });
      return;
    }
    const origLedger = await db.get<Record<string, any>>(
      'SELECT * FROM ledger_entries WHERE request_id = ? AND is_reversal = 0 LIMIT 1',
      [requestId]
    );
    if (!origLedger) {
      res.status(404).json({ error: 'Original ledger entry not found.' });
      return;
    }
    const existingRev = await db.get('SELECT id FROM reversals WHERE original_request_id = ?', [requestId]);
    if (existingRev) {
      res.status(409).json({ error: 'This transaction has already been reversed.' });
      return;
    }

    const session = req.authSession!;
    const now = nowTimestampISO();
    const revCode = `REV-${new Date().getUTCFullYear()}-${Date.now().toString().slice(-5)}${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
    const entryCode = `LED-REV-${Date.now().toString().slice(-6)}`;
    const counterDir = String(origLedger.direction) === 'CREDIT' ? 'DEBIT' : 'CREDIT';
    const amt = Math.round(Number(origLedger.amount || origReq.amount));
    let reversalRow: Record<string, any> | null = null;
    let counterEntryRow: Record<string, any> | null = null;

    await db.transaction(async (tx) => {
      const accountRow = origLedger.account_id
        ? await tx.get<Record<string, any>>('SELECT * FROM accounts WHERE id = ?', [origLedger.account_id])
        : null;
      const balBefore = accountRow ? Math.round(Number(accountRow.balance || 0)) : Math.round(Number(origLedger.balance_after || 0));
      let delta = counterDir === 'CREDIT' ? amt : -amt;
      if (String(origLedger.ledger_bucket) === 'loans') {
        delta = String(origLedger.transaction_type).includes('disbursement') ? -amt : amt;
      }
      const balAfter = balBefore + delta;

      const cInfo = await tx.run(
        `INSERT INTO ledger_entries
         (entry_code, request_id, execution_id, member_id, account_id, account_number, ledger_bucket, transaction_type, direction, amount, balance_before, balance_after, is_reversal, reversed_entry_id, posted_by_id, posted_by_name, posted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
        [
          entryCode,
          requestId,
          origLedger.execution_id || null,
          Number(origLedger.member_id),
          origLedger.account_id || null,
          String(origLedger.account_number || ''),
          String(origLedger.ledger_bucket),
          `${origLedger.transaction_type}_reversal`,
          counterDir,
          amt,
          balBefore,
          balAfter,
          Number(origLedger.id),
          Number(session.user_id),
          String(session.staff_name || session.identifier),
          now
        ]
      );
      const counterId = Number(cInfo.lastInsertRowid);
      if (accountRow) {
        await tx.run('UPDATE accounts SET balance = ? WHERE id = ?', [balAfter, accountRow.id]);
      }

      const origReceipt = await tx.get<{ receipt_number: string }>('SELECT receipt_number FROM receipts WHERE request_id = ?', [
        requestId
      ]);
      const rInfo = await tx.run(
        `INSERT INTO reversals
         (reversal_code, original_request_id, original_receipt_number, original_ledger_entry_id, counter_ledger_entry_id, amount, reason, requested_by_id, requested_by_name, approved_by_id, approved_by_name, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'POSTED', ?)`,
        [
          revCode,
          requestId,
          String(origReceipt?.receipt_number || ''),
          Number(origLedger.id),
          counterId,
          amt,
          reason,
          Number(session.user_id),
          String(session.staff_name || session.identifier),
          Number(session.user_id),
          String(session.staff_name || session.identifier),
          now
        ]
      );

      await tx.run("UPDATE transaction_requests SET status = 'REVERSED', updated_at = ? WHERE id = ?", [now, requestId]);
      await tx.run("UPDATE receipts SET status = 'REVERSED' WHERE request_id = ?", [requestId]);

      await logAuditEvent(
        { id: session.user_id, name: session.staff_name, role: 'admin' },
        'CONTROLLED_REVERSAL_POSTED',
        'reversals',
        revCode,
        reason,
        { original_request_code: origReq.request_code, amount: amt, counter_entry_code: entryCode },
        tx
      );

      reversalRow = (await tx.get<Record<string, any>>('SELECT * FROM reversals WHERE id = ?', [rInfo.lastInsertRowid])) || null;
      counterEntryRow = (await tx.get<Record<string, any>>('SELECT * FROM ledger_entries WHERE id = ?', [counterId])) || null;
    });

    res.json({ success: true, reversal: reversalRow, counterEntry: counterEntryRow });
  })
);

// 7b. Operations Verified Client Support Lookup (Phone OR SIG/SHM Account Number -> Balance + Accounts + Last Tx)
app.get(
  '/api/staff/ops/client-lookup',
  requireStaffRole('operations', 'manager', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const rawQuery = String(req.query.q || req.query.account || req.query.account_number || req.query.phone || '').trim();
    const rawAccQuery = String(req.query.account || req.query.account_number || '').trim();
    const looksLikeAcc = /^S(?:IG|HM)-/i.test(rawQuery) || Boolean(rawAccQuery);
    const normPhone = normalizePhone(rawQuery);

    if (!rawQuery || (!looksLikeAcc && normPhone.replace(/\D/g, '').length < 9 && rawQuery.length < 6)) {
      res.status(400).json({ error: 'Enter a registered Phone Number or SHIMOGY Account Number (e.g. SIG-0202-0001-0001).' });
      return;
    }

    let member: Record<string, any> | undefined;
    if (looksLikeAcc) {
      const accMatch = await db.get<Record<string, any>>(
        'SELECT member_id FROM accounts WHERE UPPER(account_number) = UPPER(?) LIMIT 1',
        [rawAccQuery || rawQuery]
      );
      if (accMatch && accMatch.member_id) {
        member = await db.get<Record<string, any>>(
          'SELECT id, name, phone, balance, status FROM members WHERE id = ? LIMIT 1',
          [accMatch.member_id]
        );
      }
    }
    if (!member && normPhone.replace(/\D/g, '').length >= 9) {
      member = await db.get<Record<string, any>>(
        'SELECT id, name, phone, balance, status FROM members WHERE phone = ? OR phone = ? LIMIT 1',
        [normPhone, rawQuery]
      );
    }

    if (!member) {
      res.status(404).json({
        verified: false,
        error: 'No client record matched that Phone Number or Account Number.'
      });
      return;
    }

    const [clientAccounts, latestLedger, latestReceipt, latestTxReq] = await Promise.all([
      db.all<Record<string, any>>(
        'SELECT id, account_number, product_type, status, balance FROM accounts WHERE member_id = ? ORDER BY id DESC',
        [member.id]
      ),
      db.get<Record<string, any>>(
        'SELECT entry_code, transaction_type, direction, amount, posted_at, ledger_bucket FROM ledger_entries WHERE member_id = ? ORDER BY id DESC LIMIT 1',
        [member.id]
      ),
      db.get<Record<string, any>>(
        'SELECT receipt_number, transaction_type, amount, issued_at, service_name FROM receipts WHERE member_id = ? ORDER BY id DESC LIMIT 1',
        [member.id]
      ),
      db.get<Record<string, any>>(
        'SELECT request_code, transaction_type, amount, status, created_at, service_code FROM transaction_requests WHERE member_id = ? ORDER BY id DESC LIMIT 1',
        [member.id]
      )
    ]);

    let lastTransaction: Record<string, any> | null = null;
    if (latestReceipt) {
      lastTransaction = {
        type: String(latestReceipt.transaction_type || '').replace(/_/g, ' '),
        amount: Math.round(Number(latestReceipt.amount || 0)),
        number: String(latestReceipt.receipt_number || ''),
        service: String(latestReceipt.service_name || ''),
        date: String(latestReceipt.issued_at || ''),
        status: 'EXECUTED_POSTED'
      };
    } else if (latestLedger) {
      lastTransaction = {
        type: String(latestLedger.transaction_type || '').replace(/_/g, ' '),
        amount: Math.round(Number(latestLedger.amount || 0)),
        number: String(latestLedger.entry_code || ''),
        service: String(latestLedger.ledger_bucket || ''),
        date: String(latestLedger.posted_at || ''),
        status: String(latestLedger.direction || '')
      };
    } else if (latestTxReq) {
      lastTransaction = {
        type: String(latestTxReq.transaction_type || '').replace(/_/g, ' '),
        amount: Math.round(Number(latestTxReq.amount || 0)),
        number: String(latestTxReq.request_code || ''),
        service: String(latestTxReq.service_code || ''),
        date: String(latestTxReq.created_at || ''),
        status: String(latestTxReq.status || '')
      };
    }

    res.json({
      verified: true,
      member: {
        id: Number(member.id),
        name: String(member.name || 'Client'),
        phone: String(member.phone || ''),
        status: String(member.status || 'active'),
        balance: Math.round(Number(member.balance || 0))
      },
      accounts: clientAccounts.map((a) => ({
        id: Number(a.id),
        account_number: String(a.account_number || ''),
        product_type: String(a.product_type || ''),
        status: String(a.status || 'ACTIVE')
      })),
      member_id: Number(member.id),
      member_name: String(member.name || 'Client'),
      member_phone: String(member.phone || ''),
      status: String(member.status || 'active'),
      balance: Math.round(Number(member.balance || 0)),
      last_transaction: lastTransaction
    });
  })
);

// 7c. Manager Full Client Details Search by Account Number (SIG-XXXX-XXXX-XXXX)
app.get(
  '/api/staff/manager/client-by-account',
  requireStaffRole('manager', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const rawAcc = String(req.query.account || req.query.account_number || '').trim();
    if (rawAcc.length < 3) {
      res.status(400).json({ error: 'Enter a valid SHIMOGY Account Number (e.g. SIG-0202-0001-0001).' });
      return;
    }
    const account = await db.get<Record<string, any>>(
      'SELECT * FROM accounts WHERE UPPER(account_number) = UPPER(?) LIMIT 1',
      [rawAcc]
    );
    if (!account) {
      res.status(404).json({ error: `No client account found with Account Number "${rawAcc}".` });
      return;
    }
    const member = await db.get<Record<string, any>>('SELECT * FROM members WHERE id = ?', [account.member_id]);
    if (!member) {
      res.status(404).json({ error: 'Linked member profile not found.' });
      return;
    }
    const phone = String(member.phone || '');
    const normPhone = normalizePhone(phone);
    const [
      accounts,
      savings,
      investments,
      loans,
      memberCycles,
      transactionRequests,
      receipts,
      advisoryEnquiries,
      appointments
    ] = await Promise.all([
      db.all('SELECT * FROM accounts WHERE member_id = ? ORDER BY id DESC', [member.id]),
      db.all('SELECT * FROM savings WHERE member_id = ? OR member_phone = ? ORDER BY id DESC', [member.id, normPhone]),
      db.all('SELECT * FROM investments WHERE member_id = ? OR member_phone = ? ORDER BY id DESC', [member.id, normPhone]),
      db.all('SELECT * FROM loans WHERE member_id = ? OR member_phone = ? ORDER BY id DESC', [member.id, normPhone]),
      db.all('SELECT * FROM member_cycles WHERE member_id = ? OR member_phone = ? ORDER BY id DESC', [member.id, normPhone]),
      db.all('SELECT * FROM transaction_requests WHERE member_id = ? ORDER BY id DESC LIMIT 40', [member.id]),
      db.all('SELECT * FROM receipts WHERE member_id = ? ORDER BY id DESC LIMIT 40', [member.id]),
      db.all('SELECT * FROM advisory_enquiries WHERE applicant_phone = ? ORDER BY id DESC LIMIT 20', [normPhone]),
      db.all('SELECT * FROM scheduled_appointments WHERE member_id = ? OR client_phone = ? ORDER BY id DESC LIMIT 20', [
        member.id,
        normPhone
      ])
    ]);
    res.json({
      matchedAccount: account,
      member: sanitizeMember(member),
      accounts,
      savings,
      investments,
      loans,
      cycles: memberCycles,
      memberCycles,
      transaction_requests: transactionRequests,
      transactionRequests,
      receipts,
      advisoryEnquiries,
      appointments
    });
  })
);

// 7d. MD/Admin Governance Limits (Finance Simple Tx Limit & Manager Expense Limit)
app.put(
  '/api/staff/limits',
  requireStaffRole('md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const current = await getGovernanceLimits();
    const nextSimple =
      b.finance_simple_tx_limit !== undefined
        ? Math.max(0, Math.round(Number(b.finance_simple_tx_limit)))
        : current.finance_simple_tx_limit;
    const nextExpense =
      b.manager_expense_limit !== undefined
        ? Math.max(0, Math.round(Number(b.manager_expense_limit)))
        : current.manager_expense_limit;

    await db.transaction(async (tx) => {
      await tx.run(
        "INSERT INTO site_settings (key, value) VALUES ('finance_simple_tx_limit', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [String(nextSimple)]
      );
      await tx.run(
        "INSERT INTO site_settings (key, value) VALUES ('manager_expense_limit', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [String(nextExpense)]
      );
    });
    await logAuditEvent(
      { id: req.authSession!.user_id, name: req.authSession!.staff_name, role: req.authSession!.role },
      'GOVERNANCE_LIMITS_UPDATED',
      'site_settings',
      'limits',
      '',
      { finance_simple_tx_limit: nextSimple, manager_expense_limit: nextExpense }
    );
    res.json({
      success: true,
      opsLimits: { finance_simple_tx_limit: nextSimple, manager_expense_limit: nextExpense }
    });
  })
);

// 7e. Scheduled Advisory & Consultation Appointments (Ops schedules; Manager/MD edits & confirms)
app.get(
  '/api/staff/appointments',
  requireStaffRole('operations', 'manager', 'md_board', 'admin'),
  asyncHandler(async (_req, res) => {
    const appointments = await db.all('SELECT * FROM scheduled_appointments ORDER BY scheduled_for ASC, id DESC LIMIT 150');
    res.json({ appointments });
  })
);

app.post(
  '/api/staff/appointments',
  requireStaffRole('operations', 'manager', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const clientName = String(b.client_name || '').trim().slice(0, 140);
    const clientPhone = normalizePhone(String(b.client_phone || ''));
    const topic = String(b.topic || b.consultation_topic || '').trim().slice(0, 220);
    const scheduledForRaw = String(b.scheduled_for || '').trim();
    if (!clientName || !clientPhone || !topic || !scheduledForRaw) {
      res.status(400).json({ error: 'Client name, phone, consultation topic, and scheduled date/time are required.' });
      return;
    }
    const parsedTime = Date.parse(scheduledForRaw);
    if (!Number.isFinite(parsedTime)) {
      res.status(400).json({ error: 'Enter a valid scheduled date and time.' });
      return;
    }
    const member = await db.get<{ id: number }>('SELECT id FROM members WHERE phone = ? LIMIT 1', [clientPhone]);
    const session = req.authSession!;
    const now = nowTimestampISO();
    const code = `APT-${new Date().getUTCFullYear()}-${Date.now().toString().slice(-4)}${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
    const serviceTeam = deriveServiceTeam('advisory', 'advisory', b.service_team || 'advisory');
    const info = await db.run(
      `INSERT INTO scheduled_appointments
       (appointment_code, member_id, client_name, client_phone, service_team, consultation_type, topic, scheduled_for, ops_notes, status, created_by_id, created_by_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'SCHEDULED', ?, ?, ?, ?)`,
      [
        code,
        member ? Number(member.id) : null,
        clientName,
        clientPhone,
        serviceTeam,
        String(b.consultation_type || 'Advisory Consultation').trim().slice(0, 80),
        topic,
        new Date(parsedTime).toISOString(),
        String(b.ops_notes || b.notes || '').trim().slice(0, 500),
        Number(session.user_id),
        String(session.staff_name || session.identifier),
        now,
        now
      ]
    );
    await logAuditEvent(
      { id: session.user_id, name: session.staff_name, role: session.role },
      'APPOINTMENT_SCHEDULED',
      'scheduled_appointments',
      code,
      '',
      { scheduled_for: new Date(parsedTime).toISOString(), service_team: serviceTeam }
    );
    const appointment = await db.get('SELECT * FROM scheduled_appointments WHERE id = ?', [info.lastInsertRowid]);
    res.status(201).json({ appointment });
  })
);

app.put(
  '/api/staff/appointments/:id',
  requireStaffRole('operations', 'manager', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid appointment ID.' });
      return;
    }
    const session = req.authSession!;
    const dept = normalizeDepartmentKey(session.role);
    if (dept === 'operations') {
      res.status(403).json({
        error: 'Access denied: Operations cannot modify or confirm Manager adjustments on scheduled appointments.'
      });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM scheduled_appointments WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }
    const b = req.body || {};
    let nextScheduledFor = String(existing.scheduled_for);
    if (b.scheduled_for) {
      const parsed = Date.parse(String(b.scheduled_for));
      if (!Number.isFinite(parsed)) {
        res.status(400).json({ error: 'Invalid rescheduled date/time.' });
        return;
      }
      nextScheduledFor = new Date(parsed).toISOString();
    }
    const allowedStatuses = new Set(['SCHEDULED', 'CONFIRMED', 'RESCHEDULED', 'COMPLETED', 'CANCELLED']);
    const nextStatusRaw = String(b.status || (b.confirm ? 'CONFIRMED' : existing.status)).trim().toUpperCase();
    const nextStatus = allowedStatuses.has(nextStatusRaw) ? nextStatusRaw : String(existing.status);
    const now = nowTimestampISO();
    const actorName = String(session.staff_name || session.identifier);
    const confirmedAt = nextStatus === 'CONFIRMED' ? String(existing.confirmed_at || now) : String(existing.confirmed_at || '');
    const confirmedBy = nextStatus === 'CONFIRMED' ? String(existing.confirmed_by_name || actorName) : String(existing.confirmed_by_name || '');

    await db.run(
      `UPDATE scheduled_appointments
       SET scheduled_for = ?, topic = ?, service_team = ?, manager_notes = ?, status = ?, confirmed_by_name = ?, confirmed_at = ?, manager_edited_by = ?, manager_edited_at = ?, updated_at = ?
       WHERE id = ?`,
      [
        nextScheduledFor,
        String(b.topic ?? existing.topic).trim().slice(0, 220),
        deriveServiceTeam('advisory', 'advisory', b.service_team ?? existing.service_team),
        String(b.manager_notes ?? existing.manager_notes ?? '').trim().slice(0, 500),
        nextStatus,
        confirmedBy,
        confirmedAt,
        actorName,
        now,
        now,
        id
      ]
    );
    await logAuditEvent(
      { id: session.user_id, name: actorName, role: session.role },
      'APPOINTMENT_UPDATED_BY_MANAGER',
      'scheduled_appointments',
      String(existing.appointment_code),
      String(b.manager_notes || ''),
      { status: nextStatus, scheduled_for: nextScheduledFor }
    );
    const appointment = await db.get('SELECT * FROM scheduled_appointments WHERE id = ?', [id]);
    res.json({ appointment });
  })
);

// 7f. Finance Internal Accounts & Company Expenses
app.get(
  '/api/staff/internal-expenses',
  requireStaffRole('finance', 'manager', 'md_board', 'admin'),
  asyncHandler(async (_req, res) => {
    const [expenses, limits] = await Promise.all([
      db.all('SELECT * FROM internal_expenses ORDER BY id DESC LIMIT 200'),
      getGovernanceLimits()
    ]);
    res.json({ expenses, manager_expense_limit: limits.manager_expense_limit });
  })
);

app.post(
  '/api/staff/internal-expenses',
  requireStaffRole('finance', 'manager', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const category = String(b.category || '').trim();
    if (!(INTERNAL_EXPENSE_CATEGORIES as readonly string[]).includes(category)) {
      res.status(400).json({
        error: `Category must be one of: ${INTERNAL_EXPENSE_CATEGORIES.join(', ')}.`
      });
      return;
    }
    const scope = String(b.accounting_scope || b.account_scope || 'DEPARTMENT').trim().toUpperCase() === 'STAFF' ? 'STAFF' : 'DEPARTMENT';
    const departmentName = String(b.department_name || b.department || '').trim().slice(0, 80);
    const staffCode = String(b.staff_code || '').trim().slice(0, 48);
    const staffName = String(b.staff_name || '').trim().slice(0, 120);
    const amountNum = toNonNegativeNumber(b.amount);
    const currencyRaw = String(b.currency || 'UGX').trim().toUpperCase();
    const currency = ['UGX', 'USD', 'KES', 'EUR'].includes(currencyRaw) ? currencyRaw : 'UGX';
    const expenseDate = String(b.expense_date || b.tx_date || todayISO()).trim().slice(0, 32);
    const reason = String(b.reason || '').trim().slice(0, 500);

    if (!amountNum || amountNum <= 0) {
      res.status(400).json({ error: 'Positive amount is required.' });
      return;
    }
    if (!reason || reason.length < 3) {
      res.status(400).json({ error: 'A clear reason for the internal transaction is required.' });
      return;
    }
    if (scope === 'STAFF' && !staffCode && !staffName) {
      res.status(400).json({ error: 'Staff name or Staff Code is required when accounting to a staff member.' });
      return;
    }
    if (scope === 'DEPARTMENT' && !departmentName) {
      res.status(400).json({ error: 'Department is required when accounting to a department.' });
      return;
    }

    const { manager_expense_limit: managerLimit } = await getGovernanceLimits();
    const exceedsManagerLimit = currency === 'UGX' ? amountNum > managerLimit : true;
    const status = exceedsManagerLimit ? 'PENDING_MD_APPROVAL' : 'PENDING_MANAGER';
    const session = req.authSession!;
    const now = nowTimestampISO();
    const code = `ACC-INT-${new Date().getUTCFullYear()}-${Date.now().toString().slice(-4)}${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
    const staffIdNum = parsePositiveId(b.staff_id) || null;
    const actorStr = String(session.staff_name || session.identifier);

    const info = await db.run(
      `INSERT INTO internal_expenses
       (expense_code, category, accounting_scope, department, department_name, staff_id, staff_code, staff_name, amount, currency, expense_date, reason, creator_id, creator_name, created_by_id, created_by_name, status, requires_md_approval, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        code,
        category,
        scope,
        departmentName || 'operations',
        departmentName,
        staffIdNum,
        staffCode,
        staffName,
        amountNum,
        currency,
        expenseDate,
        reason,
        Number(session.user_id),
        actorStr,
        Number(session.user_id),
        actorStr,
        status,
        exceedsManagerLimit ? 1 : 0,
        now,
        now
      ]
    );
    await logAuditEvent(
      { id: session.user_id, name: session.staff_name, role: session.role },
      'INTERNAL_EXPENSE_CREATED',
      'internal_expenses',
      code,
      reason,
      { category, amount: amountNum, currency, status, requires_md_approval: exceedsManagerLimit }
    );
    const expense = await db.get('SELECT * FROM internal_expenses WHERE id = ?', [info.lastInsertRowid]);
    res.status(201).json({ expense });
  })
);

app.post(
  '/api/staff/internal-expenses/:id/approve',
  requireStaffRole('manager', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid internal expense ID.' });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM internal_expenses WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Internal expense record not found.' });
      return;
    }
    if (!['PENDING_MANAGER', 'PENDING_MD_APPROVAL'].includes(String(existing.status))) {
      res.status(409).json({ error: `Expense is already in status "${existing.status}".` });
      return;
    }
    const b = req.body || {};
    const decision = String(b.decision || 'approve').trim().toLowerCase();
    const reason = String(b.reason || '').trim().slice(0, 400);
    if (!['approve', 'reject'].includes(decision)) {
      res.status(400).json({ error: 'Decision must be approve or reject.' });
      return;
    }

    const session = req.authSession!;
    const dept = normalizeDepartmentKey(session.role);
    const { manager_expense_limit: managerLimit } = await getGovernanceLimits();
    const needsMd = Number(existing.requires_md_approval || 0) === 1 || (String(existing.currency || 'UGX') === 'UGX' ? Number(existing.amount) > managerLimit : true);

    if (dept === 'manager' && needsMd && decision === 'approve') {
      res.status(403).json({
        error: `Amount ${existing.currency} ${Number(existing.amount).toLocaleString('en-US')} exceeds Manager expense limit (UGX ${managerLimit.toLocaleString('en-US')}). MD / Board must approve first.`
      });
      return;
    }

    const nextStatus = decision === 'approve' ? 'APPROVED' : 'REJECTED';
    const now = nowTimestampISO();
    const actorName = String(session.staff_name || session.identifier);
    await db.run(
      `UPDATE internal_expenses
       SET status = ?, approver_id = ?, approver_name = ?, approver_role = ?, decision_reason = ?, approved_at = ?, updated_at = ?
       WHERE id = ?`,
      [
        nextStatus,
        Number(session.user_id),
        actorName,
        String(session.role),
        reason || (decision === 'approve' ? 'Approved' : 'Rejected'),
        now,
        now,
        id
      ]
    );
    await logAuditEvent(
      { id: session.user_id, name: actorName, role: session.role },
      `INTERNAL_EXPENSE_${decision.toUpperCase()}`,
      'internal_expenses',
      String(existing.expense_code),
      reason,
      { amount: Number(existing.amount), currency: existing.currency }
    );
    const expense = await db.get('SELECT * FROM internal_expenses WHERE id = ?', [id]);
    res.json({ expense });
  })
);

app.post(
  '/api/staff/internal-expenses/:id/post',
  requireStaffRole('finance', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid internal expense ID.' });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM internal_expenses WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Internal expense record not found.' });
      return;
    }
    if (String(existing.status) !== 'APPROVED') {
      res.status(409).json({
        error: `Cannot post "${existing.expense_code}" while status is "${existing.status}". Required approval must be completed first.`
      });
      return;
    }
    const now = nowTimestampISO();
    await db.run("UPDATE internal_expenses SET status = 'POSTED', posted_at = ?, updated_at = ? WHERE id = ?", [
      now,
      now,
      id
    ]);
    await logAuditEvent(
      { id: req.authSession!.user_id, name: req.authSession!.staff_name, role: req.authSession!.role },
      'INTERNAL_EXPENSE_POSTED',
      'internal_expenses',
      String(existing.expense_code),
      '',
      { amount: Number(existing.amount), currency: existing.currency }
    );
    const expense = await db.get('SELECT * FROM internal_expenses WHERE id = ?', [id]);
    res.json({ expense });
  })
);

// 7g. Manager Staff Duties & Follow-Up Tasks
app.get(
  '/api/staff/tasks',
  requireStaffRole(),
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    const dept = normalizeDepartmentKey(session.role);
    const rows = await db.all<Record<string, any>>('SELECT * FROM staff_tasks ORDER BY id DESC LIMIT 150');
    const tasks =
      dept === 'manager' || isMdOrAdmin(session.role)
        ? rows
        : rows.filter(
            (r) =>
              Number(r.assigned_to_id || 0) === Number(session.user_id) ||
              normalizeDepartmentKey(String(r.assigned_department || '')) === dept
          );
    res.json({ tasks });
  })
);

app.post(
  '/api/staff/tasks',
  requireStaffRole('manager', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const title = String(b.title || '').trim().slice(0, 180);
    if (!title) {
      res.status(400).json({ error: 'Duty title is required.' });
      return;
    }
    const assignedId = parsePositiveId(b.assigned_to_id) || null;
    let assignedName = String(b.assigned_to_name || '').trim().slice(0, 120);
    let assignedDept = String(b.assigned_department || '').trim().toLowerCase();
    let assignedTeam = String(b.service_team || '').trim().toLowerCase();
    if (assignedId) {
      const staff = await db.get<{ name: string; role: string; service_team: string }>(
        'SELECT name, role, service_team FROM admin_users WHERE id = ?',
        [assignedId]
      );
      if (staff) {
        assignedName = assignedName || String(staff.name);
        assignedDept = assignedDept || normalizeDepartmentKey(String(staff.role));
        assignedTeam = assignedTeam || String(staff.service_team || '');
      }
    }
    const session = req.authSession!;
    const now = nowTimestampISO();
    const code = `TSK-${new Date().getUTCFullYear()}-${Date.now().toString().slice(-4)}${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
    const taskDetails = String(b.details || b.description || '').trim().slice(0, 600);
    const taskAssignee = assignedName || 'Department Team';
    const taskDept = assignedDept || 'operations';
    const taskPrio = ['LOW', 'NORMAL', 'HIGH', 'URGENT'].includes(String(b.priority || 'NORMAL').toUpperCase())
      ? String(b.priority || 'NORMAL').toUpperCase()
      : 'NORMAL';
    const actorTaskName = String(session.staff_name || session.identifier);
    const info = await db.run(
      `INSERT INTO staff_tasks
       (task_code, title, description, details, department, assigned_department, service_team, assigned_staff_id, assigned_staff_name, assigned_to_id, assigned_to_name, assigned_by_id, assigned_by_name, created_by_id, created_by_name, priority, due_date, status, follow_up_notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?)`,
      [
        code,
        title,
        taskDetails,
        taskDetails,
        taskDept,
        taskDept,
        assignedTeam,
        assignedId,
        taskAssignee,
        assignedId,
        taskAssignee,
        Number(session.user_id),
        actorTaskName,
        Number(session.user_id),
        actorTaskName,
        taskPrio,
        String(b.due_date || '').trim().slice(0, 32),
        String(b.follow_up_notes || '').trim().slice(0, 500),
        now,
        now
      ]
    );
    await logAuditEvent(
      { id: session.user_id, name: session.staff_name, role: session.role },
      'STAFF_TASK_ASSIGNED',
      'staff_tasks',
      code,
      '',
      { assigned_to_name: assignedName, assigned_department: assignedDept }
    );
    const task = await db.get('SELECT * FROM staff_tasks WHERE id = ?', [info.lastInsertRowid]);
    res.status(201).json({ task });
  })
);

app.put(
  '/api/staff/tasks/:id',
  requireStaffRole(),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid task ID.' });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM staff_tasks WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    const session = req.authSession!;
    const dept = normalizeDepartmentKey(session.role);
    const isManagerOrMd = dept === 'manager' || isMdOrAdmin(session.role);
    const isAssignee =
      Number(existing.assigned_to_id || 0) === Number(session.user_id) ||
      normalizeDepartmentKey(String(existing.assigned_department || '')) === dept;
    if (!isManagerOrMd && !isAssignee) {
      res.status(403).json({ error: 'Access denied to update this task.' });
      return;
    }
    const b = req.body || {};
    const validStatuses = new Set(['OPEN', 'IN_PROGRESS', 'FOLLOW_UP', 'DONE']);
    const nextStatusRaw = String(b.status ?? existing.status).trim().toUpperCase();
    const nextStatus = validStatuses.has(nextStatusRaw) ? nextStatusRaw : String(existing.status);
    const now = nowTimestampISO();

    await db.run(
      `UPDATE staff_tasks
       SET title = ?, details = ?, status = ?, follow_up_notes = ?, due_date = ?, priority = ?, updated_at = ?
       WHERE id = ?`,
      [
        isManagerOrMd ? String(b.title ?? existing.title).trim().slice(0, 180) : String(existing.title),
        isManagerOrMd ? String(b.details ?? existing.details).trim().slice(0, 600) : String(existing.details),
        nextStatus,
        String(b.follow_up_notes ?? existing.follow_up_notes ?? '').trim().slice(0, 500),
        isManagerOrMd ? String(b.due_date ?? existing.due_date).trim().slice(0, 32) : String(existing.due_date),
        isManagerOrMd ? String(b.priority ?? existing.priority).trim().toUpperCase() : String(existing.priority),
        now,
        id
      ]
    );
    const task = await db.get('SELECT * FROM staff_tasks WHERE id = ?', [id]);
    res.json({ task });
  })
);

// 8. Business Consultation & Business Partnership Advisory Pipeline
app.put(
  '/api/staff/enquiries/:id',
  requireStaffRole('operations', 'manager', 'admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid advisory enquiry ID.' });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM advisory_enquiries WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Advisory enquiry not found.' });
      return;
    }
    const b = req.body || {};
    const status = String(b.status ?? existing.status).trim().toUpperCase();
    const assignedId = b.assigned_staff_id !== undefined ? parsePositiveId(b.assigned_staff_id) : existing.assigned_staff_id;
    let assignedName = String(b.assigned_staff_name ?? existing.assigned_staff_name).trim();
    if (assignedId && !b.assigned_staff_name) {
      const staff = await db.get<{ name: string }>('SELECT name FROM admin_users WHERE id = ?', [assignedId]);
      if (staff) assignedName = staff.name;
    }
    const feeReqId = b.fee_request_id !== undefined ? parsePositiveId(b.fee_request_id) : existing.fee_request_id;
    const notes = String(b.notes ?? existing.notes).trim().slice(0, 1000);

    await db.run(
      `UPDATE advisory_enquiries SET status = ?, assigned_staff_id = ?, assigned_staff_name = ?, fee_request_id = ?, notes = ?, updated_at = ? WHERE id = ?`,
      [status, assignedId || null, assignedName, feeReqId || null, notes, nowTimestampISO(), id]
    );
    await logAuditEvent(
      { id: req.authSession!.user_id, name: req.authSession!.staff_name, role: req.authSession!.role },
      'ADVISORY_ENQUIRY_UPDATED',
      'advisory_enquiries',
      String(existing.enquiry_code),
      '',
      { status, assigned_staff_name: assignedName, balance_impact: 0 }
    );
    const updated = await db.get('SELECT * FROM advisory_enquiries WHERE id = ?', [id]);
    res.json({ enquiry: updated, balance_impact: 0 });
  })
);

// 9. Central SMS & WhatsApp Client Communications Module
app.post(
  '/api/staff/comms/consent',
  requireStaffRole('operations', 'manager', 'admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const phone = normalizePhone(String(b.phone || ''));
    if (!phone) {
      res.status(400).json({ error: 'Valid phone number is required.' });
      return;
    }
    const member = await db.get<{ id: number; name: string }>('SELECT id, name FROM members WHERE phone = ?', [phone]);
    const now = nowTimestampISO();
    await db.run(
      `INSERT INTO communications_consent (phone, member_id, member_name, sms_opt_in, whatsapp_opt_in, promotional_opt_in, preferred_channel, opted_out, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(phone) DO UPDATE SET
         member_id = COALESCE(excluded.member_id, communications_consent.member_id),
         member_name = CASE WHEN excluded.member_name <> '' THEN excluded.member_name ELSE communications_consent.member_name END,
         sms_opt_in = excluded.sms_opt_in,
         whatsapp_opt_in = excluded.whatsapp_opt_in,
         promotional_opt_in = excluded.promotional_opt_in,
         preferred_channel = excluded.preferred_channel,
         opted_out = excluded.opted_out,
         updated_at = excluded.updated_at`,
      [
        phone,
        member ? Number(member.id) : null,
        String(b.member_name || member?.name || ''),
        b.sms_opt_in === false || b.sms_opt_in === 0 ? 0 : 1,
        b.whatsapp_opt_in ? 1 : 0,
        b.promotional_opt_in === false || b.promotional_opt_in === 0 ? 0 : 1,
        String(b.preferred_channel || 'SMS').toUpperCase() === 'WHATSAPP' ? 'WHATSAPP' : 'SMS',
        b.opted_out ? 1 : 0,
        now
      ]
    );
    await logAuditEvent(
      { id: req.authSession!.user_id, name: req.authSession!.staff_name, role: req.authSession!.role },
      'COMMS_CONSENT_UPDATED',
      'communications_consent',
      phone
    );
    const consent = await db.get('SELECT * FROM communications_consent WHERE phone = ?', [phone]);
    res.json({ consent });
  })
);

app.post(
  '/api/staff/comms/templates',
  requireStaffRole('admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const title = String(b.title || '').trim().slice(0, 120);
    const category = String(b.category || 'company_announcement').trim();
    const channel = String(b.channel || 'SMS').toUpperCase();
    const body = String(b.body || '').trim().slice(0, 600);
    if (!title || !body) {
      res.status(400).json({ error: 'Template title and message body are required.' });
      return;
    }
    const credErr = containsCredentialLeak(body);
    if (credErr) {
      res.status(400).json({ error: credErr });
      return;
    }
    const code = String(b.template_code || `TPL-${Date.now().toString(36).toUpperCase()}`).trim().toUpperCase();
    const info = await db.run(
      `INSERT INTO message_templates (template_code, version, title, category, channel, body, is_active, created_at)
       VALUES (?, 1, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(template_code) DO UPDATE SET
         version = message_templates.version + 1,
         title = excluded.title,
         category = excluded.category,
         channel = excluded.channel,
         body = excluded.body`,
      [code, title, category, channel, body, nowTimestampISO()]
    );
    await logAuditEvent(
      { id: req.authSession!.user_id, name: req.authSession!.staff_name, role: 'admin' },
      'MESSAGE_TEMPLATE_SAVED',
      'message_templates',
      code
    );
    const row = await db.get('SELECT * FROM message_templates WHERE template_code = ?', [code]);
    res.status(201).json({ id: info.lastInsertRowid, template: row });
  })
);

app.post(
  '/api/staff/comms/send-single',
  requireStaffRole('operations', 'manager', 'finance', 'admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const phone = normalizePhone(String(b.recipient_phone || ''));
    const body = String(b.body || '').trim();
    const category = String(b.category || 'payment_demand').trim();
    const channel = String(b.channel || 'SMS').toUpperCase() === 'WHATSAPP' ? 'WHATSAPP' : 'SMS';
    if (!phone || !body) {
      res.status(400).json({ error: 'Recipient phone and message body are required.' });
      return;
    }
    const credErr = containsCredentialLeak(body);
    if (credErr) {
      res.status(400).json({ error: credErr });
      return;
    }
    const member = await db.get<{ name: string }>('SELECT name FROM members WHERE phone = ?', [phone]);
    const isTransactional = ['transaction_notice', 'payment_demand', 'account_welcome'].includes(category);
    const result = await dispatchClientMessage({
      category,
      recipientPhone: phone,
      recipientName: String(b.recipient_name || member?.name || 'Member'),
      body,
      senderName: String(req.authSession!.staff_name || req.authSession!.identifier),
      forceChannel: channel,
      isTransactional
    });
    await logAuditEvent(
      { id: req.authSession!.user_id, name: req.authSession!.staff_name, role: req.authSession!.role },
      'SINGLE_MESSAGE_DISPATCHED',
      'message_deliveries',
      phone,
      '',
      { category, channel, smsStatus: result.smsStatus, whatsappStatus: result.whatsappStatus }
    );
    res.json({ success: true, ...result });
  })
);

app.post(
  '/api/staff/comms/campaigns',
  requireStaffRole('operations', 'manager', 'admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const action = String(b.action || 'create').trim().toLowerCase(); // 'create' | 'preview' | 'test_send' | 'approve' | 'execute'
    const session = req.authSession!;
    const now = nowTimestampISO();

    const resolveSegmentRecipients = async (filter: Record<string, any>) => {
      const product = String(filter.product || 'ALL').trim();
      const channel = String(filter.channel || 'SMS').toUpperCase();
      const members = await db.all<Record<string, any>>("SELECT id, name, phone, status FROM members WHERE LOWER(COALESCE(status, 'active')) = 'active'");
      const accounts = await db.all<Record<string, any>>('SELECT member_id, product_type, status FROM accounts');
      const consents = await db.all<Record<string, any>>('SELECT * FROM communications_consent');
      const consentByPhone = new Map(consents.map((c) => [normalizePhone(String(c.phone)), c]));

      const eligible: Array<{ member_id: number; name: string; phone: string }> = [];
      let excludedOptOut = 0;

      for (const m of members) {
        const ph = normalizePhone(String(m.phone || ''));
        if (!ph) continue;
        if (product && product !== 'ALL') {
          const hasProd = accounts.some(
            (a) =>
              Number(a.member_id) === Number(m.id) &&
              String(a.status || 'ACTIVE') === 'ACTIVE' &&
              String(a.product_type || '').toLowerCase().includes(product.toLowerCase())
          );
          if (!hasProd) continue;
        }
        const c = consentByPhone.get(ph);
        if (c) {
          if (Number(c.opted_out || 0) === 1 || Number(c.promotional_opt_in ?? 1) === 0) {
            excludedOptOut += 1;
            continue;
          }
          if (channel === 'WHATSAPP' && Number(c.whatsapp_opt_in || 0) === 0) {
            excludedOptOut += 1;
            continue;
          }
        } else if (channel === 'WHATSAPP') {
          excludedOptOut += 1;
          continue;
        }
        eligible.push({ member_id: Number(m.id), name: String(m.name || 'Member'), phone: ph });
      }
      return { eligible, excludedOptOut };
    };

    if (action === 'preview' || action === 'create') {
      const title = String(b.title || 'SHIMOGY Client Campaign').trim().slice(0, 140);
      const category = String(b.category || 'company_announcement').trim();
      const channel = String(b.channel || 'SMS').toUpperCase() === 'WHATSAPP' ? 'WHATSAPP' : 'SMS';
      const body = String(b.body || '').trim().slice(0, 600);
      if (!body) {
        res.status(400).json({ error: 'Campaign message body is required.' });
        return;
      }
      const sensitiveErr = containsSensitiveBulkData(body);
      if (sensitiveErr) {
        res.status(400).json({ error: sensitiveErr });
        return;
      }
      const segFilter = typeof b.segment_filter === 'object' && b.segment_filter !== null ? { ...b.segment_filter, channel } : { product: 'ALL', channel };
      const { eligible, excludedOptOut } = await resolveSegmentRecipients(segFilter);
      if (action === 'preview') {
        res.json({
          recipient_count: eligible.length,
          excluded_opt_out: excludedOptOut,
          sample_recipients: eligible.slice(0, 5),
          safe_for_bulk: true
        });
        return;
      }

      const code = `CMP-${new Date().getUTCFullYear()}-${Date.now().toString().slice(-4)}${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
      const info = await db.run(
        `INSERT INTO message_campaigns
         (campaign_code, title, category, channel, template_id, body, segment_filter_json, recipient_count, status, created_by_id, created_by_name, scheduled_at, rate_limit_per_min, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL', ?, ?, ?, ?, ?)`,
        [
          code,
          title,
          category,
          channel,
          parsePositiveId(b.template_id) || null,
          body,
          JSON.stringify(segFilter),
          eligible.length,
          Number(session.user_id),
          String(session.staff_name || session.identifier),
          String(b.scheduled_at || ''),
          Math.max(10, Math.min(200, Math.round(Number(b.rate_limit_per_min || 60)))),
          now
        ]
      );
      await logAuditEvent(
        { id: session.user_id, name: session.staff_name, role: session.role },
        'CAMPAIGN_CREATED',
        'message_campaigns',
        code,
        '',
        { recipient_count: eligible.length, excluded_opt_out: excludedOptOut }
      );
      const campaign = await db.get('SELECT * FROM message_campaigns WHERE id = ?', [info.lastInsertRowid]);
      res.status(201).json({ campaign, excluded_opt_out: excludedOptOut });
      return;
    }

    const campaignId = parsePositiveId(b.campaign_id);
    if (!campaignId) {
      res.status(400).json({ error: 'Valid campaign ID is required.' });
      return;
    }
    const camp = await db.get<Record<string, any>>('SELECT * FROM message_campaigns WHERE id = ?', [campaignId]);
    if (!camp) {
      res.status(404).json({ error: 'Campaign not found.' });
      return;
    }

    if (action === 'test_send') {
      const testPhone = normalizePhone(String(b.test_phone || ''));
      if (!testPhone) {
        res.status(400).json({ error: 'Enter a valid test phone number.' });
        return;
      }
      const resTest = await dispatchClientMessage({
        category: String(camp.category),
        recipientPhone: testPhone,
        recipientName: 'Campaign Test Recipient',
        body: `[TEST] ${camp.body}`,
        senderName: String(session.staff_name || session.identifier),
        forceChannel: String(camp.channel) === 'WHATSAPP' ? 'WHATSAPP' : 'SMS',
        isTransactional: true
      });
      await db.run('UPDATE message_campaigns SET test_sent_at = ? WHERE id = ?', [now, campaignId]);
      res.json({ success: true, testDelivery: resTest });
      return;
    }

    if (action === 'approve') {
      if (String(session.role) !== 'manager' && !isMdOrAdmin(session.role)) {
        res.status(403).json({ error: 'Only Manager or MD/Admin can approve bulk campaigns.' });
        return;
      }
      await db.run(
        `UPDATE message_campaigns SET status = 'APPROVED', approved_by_id = ?, approved_by_name = ? WHERE id = ?`,
        [Number(session.user_id), String(session.staff_name || session.identifier), campaignId]
      );
      await logAuditEvent(
        { id: session.user_id, name: session.staff_name, role: session.role },
        'CAMPAIGN_APPROVED',
        'message_campaigns',
        String(camp.campaign_code)
      );
      res.json({ campaign: await db.get('SELECT * FROM message_campaigns WHERE id = ?', [campaignId]) });
      return;
    }

    if (action === 'execute') {
      if (String(session.role) !== 'manager' && !isMdOrAdmin(session.role)) {
        res.status(403).json({ error: 'Only Manager or MD/Admin can execute bulk campaigns.' });
        return;
      }
      if (String(camp.status) !== 'APPROVED') {
        res.status(409).json({ error: 'Campaign must be approved by Manager or Admin before sending.' });
        return;
      }
      const sensitiveErr = containsSensitiveBulkData(String(camp.body));
      if (sensitiveErr) {
        res.status(400).json({ error: sensitiveErr });
        return;
      }
      let segFilter: Record<string, any> = {};
      try {
        segFilter = JSON.parse(String(camp.segment_filter_json || '{}'));
      } catch {}
      const { eligible, excludedOptOut } = await resolveSegmentRecipients(segFilter);
      const batchLimit = Math.min(eligible.length, Number(camp.rate_limit_per_min || 60));
      let sentCount = 0;
      for (let i = 0; i < batchLimit; i++) {
        const rec = eligible[i];
        await dispatchClientMessage({
          category: String(camp.category),
          recipientPhone: rec.phone,
          recipientName: rec.name,
          body: String(camp.body),
          senderName: String(session.staff_name || session.identifier),
          approverName: String(camp.approved_by_name || ''),
          campaignId,
          forceChannel: String(camp.channel) === 'WHATSAPP' ? 'WHATSAPP' : 'SMS',
          isTransactional: false
        });
        sentCount += 1;
      }
      await db.run(
        `UPDATE message_campaigns SET status = 'SENT', executed_at = ?, recipient_count = ? WHERE id = ?`,
        [now, sentCount, campaignId]
      );
      await logAuditEvent(
        { id: session.user_id, name: session.staff_name, role: session.role },
        'CAMPAIGN_EXECUTED',
        'message_campaigns',
        String(camp.campaign_code),
        '',
        { sent_count: sentCount, excluded_opt_out: excludedOptOut }
      );
      res.json({
        success: true,
        sent_count: sentCount,
        excluded_opt_out: excludedOptOut,
        campaign: await db.get('SELECT * FROM message_campaigns WHERE id = ?', [campaignId])
      });
    }
  })
);

// 10. Inter-Department Board Room Communication Hub
app.get(
  '/api/staff/board-room',
  requireStaffRole(),
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    const isAdmin = isMdOrAdmin(session.role);
    const myDept = normalizeDepartmentKey(session.role);
    const dept = String(req.query.department || '').trim().toLowerCase();
    const status = String(req.query.status || '').trim().toUpperCase();
    if (!isAdmin && dept && dept !== 'all' && dept !== myDept) {
      res.status(403).json({ error: `Access denied: ${myDept} department cannot query ${dept} private memos.` });
      return;
    }
    let sql = 'SELECT * FROM board_room_messages WHERE 1=1';
    const params: unknown[] = [];
    if (dept && dept !== 'all') {
      sql += ' AND (LOWER(target_department) = ? OR LOWER(sender_role) = ?)';
      params.push(dept, dept);
    }
    if (status) {
      sql += ' AND UPPER(status) = ?';
      params.push(status);
    }
    sql += ' ORDER BY id DESC LIMIT 150';
    const rawRows = await db.all<Record<string, any>>(sql, params);
    const messages = filterBoardRoomMessagesForStaff(rawRows, myDept, Number(session.user_id), isAdmin);
    res.json({ messages });
  })
);

app.post(
  '/api/staff/board-room',
  requireStaffRole(),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const parentId = parsePositiveId(b.parent_id) || null;
    const subject = String(b.subject || '').trim().slice(0, 160) || (parentId ? 'Thread Reply' : '');
    const message = String(b.message || '').trim().slice(0, 2000);
    if (!subject || !message) {
      res.status(400).json({ error: 'Subject and message body are required.' });
      return;
    }
    const targetDeptRaw = String(b.target_department || 'all').trim().toLowerCase();
    const targetDept = ['all', 'operations', 'manager', 'finance', 'tech_market', 'md_board'].includes(targetDeptRaw)
      ? targetDeptRaw
      : 'all';
    const priorityRaw = String(b.priority || 'normal').trim().toLowerCase();
    const priority = ['normal', 'urgent', 'escalation'].includes(priorityRaw) ? priorityRaw : 'normal';
    const referenceCode = String(b.reference_code || '').trim().slice(0, 80);
    const session = req.authSession!;
    const now = nowTimestampISO();
    const threadCode = `BRD-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
    const senderDept = normalizeDepartmentKey(String(session.role || 'operations'));

    const info = await db.run(
      `INSERT INTO board_room_messages
       (thread_code, parent_id, sender_id, sender_name, sender_role, target_department, priority, subject, message, reference_code, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)`,
      [
        threadCode,
        parentId,
        Number(session.user_id),
        String(session.staff_name || session.identifier),
        senderDept,
        targetDept,
        priority,
        subject,
        message,
        referenceCode,
        now,
        now
      ]
    );

    await logAuditEvent(
      { id: session.user_id, name: session.staff_name, role: session.role },
      'BOARD_ROOM_MESSAGE_POSTED',
      'board_room_messages',
      threadCode,
      '',
      { target_department: targetDept, priority, parent_id: parentId }
    );

    const row = await db.get('SELECT * FROM board_room_messages WHERE id = ?', [info.lastInsertRowid]);
    if (targetDept === 'all') {
      broadcastToWsRoom('staff:group:general', { type: 'board_room:new', message: row });
    } else {
      const targetRooms = new Set<string>([`staff:group:${targetDept}`, `staff:group:${senderDept}`, 'staff:group:leadership']);
      for (const r of targetRooms) {
        broadcastToWsRoom(r, { type: 'board_room:new', message: row });
      }
    }
    res.status(201).json({ message: row });
  })
);

app.put(
  '/api/staff/board-room/:id',
  requireStaffRole(),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid board room message ID.' });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM board_room_messages WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Board room thread not found.' });
      return;
    }
    const session = req.authSession!;
    const isAdmin = isMdOrAdmin(session.role);
    const myDept = normalizeDepartmentKey(session.role);
    const tgt = String(existing.target_department || 'all').trim().toLowerCase();
    const sndRole = normalizeDepartmentKey(String(existing.sender_role || ''));
    if (!isAdmin && tgt !== 'all' && tgt !== myDept && sndRole !== myDept && Number(existing.sender_id) !== Number(session.user_id)) {
      res.status(403).json({ error: 'Access denied: this Board Room memo belongs to another department.' });
      return;
    }
    const b = req.body || {};
    const statusRaw = String(b.status || 'RESOLVED').trim().toUpperCase();
    const status = ['OPEN', 'IN_REVIEW', 'RESOLVED'].includes(statusRaw) ? statusRaw : 'RESOLVED';
    const now = nowTimestampISO();

    await db.run(
      `UPDATE board_room_messages SET status = ?, resolved_by_name = ?, resolved_at = ?, updated_at = ? WHERE id = ?`,
      [
        status,
        status === 'RESOLVED' ? String(session.staff_name || session.identifier) : String(existing.resolved_by_name || ''),
        status === 'RESOLVED' ? now : String(existing.resolved_at || ''),
        now,
        id
      ]
    );
    await logAuditEvent(
      { id: session.user_id, name: session.staff_name, role: session.role },
      'BOARD_ROOM_MESSAGE_UPDATED',
      'board_room_messages',
      String(existing.thread_code),
      '',
      { status }
    );
    const updated = await db.get('SELECT * FROM board_room_messages WHERE id = ?', [id]);
    res.json({ message: updated });
  })
);

// 10b. Real-Time Staff WhatsApp-Style Group Chat APIs
app.get(
  '/api/staff/group-chat',
  requireStaffRole(),
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    const isAdmin = isMdOrAdmin(session.role);
    const myDept = normalizeDepartmentKey(session.role);
    const channelRaw = String(req.query.channel || 'general').trim().toLowerCase();
    const afterId = parsePositiveId(req.query.afterId) || 0;
    const limit = Math.min(200, Math.max(20, Number(req.query.limit || 100) || 100));

    if (channelRaw && channelRaw !== 'all' && !isStaffChannelAllowed(session.role, channelRaw)) {
      res.status(403).json({
        error: `Access denied: #${channelRaw} channel is restricted to its department and Managing Director / Admin.`
      });
      return;
    }

    let sql = `
      SELECT m.*,
        r.sender_name AS reply_sender_name,
        r.message AS reply_message
      FROM staff_group_messages m
      LEFT JOIN staff_group_messages r ON r.id = m.reply_to_id
      WHERE 1=1
    `;
    const params: unknown[] = [];

    if (channelRaw && channelRaw !== 'all') {
      const ch = ALLOWED_STAFF_CHAT_CHANNELS.has(channelRaw) ? channelRaw : 'general';
      sql += ' AND m.channel = ?';
      params.push(ch);
    } else if (!isAdmin) {
      sql += " AND (m.channel = 'general' OR m.channel = ?)";
      params.push(myDept);
    }

    if (afterId > 0) {
      sql += ' AND m.id > ?';
      params.push(afterId);
    }

    sql += ` ORDER BY m.id DESC LIMIT ${limit}`;
    const rows = await db.all(sql, params);
    res.json({
      messages: rows.reverse(),
      onlineUsers: getOnlineStaffList(),
      channels: isAdmin
        ? ['general', 'operations', 'manager', 'finance', 'tech_market', 'leadership']
        : ['general', myDept]
    });
  })
);

app.post(
  '/api/staff/group-chat',
  requireStaffRole(),
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    const b = req.body || {};
    const channelRaw = String(b.channel || 'general').trim().toLowerCase();
    const channel = ALLOWED_STAFF_CHAT_CHANNELS.has(channelRaw) ? channelRaw : 'general';

    if (!isStaffChannelAllowed(session.role, channel)) {
      res.status(403).json({
        error: `Access denied: You may only post in #general and your own department channel (#${normalizeDepartmentKey(session.role)}).`
      });
      return;
    }

    const message = String(b.message || '').trim().slice(0, 2000);
    const attachmentUrl = sanitizeUrl(String(b.attachment_url || '').trim(), '', true);
    const referenceCode = String(b.reference_code || '').trim().slice(0, 80);
    const replyToId = parsePositiveId(b.reply_to_id) || null;
    const clientMsgId = String(b.client_msg_id || '').trim().slice(0, 80);

    if (!message && !attachmentUrl) {
      res.status(400).json({ error: 'Message text or image attachment is required.' });
      return;
    }

    if (clientMsgId) {
      const existingDup = await db.get<Record<string, any>>(
        `SELECT m.*, r.sender_name AS reply_sender_name, r.message AS reply_message
         FROM staff_group_messages m
         LEFT JOIN staff_group_messages r ON r.id = m.reply_to_id
         WHERE m.client_msg_id = ? AND m.sender_id = ? LIMIT 1`,
        [clientMsgId, Number(session.user_id)]
      );
      if (existingDup) {
        res.status(200).json({ message: existingDup, duplicate: true });
        return;
      }
    }

    let validReplyId: number | null = null;
    if (replyToId) {
      const replyTarget = await db.get<{ id: number; channel: string }>(
        'SELECT id, channel FROM staff_group_messages WHERE id = ?',
        [replyToId]
      );
      if (replyTarget && isStaffChannelAllowed(session.role, String(replyTarget.channel || ''))) {
        validReplyId = replyTarget.id;
      }
    }

    const msgCode = `SGC-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const now = nowTimestampISO();
    const senderDept = normalizeDepartmentKey(String(session.role || 'operations'));

    const info = await db.run(
      `INSERT INTO staff_group_messages
       (message_code, channel, sender_id, sender_name, sender_role, message, reply_to_id, reference_code, attachment_url, client_msg_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        msgCode,
        channel,
        Number(session.user_id),
        String(session.staff_name || session.identifier).slice(0, 120),
        senderDept,
        message,
        validReplyId,
        referenceCode,
        attachmentUrl,
        clientMsgId,
        now
      ]
    );

    const saved = await db.get<Record<string, any>>(
      `SELECT m.*, r.sender_name AS reply_sender_name, r.message AS reply_message
       FROM staff_group_messages m
       LEFT JOIN staff_group_messages r ON r.id = m.reply_to_id
       WHERE m.id = ?`,
      [info.lastInsertRowid]
    );

    broadcastToWsRoom(`staff:group:${channel}`, {
      type: 'staff:chat:message',
      channel,
      message: saved
    });

    res.status(201).json({ message: saved });
  })
);

app.put(
  '/api/staff/group-chat/:id',
  requireStaffRole(),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid message ID.' });
      return;
    }
    const session = req.authSession!;
    const existing = await db.get<Record<string, any>>('SELECT * FROM staff_group_messages WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    if (!isStaffChannelAllowed(session.role, String(existing.channel || ''))) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (Number(existing.sender_id) !== Number(session.user_id)) {
      res.status(403).json({ error: 'You can only edit your own sent messages.' });
      return;
    }
    if (Number(existing.is_deleted || 0) === 1) {
      res.status(400).json({ error: 'Deleted messages cannot be edited.' });
      return;
    }
    const nextMessage = String((req.body && req.body.message) || '').trim().slice(0, 2000);
    if (!nextMessage && !existing.attachment_url) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }
    const now = nowTimestampISO();
    await db.run(
      'UPDATE staff_group_messages SET message = ?, is_edited = 1, edited_at = ? WHERE id = ?',
      [nextMessage, now, id]
    );
    const saved = await db.get<Record<string, any>>(
      `SELECT m.*, r.sender_name AS reply_sender_name, r.message AS reply_message
       FROM staff_group_messages m
       LEFT JOIN staff_group_messages r ON r.id = m.reply_to_id
       WHERE m.id = ?`,
      [id]
    );
    const ch = String(saved?.channel || existing.channel || 'general');
    broadcastToWsRoom(`staff:group:${ch}`, {
      type: 'staff:chat:updated',
      channel: ch,
      message: saved
    });
    res.json({ message: saved });
  })
);

app.delete(
  '/api/staff/group-chat/:id',
  requireStaffRole(),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid message ID.' });
      return;
    }
    const session = req.authSession!;
    const isAdmin = isMdOrAdmin(session.role);
    const existing = await db.get<Record<string, any>>('SELECT * FROM staff_group_messages WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    if (!isStaffChannelAllowed(session.role, String(existing.channel || ''))) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (Number(existing.sender_id) !== Number(session.user_id) && !isAdmin) {
      res.status(403).json({ error: 'You can only delete your own sent messages.' });
      return;
    }
    const now = nowTimestampISO();
    const actorName = String(session.staff_name || session.identifier || 'Staff').slice(0, 120);
    await db.run(
      "UPDATE staff_group_messages SET message = 'This message was deleted', attachment_url = '', is_deleted = 1, deleted_at = ?, deleted_by_name = ? WHERE id = ?",
      [now, actorName, id]
    );
    const saved = await db.get<Record<string, any>>(
      `SELECT m.*, r.sender_name AS reply_sender_name, r.message AS reply_message
       FROM staff_group_messages m
       LEFT JOIN staff_group_messages r ON r.id = m.reply_to_id
       WHERE m.id = ?`,
      [id]
    );
    const ch = String(saved?.channel || existing.channel || 'general');
    broadcastToWsRoom(`staff:group:${ch}`, {
      type: 'staff:chat:updated',
      channel: ch,
      message: saved
    });
    res.json({ success: true, message: saved });
  })
);

// 10c. Real-Time Client <-> Admin Direct Live Chat APIs
app.get(
  '/api/member/support-chat',
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const memberId = Number(session.user_id);
    const messages = await db.all(
      'SELECT * FROM client_support_messages WHERE member_id = ? ORDER BY id ASC LIMIT 200',
      [memberId]
    );
    const unreadRow = await db.get<{ cnt: number }>(
      "SELECT COUNT(*) AS cnt FROM client_support_messages WHERE member_id = ? AND sender_type = 'admin' AND is_read_by_member = 0",
      [memberId]
    );
    res.json({ messages, unreadCount: Number(unreadRow?.cnt || 0) });
  })
);

app.post(
  '/api/member/support-chat',
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const member = await db.get<{ id: number; name: string; phone: string }>(
      'SELECT id, name, phone FROM members WHERE id = ?',
      [session.user_id]
    );
    if (!member) {
      res.status(404).json({ error: 'Client account not found.' });
      return;
    }

    const b = req.body || {};
    const message = String(b.message || '').trim().slice(0, 2000);
    const clientMsgId = String(b.client_msg_id || '').trim().slice(0, 80);
    if (!message) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }

    if (clientMsgId) {
      const existing = await db.get<Record<string, any>>(
        "SELECT * FROM client_support_messages WHERE member_id = ? AND sender_type = 'member' AND client_msg_id = ? LIMIT 1",
        [member.id, clientMsgId]
      );
      if (existing) {
        res.status(200).json({ message: existing, duplicate: true });
        return;
      }
    }

    const msgCode = `CSM-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const now = nowTimestampISO();

    const info = await db.run(
      `INSERT INTO client_support_messages
       (message_code, member_id, member_name, member_phone, sender_type, sender_id, sender_name, message, attachment_url, is_read_by_admin, is_read_by_member, client_msg_id, created_at)
       VALUES (?, ?, ?, ?, 'member', ?, ?, ?, '', 0, 1, ?, ?)`,
      [msgCode, member.id, member.name, member.phone, member.id, member.name, message, clientMsgId, now]
    );

    const saved = await db.get<Record<string, any>>(
      'SELECT * FROM client_support_messages WHERE id = ?',
      [info.lastInsertRowid]
    );

    const payload = { type: 'support:chat:message', memberId: member.id, message: saved };
    broadcastToWsRoom(`support:member:${member.id}`, payload);
    broadcastToWsRoom('support:admin', payload);

    res.status(201).json({ message: saved });
  })
);

app.post(
  '/api/member/support-chat/read',
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const memberId = Number(session.user_id);
    await db.run(
      "UPDATE client_support_messages SET is_read_by_member = 1 WHERE member_id = ? AND sender_type = 'admin' AND is_read_by_member = 0",
      [memberId]
    );
    broadcastToWsRoom('support:admin', { type: 'support:chat:read', memberId, by: 'member' });
    res.json({ success: true });
  })
);

app.put(
  '/api/member/support-chat/:id',
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid message ID.' });
      return;
    }
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const memberId = Number(session.user_id);
    const existing = await db.get<Record<string, any>>('SELECT * FROM client_support_messages WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    if (Number(existing.member_id) !== memberId || String(existing.sender_type || '').toLowerCase() !== 'member') {
      res.status(403).json({ error: 'You can only edit your own sent messages.' });
      return;
    }
    if (Number(existing.is_deleted || 0) === 1) {
      res.status(400).json({ error: 'Deleted messages cannot be edited.' });
      return;
    }
    const nextMessage = String((req.body && req.body.message) || '').trim().slice(0, 2000);
    if (!nextMessage) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }
    const now = nowTimestampISO();
    await db.run(
      'UPDATE client_support_messages SET message = ?, is_edited = 1, edited_at = ? WHERE id = ?',
      [nextMessage, now, id]
    );
    const saved = await db.get<Record<string, any>>('SELECT * FROM client_support_messages WHERE id = ?', [id]);
    const payload = { type: 'support:chat:updated', memberId, message: saved };
    broadcastToWsRoom(`support:member:${memberId}`, payload);
    broadcastToWsRoom('support:admin', payload);
    res.json({ message: saved });
  })
);

app.delete(
  '/api/member/support-chat/:id',
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid message ID.' });
      return;
    }
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const memberId = Number(session.user_id);
    const existing = await db.get<Record<string, any>>('SELECT * FROM client_support_messages WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    if (Number(existing.member_id) !== memberId || String(existing.sender_type || '').toLowerCase() !== 'member') {
      res.status(403).json({ error: 'You can only delete your own sent messages.' });
      return;
    }
    await db.run('DELETE FROM client_support_messages WHERE id = ?', [id]);
    const payload = { type: 'support:chat:deleted', memberId, id };
    broadcastToWsRoom(`support:member:${memberId}`, payload);
    broadcastToWsRoom('support:admin', payload);
    res.json({ success: true, deletedId: id });
  })
);

// Operations & MD/Admin Client Support Live Chat Inbox (Operations balance strictly masked)
app.get(
  '/api/staff/client-chat',
  requireStaffRole('operations', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const isOps = normalizeDepartmentKey(req.authSession!.role) === 'operations';
    const [members, allMsgs] = await Promise.all([
      db.all<{ id: number; name: string; phone: string; balance?: number; status: string }>(
        isOps
          ? 'SELECT id, name, phone, status FROM members ORDER BY name ASC'
          : 'SELECT id, name, phone, balance, status FROM members ORDER BY name ASC'
      ),
      db.all<Record<string, any>>(
        'SELECT id, member_id, sender_type, message, is_read_by_admin, is_deleted, created_at FROM client_support_messages ORDER BY id DESC LIMIT 300'
      )
    ]);

    const statsByMember = new Map<number, { unreadCount: number; lastMessage: string; lastSenderType: string; lastAt: string }>();
    for (const msg of allMsgs) {
      const mid = Number(msg.member_id);
      if (!statsByMember.has(mid)) {
        statsByMember.set(mid, {
          unreadCount: 0,
          lastMessage: Number(msg.is_deleted || 0) === 1 ? 'This message was deleted' : String(msg.message || ''),
          lastSenderType: String(msg.sender_type || 'member'),
          lastAt: String(msg.created_at || '')
        });
      }
      if (String(msg.sender_type) === 'member' && Number(msg.is_read_by_admin || 0) === 0 && Number(msg.is_deleted || 0) === 0) {
        statsByMember.get(mid)!.unreadCount += 1;
      }
    }

    const threads = members.map((m) => {
      const st = statsByMember.get(Number(m.id));
      return {
        member_id: Number(m.id),
        member_name: String(m.name || ''),
        member_phone: String(m.phone || ''),
        balance: isOps ? null : Number(m.balance || 0),
        balance_hidden: isOps,
        status: String(m.status || 'active'),
        unread_count: st ? st.unreadCount : 0,
        last_message: st ? st.lastMessage : '',
        last_sender_type: st ? st.lastSenderType : '',
        last_at: st ? st.lastAt : ''
      };
    });

    threads.sort((a, b) => {
      if (b.unread_count !== a.unread_count) return b.unread_count - a.unread_count;
      if (b.last_at && a.last_at && b.last_at !== a.last_at) return b.last_at.localeCompare(a.last_at);
      if (b.last_at && !a.last_at) return 1;
      if (a.last_at && !b.last_at) return -1;
      return a.member_name.localeCompare(b.member_name);
    });

    const totalUnread = threads.reduce((acc, t) => acc + t.unread_count, 0);
    res.json({ threads, totalUnread });
  })
);

app.get(
  '/api/staff/client-chat/:memberId',
  requireStaffRole('operations', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const memberId = parsePositiveId(req.params.memberId);
    if (!memberId) {
      res.status(400).json({ error: 'Invalid client ID.' });
      return;
    }
    const isOps = normalizeDepartmentKey(req.authSession!.role) === 'operations';
    const rawMember = await db.get<{ id: number; name: string; phone: string; balance: number; status: string }>(
      'SELECT id, name, phone, balance, status FROM members WHERE id = ?',
      [memberId]
    );
    if (!rawMember) {
      res.status(404).json({ error: 'Client not found.' });
      return;
    }
    const member = isOps
      ? { id: rawMember.id, name: rawMember.name, phone: rawMember.phone, balance: null, balance_hidden: true, status: rawMember.status }
      : rawMember;
    const messages = await db.all(
      'SELECT * FROM client_support_messages WHERE member_id = ? ORDER BY id ASC LIMIT 250',
      [memberId]
    );
    res.json({ member, messages });
  })
);

app.post(
  '/api/staff/client-chat/:memberId',
  requireStaffRole('operations', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const memberId = parsePositiveId(req.params.memberId);
    if (!memberId) {
      res.status(400).json({ error: 'Invalid client ID.' });
      return;
    }
    const member = await db.get<{ id: number; name: string; phone: string }>(
      'SELECT id, name, phone FROM members WHERE id = ?',
      [memberId]
    );
    if (!member) {
      res.status(404).json({ error: 'Client not found.' });
      return;
    }

    const session = req.authSession!;
    const b = req.body || {};
    const message = String(b.message || '').trim().slice(0, 2000);
    const clientMsgId = String(b.client_msg_id || '').trim().slice(0, 80);
    if (!message) {
      res.status(400).json({ error: 'Reply message cannot be empty.' });
      return;
    }

    if (clientMsgId) {
      const existing = await db.get<Record<string, any>>(
        "SELECT * FROM client_support_messages WHERE member_id = ? AND sender_type = 'admin' AND client_msg_id = ? LIMIT 1",
        [memberId, clientMsgId]
      );
      if (existing) {
        res.status(200).json({ message: existing, duplicate: true });
        return;
      }
    }

    const msgCode = `CSM-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const now = nowTimestampISO();
    const rawStaffName = String(session.staff_name || 'SHIMOGY Staff').trim();
    const roleLabel = formatRoleTitle(String(session.role || ''));
    const senderName = (rawStaffName.includes('·') ? rawStaffName : `${rawStaffName} · ${roleLabel}`).slice(0, 120);

    const info = await db.run(
      `INSERT INTO client_support_messages
       (message_code, member_id, member_name, member_phone, sender_type, sender_id, sender_name, message, attachment_url, is_read_by_admin, is_read_by_member, client_msg_id, created_at)
       VALUES (?, ?, ?, ?, 'admin', ?, ?, ?, '', 1, 0, ?, ?)`,
      [msgCode, member.id, member.name, member.phone, Number(session.user_id), senderName, message, clientMsgId, now]
    );

    await db.run(
      "UPDATE client_support_messages SET is_read_by_admin = 1 WHERE member_id = ? AND sender_type = 'member' AND is_read_by_admin = 0",
      [member.id]
    );

    const saved = await db.get<Record<string, any>>(
      'SELECT * FROM client_support_messages WHERE id = ?',
      [info.lastInsertRowid]
    );

    const payload = { type: 'support:chat:message', memberId: member.id, message: saved };
    broadcastToWsRoom(`support:member:${member.id}`, payload);
    broadcastToWsRoom('support:admin', payload);

    void sendPushToMember(member.id, member.phone, {
      title: `Message from ${senderName}`,
      body: message.slice(0, 180),
      url: './dashboard.html',
      tag: `shimogy-admin-chat-${member.id}`,
      category: 'support_chat'
    });

    res.status(201).json({ message: saved });
  })
);

app.post(
  '/api/staff/client-chat/:memberId/read',
  requireStaffRole('operations', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const memberId = parsePositiveId(req.params.memberId);
    if (!memberId) {
      res.status(400).json({ error: 'Invalid client ID.' });
      return;
    }
    await db.run(
      "UPDATE client_support_messages SET is_read_by_admin = 1 WHERE member_id = ? AND sender_type = 'member' AND is_read_by_admin = 0",
      [memberId]
    );
    broadcastToWsRoom(`support:member:${memberId}`, { type: 'support:chat:read', memberId, by: 'admin' });
    broadcastToWsRoom('support:admin', { type: 'support:chat:read', memberId, by: 'admin' });
    res.json({ success: true });
  })
);

app.put(
  '/api/staff/client-chat/:memberId/:msgId',
  requireStaffRole('operations', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const memberId = parsePositiveId(req.params.memberId);
    const msgId = parsePositiveId(req.params.msgId);
    if (!memberId || !msgId) {
      res.status(400).json({ error: 'Invalid client or message ID.' });
      return;
    }
    const existing = await db.get<Record<string, any>>(
      'SELECT * FROM client_support_messages WHERE id = ? AND member_id = ?',
      [msgId, memberId]
    );
    if (!existing) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    if (String(existing.sender_type || '').toLowerCase() !== 'admin') {
      res.status(403).json({ error: 'You can only edit SHIMOGY staff messages.' });
      return;
    }
    const session = req.authSession!;
    if (!isMdOrAdmin(session.role) && Number(existing.sender_id || 0) !== Number(session.user_id)) {
      res.status(403).json({ error: 'You can only edit messages you sent.' });
      return;
    }
    if (Number(existing.is_deleted || 0) === 1) {
      res.status(400).json({ error: 'Deleted messages cannot be edited.' });
      return;
    }
    const nextMessage = String((req.body && req.body.message) || '').trim().slice(0, 2000);
    if (!nextMessage) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }
    const now = nowTimestampISO();
    await db.run(
      'UPDATE client_support_messages SET message = ?, is_edited = 1, edited_at = ? WHERE id = ?',
      [nextMessage, now, msgId]
    );
    const saved = await db.get<Record<string, any>>('SELECT * FROM client_support_messages WHERE id = ?', [msgId]);
    const payload = { type: 'support:chat:updated', memberId, message: saved };
    broadcastToWsRoom(`support:member:${memberId}`, payload);
    broadcastToWsRoom('support:admin', payload);
    res.json({ message: saved });
  })
);

app.delete(
  '/api/staff/client-chat/:memberId/:msgId',
  requireStaffRole('operations', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const memberId = parsePositiveId(req.params.memberId);
    const msgId = parsePositiveId(req.params.msgId);
    if (!memberId || !msgId) {
      res.status(400).json({ error: 'Invalid client or message ID.' });
      return;
    }
    const existing = await db.get<Record<string, any>>(
      'SELECT * FROM client_support_messages WHERE id = ? AND member_id = ?',
      [msgId, memberId]
    );
    if (!existing) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const session = req.authSession!;
    if (!isMdOrAdmin(session.role) && Number(existing.sender_id || 0) !== Number(session.user_id)) {
      res.status(403).json({ error: 'Operations officers can only delete their own messages.' });
      return;
    }
    await db.run('DELETE FROM client_support_messages WHERE id = ?', [msgId]);
    const payload = { type: 'support:chat:deleted', memberId, id: msgId };
    broadcastToWsRoom(`support:member:${memberId}`, payload);
    broadcastToWsRoom('support:admin', payload);
    res.json({ success: true, deletedId: msgId });
  })
);

// 11. Permission-Checked & Audit-Logged Reports Export (CSV, JSON, Word .doc, Excel .xls)
app.get(
  '/api/staff/reports/export',
  requireStaffRole('operations', 'manager', 'finance', 'tech_market', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const reportType = String(req.query.type || 'ledger').trim().toLowerCase();
    const format = String(req.query.format || 'csv').trim().toLowerCase();
    const session = req.authSession!;
    const isAdmin = isMdOrAdmin(session.role);
    const dept = normalizeDepartmentKey(session.role);

    if (reportType === 'audit' && !isAdmin && dept !== 'manager') {
      res.status(403).json({ error: 'Only Manager, Managing Director, or Admin may export system audit logs.' });
      return;
    }
    if (['ledger', 'receipts', 'executions'].includes(reportType) && !isAdmin && dept !== 'finance') {
      res.status(403).json({ error: 'Only Finance or MD/Admin may export ledger, receipt, or execution datasets.' });
      return;
    }
    if (reportType === 'internal_expenses' && !isAdmin && dept !== 'finance' && dept !== 'manager') {
      res.status(403).json({ error: 'Only Finance, Manager, or MD/Admin may export internal accounts records.' });
      return;
    }
    if (['transactions', 'enquiries', 'deliveries', 'appointments', 'tasks', 'ops_summary'].includes(reportType) && !isAdmin && dept !== 'manager' && dept !== 'operations') {
      res.status(403).json({ error: 'Only Operations, Manager, or MD/Admin may export operational reports.' });
      return;
    }
    if (['cms_summary', 'plans', 'cycles', 'updates', 'hero_slides', 'testimonials'].includes(reportType) && !isAdmin && dept !== 'tech_market') {
      res.status(403).json({ error: 'Only Tech & Market or MD/Admin may export website/CMS marketing reports.' });
      return;
    }

    let rows: Array<Record<string, any>> = [];
    if (reportType === 'ledger') {
      rows = await db.all('SELECT entry_code, member_id, account_number, ledger_bucket, transaction_type, direction, amount, balance_before, balance_after, is_reversal, posted_by_name, posted_at FROM ledger_entries ORDER BY id DESC');
    } else if (reportType === 'receipts') {
      rows = await db.all('SELECT receipt_number, service_code, member_name, member_phone, account_number, service_name, transaction_type, amount, balance_after, payment_reference, provider_tx_id, channel, provider, status, issued_by_name, approved_by_name, issued_at FROM receipts ORDER BY id DESC');
    } else if (reportType === 'executions') {
      rows = await db.all('SELECT request_code, finance_user_name, actual_channel, provider, provider_tx_id, actual_amount, actual_beneficiary, status, failure_reason, execution_timestamp FROM finance_executions ORDER BY id DESC');
    } else if (reportType === 'internal_expenses') {
      rows = await db.all('SELECT expense_code, category, accounting_scope, department_name, staff_code, staff_name, amount, currency, expense_date, reason, creator_name, approver_name, status, approved_at, posted_at FROM internal_expenses ORDER BY id DESC');
    } else if (reportType === 'transactions') {
      rows = await db.all('SELECT request_code, service_team, routing_tier, member_name, member_phone, account_number, service_code, transaction_type, amount, status, created_by_name, manager_name, decision_reason, created_at FROM transaction_requests ORDER BY id DESC');
    } else if (reportType === 'enquiries') {
      rows = await db.all('SELECT enquiry_code, service_type, reporting_category, applicant_name, applicant_phone, organization_name, status, assigned_staff_name, created_at FROM advisory_enquiries ORDER BY id DESC');
    } else if (reportType === 'deliveries') {
      rows = await db.all('SELECT category, channel, recipient_phone, recipient_name, delivery_status, failure_reason, related_receipt_number, sent_at FROM message_deliveries ORDER BY id DESC');
    } else if (reportType === 'appointments') {
      rows = await db.all('SELECT appointment_code, client_name, client_phone, service_team, consultation_type, topic, scheduled_for, status, created_by_name, confirmed_by_name, manager_notes, created_at FROM scheduled_appointments ORDER BY id DESC');
    } else if (reportType === 'tasks') {
      rows = await db.all('SELECT task_code, title, assigned_to_name, assigned_department, service_team, priority, due_date, status, follow_up_notes, created_by_name, updated_at FROM staff_tasks ORDER BY id DESC');
    } else if (reportType === 'ops_summary') {
      rows = await db.all('SELECT request_code, service_team, routing_tier, member_name, service_code, transaction_type, amount, status, created_by_name, manager_name, created_at FROM transaction_requests ORDER BY id DESC');
    } else if (reportType === 'plans') {
      rows = await db.all('SELECT id, name, price, expected_return, duration, risk, slots_left, status, badge FROM investment_plans ORDER BY id ASC');
    } else if (reportType === 'cycles') {
      rows = await db.all('SELECT id, name, contribution, payout_duration, status, created_at FROM public_cycles ORDER BY id ASC');
    } else if (reportType === 'updates') {
      rows = await db.all('SELECT id, title, category, published_date, status FROM updates ORDER BY published_date DESC, id DESC');
    } else if (reportType === 'hero_slides') {
      rows = await db.all('SELECT id, badge_text, title, cta_text, sort_order, is_active FROM hero_slides ORDER BY sort_order ASC, id ASC');
    } else if (reportType === 'testimonials') {
      rows = await db.all('SELECT id, client_name, role, location, quote, sort_order, is_active FROM testimonials ORDER BY sort_order ASC, id ASC');
    } else if (reportType === 'cms_summary') {
      const [plans, cycles, updates] = await Promise.all([
        db.all<Record<string, any>>('SELECT name, price, duration, status FROM investment_plans ORDER BY id ASC'),
        db.all<Record<string, any>>('SELECT name, contribution, payout_duration, status FROM public_cycles ORDER BY id ASC'),
        db.all<Record<string, any>>('SELECT title, category, published_date, status FROM updates ORDER BY id DESC')
      ]);
      rows = [
        ...plans.map((p) => ({ section: 'Investment Plan', name: p.name, metric_or_price: p.price, schedule_or_category: p.duration, status: p.status })),
        ...cycles.map((c) => ({ section: 'Public Cycle', name: c.name, metric_or_price: c.contribution, schedule_or_category: c.payout_duration, status: c.status })),
        ...updates.map((u) => ({ section: 'Company Update', name: u.title, metric_or_price: u.published_date, schedule_or_category: u.category, status: u.status || 'published' }))
      ];
    } else if (reportType === 'audit') {
      rows = await db.all('SELECT event_code, actor_name, actor_role, action, entity_type, entity_id, reason, created_at FROM audit_events ORDER BY id DESC');
    } else {
      res.status(400).json({ error: 'Unknown report type.' });
      return;
    }

    await logAuditEvent(
      { id: session.user_id, name: session.staff_name, role: session.role },
      'REPORT_EXPORTED',
      'reports',
      reportType,
      '',
      { format, row_count: rows.length }
    );

    if (format === 'json') {
      res.json({ reportType, exportedAt: nowTimestampISO(), rowCount: rows.length, rows });
      return;
    }

    const headers = rows.length ? Object.keys(rows[0]) : ['notice'];
    const displayRows = rows.length ? rows : [{ notice: 'No records matched this report yet.' }];

    if (format === 'word' || format === 'doc' || format === 'docx') {
      const titleLabel = reportType.replace(/_/g, ' ').toUpperCase();
      const theadHtml = headers.map((h) => `<th>${escapeHtmlStr(h.replace(/_/g, ' ').toUpperCase())}</th>`).join('');
      const tbodyHtml = displayRows
        .map(
          (r) =>
            `<tr>${headers.map((h) => `<td>${escapeHtmlStr(r[h] ?? '')}</td>`).join('')}</tr>`
        )
        .join('');
      const wordDoc = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="utf-8"><title>SHIMOGY ${escapeHtmlStr(titleLabel)} REPORT</title>
<style>
  body { font-family: Calibri, Arial, sans-serif; color: #122146; font-size: 11pt; }
  h1 { color: #0B1941; font-size: 16pt; margin-bottom: 4px; }
  p.meta { color: #475569; font-size: 9.5pt; margin-top: 0; margin-bottom: 14px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th { background: #0B1941; color: #ffffff; padding: 6px 8px; border: 1px solid #0B1941; font-size: 9pt; text-align: left; }
  td { padding: 5px 8px; border: 1px solid #cbd5e1; font-size: 9pt; vertical-align: top; }
  tr:nth-child(even) td { background: #f8fafc; }
</style></head>
<body>
  <h1>SHIMOGY INVESTMENT GROUP LIMITED — ${escapeHtmlStr(titleLabel)} REPORT</h1>
  <p class="meta">Generated: ${escapeHtmlStr(nowTimestampISO())} | Prepared By: ${escapeHtmlStr(session.staff_name || session.identifier)} (${escapeHtmlStr(session.role)}) | Records: ${rows.length}</p>
  <table><thead><tr>${theadHtml}</tr></thead><tbody>${tbodyHtml}</tbody></table>
</body></html>`;
      res.setHeader('Content-Type', 'application/msword; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="shimogy_${reportType}_${todayISO()}.doc"`);
      res.send(wordDoc);
      return;
    }

    if (format === 'excel' || format === 'xls' || format === 'xlsx') {
      const titleLabel = reportType.replace(/_/g, ' ').toUpperCase();
      const theadHtml = headers.map((h) => `<th style="background:#0B1941;color:#FFFFFF;font-weight:bold;">${escapeHtmlStr(h)}</th>`).join('');
      const tbodyHtml = displayRows
        .map(
          (r) =>
            `<tr>${headers.map((h) => `<td>${escapeHtmlStr(safeSpreadsheetText(r[h] ?? ''))}</td>`).join('')}</tr>`
        )
        .join('');
      const excelDoc = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="utf-8"><!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet><x:Name>${escapeHtmlStr(reportType.slice(0, 28))}</x:Name><x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]--></head>
<body>
  <table>
    <tr><td colspan="${headers.length}"><strong>SHIMOGY Investment Group Ltd — ${escapeHtmlStr(titleLabel)} (${escapeHtmlStr(todayISO())})</strong></td></tr>
    <tr>${theadHtml}</tr>
    ${tbodyHtml}
  </table>
</body></html>`;
      res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="shimogy_${reportType}_${todayISO()}.xls"`);
      res.send(excelDoc);
      return;
    }

    const lines = [
      headers.map(csvCell).join(','),
      ...displayRows.map((r) => headers.map((h) => csvCell(r[h])).join(','))
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="shimogy_${reportType}_${todayISO()}.csv"`);
    res.send(lines.join('\n'));
  })
);

app.post(
  '/api/staff/backups/verify',
  requireStaffRole('admin'),
  asyncHandler(async (req, res) => {
    const sqlDump = await db.generateSupabaseExportSql(false, true);
    await writeStaticSupabaseSchemaFile(db);
    await logAuditEvent(
      { id: req.authSession!.user_id, name: req.authSession!.staff_name, role: 'admin' },
      'BACKUP_SNAPSHOT_VERIFIED',
      'system_backup',
      todayISO(),
      '',
      { database_mode: db.mode, sql_bytes: Buffer.byteLength(sqlDump, 'utf8') }
    );
    res.json({
      success: true,
      databaseMode: db.mode,
      verifiedAt: nowTimestampISO(),
      sqlBytes: Buffer.byteLength(sqlDump, 'utf8')
    });
  })
);

// ============================================================
// STARTUP, WEBSOCKETS & FRONTEND SERVING
// ============================================================

async function attachWsClient(ws: WebSocket, token: string): Promise<WsClientCtx | null> {
  const session = await resolveSessionFromToken(token);
  if (!session) return null;

  const roleLower = String(session.role || '').toLowerCase();
  const isStaff = STAFF_ROLES.has(roleLower);
  const isAdmin = isStaff && isMdOrAdmin(roleLower);
  const deptKey = isStaff ? normalizeDepartmentKey(roleLower) : 'member';
  const rooms = new Set<string>();

  if (isStaff) {
    rooms.add('staff:group:general');
    if (isAdmin) {
      rooms.add('staff:group:operations');
      rooms.add('staff:group:manager');
      rooms.add('staff:group:finance');
      rooms.add('staff:group:tech_market');
      rooms.add('staff:group:leadership');
      rooms.add('support:admin');
    } else if (deptKey && ALLOWED_STAFF_CHAT_CHANNELS.has(deptKey)) {
      rooms.add(`staff:group:${deptKey}`);
      if (deptKey === 'operations') {
        rooms.add('support:admin');
      }
    }
  } else if (roleLower === 'member') {
    rooms.add(`support:member:${Number(session.user_id)}`);
  } else {
    return null;
  }

  const ctx: WsClientCtx = {
    ws,
    userId: Number(session.user_id),
    role: roleLower,
    deptKey,
    name: String((session as any).staff_name || session.identifier || 'User'),
    isStaff,
    isAdmin,
    rooms,
    isAlive: true
  };
  wsClients.set(ws, ctx);

  try {
    ws.send(
      JSON.stringify({
        type: 'ws:ready',
        userId: ctx.userId,
        role: ctx.role,
        deptKey: ctx.deptKey,
        onlineUsers: isStaff ? getOnlineStaffList() : undefined
      })
    );
  } catch {}

  if (isStaff) {
    broadcastStaffPresence();
  }
  return ctx;
}

// ================= NEW ENDPOINTS: SECURITY, LOOKUP, PROFILE, LOANS, CYCLES, OTP, MD FINANCIALS =================

// Verify client password before sensitive actions (withdrawals, profile updates)
app.post(
  '/api/member/verify-password',
  passwordLimiter,
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const member = await db.get<Record<string, any>>('SELECT * FROM members WHERE id = ?', [session.user_id]);
    if (!member) {
      res.status(404).json({ error: 'Client account not found.' });
      return;
    }
    if (Number(member.is_locked || 0) === 1) {
      res.status(403).json({ locked: true, error: 'Account locked. Contact Service Center to open your account.' });
      return;
    }
    const ok = await verifyMemberPassword(String(req.body?.password || ''), member);
    if (!ok) {
      res.status(401).json({ error: 'Incorrect password. Please try again.' });
      return;
    }
    res.json({ ok: true });
  })
);

// Recipient lookup for "Deposit to Other Account" (SIG-XXXX-XXXX-XXXX)
app.get(
  '/api/member/account-lookup',
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const rawAcc = String(req.query.account || '').trim().toUpperCase();
    const cleaned = rawAcc.replace(/[^A-Z0-9-]/g, '');
    if (!/^SIG-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(cleaned)) {
      res.status(400).json({ error: 'Enter a valid account number in the format SIG-XXXX-XXXX-XXXX.' });
      return;
    }
    const acc = await db.get<{ account_number: string; member_name: string; product_type: string; status: string }>(
      'SELECT account_number, member_name, product_type, status FROM accounts WHERE UPPER(account_number) = UPPER(?) LIMIT 1',
      [cleaned]
    );
    if (!acc) {
      res.status(404).json({ error: `Account ${cleaned} was not found.` });
      return;
    }
    res.json({
      account_number: acc.account_number,
      recipient_name: acc.member_name,
      product_type: acc.product_type,
      status: acc.status
    });
  })
);

// Profile update request (ONLY Phone, Current Location, Communication Preference) with password check
app.post(
  '/api/member/profile-update-request',
  submitLimiter,
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const member = await db.get<Record<string, any>>('SELECT * FROM members WHERE id = ?', [session.user_id]);
    if (!member) {
      res.status(404).json({ error: 'Client account not found.' });
      return;
    }
    const b = req.body || {};
    const ok = await verifyMemberPassword(String(b.password || ''), member);
    if (!ok) {
      res.status(401).json({ error: 'Incorrect password. Enter your current password to submit profile update.' });
      return;
    }
    const nextPhone = normalizePhone(String(b.phone || member.phone || ''));
    const nextLocation = String(b.location || '').trim().slice(0, 180);
    const nextComm = String(b.comm_pref || 'SMS').toUpperCase() === 'WHATSAPP' ? 'WHATSAPP' : 'SMS';
    const photoUrl = String(b.photo_url || '').trim().slice(0, 600);
    if (photoUrl) {
      await db.run('UPDATE members SET photo_url = ? WHERE id = ?', [sanitizeUrl(photoUrl, '', true), member.id]);
    }
    const details = JSON.stringify({
      source: 'profile_update_request',
      member_id: member.id,
      current_phone: member.phone,
      requested_phone: nextPhone,
      requested_location: nextLocation,
      requested_comm_pref: nextComm
    });
    const info = await db.run(
      `INSERT INTO service_requests (request_type, applicant_name, applicant_phone, details_json, age_confirmed, status, service_team)
       VALUES ('profile_update', ?, ?, ?, 1, 'pending', 'operations')`,
      [String(member.name || 'Client'), String(member.phone || ''), details]
    );
    await db.run(
      `INSERT INTO client_notifications (member_id, member_phone, notif_type, cycle_name, title, message, is_read)
       VALUES (?, ?, 'profile_update', ?, ?, ?, 0)`,
      [
        member.id,
        member.phone,
        `PRF-${info.lastInsertRowid}`,
        'Profile Update Request Submitted',
        `Your request to update contact details (Phone: ${nextPhone}, Location: ${nextLocation || 'unchanged'}, Preference: ${nextComm}) is pending Operations review.`
      ]
    );
    res.status(201).json({
      success: true,
      id: info.lastInsertRowid,
      message: 'Profile update request submitted for Operations approval.'
    });
  })
);

// Client Portal: Loan Repayment Request
app.post(
  '/api/member/loans/:id/repay',
  submitLimiter,
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const loanId = parsePositiveId(req.params.id);
    const loan = await db.get<Record<string, any>>('SELECT * FROM loans WHERE id = ? AND member_id = ?', [loanId, session.user_id]);
    if (!loan) {
      res.status(404).json({ error: 'Loan not found.' });
      return;
    }
    const member = await db.get<Record<string, any>>('SELECT * FROM members WHERE id = ?', [session.user_id]);
    if (!member) {
      res.status(404).json({ error: 'Member not found.' });
      return;
    }
    const b = req.body || {};
    const metrics = computeLoanScheduleMetrics(loan);
    const amountNum = toNonNegativeNumber(b.amount) || Number(metrics.installment_amount || 0);
    if (!amountNum || amountNum < 1000) {
      res.status(400).json({ error: 'Enter a valid loan repayment amount (min UGX 1,000).' });
      return;
    }
    const channelRaw = String(b.channel || 'MOMO').toUpperCase();
    const channel = channelRaw === 'BANK' ? 'BANK' : channelRaw === 'CASH' ? 'CASH' : 'MOMO';
    const refStr = String(b.reference || b.payment_phone || member.phone || '').trim().slice(0, 100);
    const reqCode = `SG-LNR-${Date.now().toString().slice(-5)}${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
    const now = nowTimestampISO();
    const acc = await db.get<{ id: number; account_number: string }>('SELECT id, account_number FROM accounts WHERE member_id = ? ORDER BY id ASC LIMIT 1', [member.id]);
    const info = await db.run(
      `INSERT INTO transaction_requests
       (request_code, member_id, member_name, member_phone, account_id, account_number, service_code, transaction_type, amount, purpose, proposed_beneficiary, proposed_channel, intake_reference, supporting_docs_json, status, created_by_id, created_by_name, created_by_role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'smart_loans', 'loan_repayment', ?, ?, ?, ?, ?, '[]', 'PENDING', 0, ?, 'client', ?, ?)`,
      [
        reqCode,
        member.id,
        member.name,
        member.phone,
        acc ? acc.id : null,
        acc ? acc.account_number : '',
        amountNum,
        `Loan #${loanId} Installment #${metrics.installment_number} Repayment`,
        member.name,
        channel,
        refStr,
        `${member.name} (Portal)`,
        now,
        now
      ]
    );
    res.status(201).json({
      success: true,
      request_code: reqCode,
      id: info.lastInsertRowid,
      message: `Loan repayment request (${reqCode}) for UGX ${amountNum.toLocaleString('en-US')} submitted for verification.`
    });
  })
);

// Client Portal: Create New Cycle / Resume Cycle / Delete Custom Cycle (all submitted for approval)
app.post(
  '/api/member/cycles/create',
  submitLimiter,
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const member = await db.get<Record<string, any>>('SELECT * FROM members WHERE id = ?', [session.user_id]);
    if (!member) {
      res.status(404).json({ error: 'Client account not found.' });
      return;
    }
    const b = req.body || {};
    const cycleName = String(b.cycle_name || '').trim().slice(0, 100);
    const contrib = toNonNegativeNumber(b.contribution);
    const duration = String(b.payout_duration || 'Monthly').trim().slice(0, 60);
    if (!cycleName || !contrib || contrib < 1000) {
      res.status(400).json({ error: 'Provide a cycle name and contribution amount (at least UGX 1,000).' });
      return;
    }
    const details = JSON.stringify({
      source: 'create_custom_cycle',
      member_id: member.id,
      cycle_name: cycleName,
      amount: contrib,
      payout_duration: duration
    });
    const info = await db.run(
      `INSERT INTO service_requests (request_type, applicant_name, applicant_phone, details_json, age_confirmed, status, service_team)
       VALUES ('saving_cycle', ?, ?, ?, 1, 'pending', 'cycles')`,
      [String(member.name || 'Client'), String(member.phone || ''), details]
    );
    res.status(201).json({
      success: true,
      id: info.lastInsertRowid,
      message: `New cycle request ("${cycleName}") submitted. It becomes active once approved.`
    });
  })
);

app.post(
  '/api/member/cycles/:id/resume',
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const id = parsePositiveId(req.params.id);
    const cycle = await db.get<Record<string, any>>('SELECT * FROM member_cycles WHERE id = ? AND member_id = ?', [id, session.user_id]);
    if (!cycle) {
      res.status(404).json({ error: 'Cycle not found.' });
      return;
    }
    const member = await db.get<Record<string, any>>('SELECT id, name, phone FROM members WHERE id = ?', [session.user_id]);
    await db.run(
      `INSERT INTO cycle_exit_requests (member_cycle_id, member_id, member_phone, member_name, cycle_name, cycle_type, action_type, reason, status)
       VALUES (?, ?, ?, ?, ?, ?, 'resume', ?, 'pending')`,
      [id, member!.id, member!.phone, member!.name, cycle.cycle_name, cycle.cycle_type || 'custom', 'Requested cycle resume']
    );
    res.status(201).json({ success: true, pendingApproval: true, message: 'Resume cycle request submitted for approval.' });
  })
);

app.delete(
  '/api/member/cycles/:id',
  requireMemberOrAdmin,
  asyncHandler(async (req, res) => {
    const session = req.authSession!;
    if (session.role !== 'member') {
      res.status(403).json({ error: 'Client session required.' });
      return;
    }
    const id = parsePositiveId(req.params.id);
    const cycle = await db.get<Record<string, any>>('SELECT * FROM member_cycles WHERE id = ? AND member_id = ?', [id, session.user_id]);
    if (!cycle) {
      res.status(404).json({ error: 'Cycle not found.' });
      return;
    }
    if (String(cycle.cycle_type || 'public').toLowerCase() !== 'custom') {
      res.status(400).json({ error: 'Only custom cycles can be deleted.' });
      return;
    }
    const member = await db.get<Record<string, any>>('SELECT id, name, phone FROM members WHERE id = ?', [session.user_id]);
    await db.run(
      `INSERT INTO cycle_exit_requests (member_cycle_id, member_id, member_phone, member_name, cycle_name, cycle_type, action_type, reason, status)
       VALUES (?, ?, ?, ?, ?, 'custom', 'delete', ?, 'pending')`,
      [id, member!.id, member!.phone, member!.name, cycle.cycle_name, 'Requested custom cycle deletion']
    );
    res.json({ success: true, pendingApproval: true, message: 'Custom cycle deletion request submitted for approval.' });
  })
);

// Public EgoSMS / Email OTP Endpoints
app.post(
  '/api/public/otp/send',
  submitLimiter,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const channel = String(b.channel || 'sms').toLowerCase() === 'email' ? 'email' : 'sms';
    const target = channel === 'email'
      ? String(b.target || b.email || '').trim().toLowerCase()
      : normalizePhone(String(b.target || b.phone || ''));
    if (!target || (channel === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) || (channel === 'sms' && target.replace(/\D/g, '').length < 9)) {
      res.status(400).json({ error: channel === 'email' ? 'Enter a valid email address.' : 'Enter a valid Uganda phone number.' });
      return;
    }
    const otpCode = String(Math.floor(100000 + crypto.randomInt(900000)));
    const codeHash = crypto.createHash('sha256').update(otpCode).digest('hex');
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    await db.run(
      'INSERT INTO otp_verifications (target, channel, purpose, code_hash, verified, attempts, expires_at) VALUES (?, ?, ?, ?, 0, 0, ?)',
      [target, channel, String(b.purpose || 'signup').slice(0, 40), codeHash, expiresAt]
    );
    if (channel === 'sms') {
      const smsRes = await sendEgoSmsOtp(target, otpCode);
      if (!smsRes.sent) {
        console.warn(`[OTP SMS] Failed for ${toUgandaIntlPhone(target)}: ${smsRes.error || smsRes.provider}`);
      }
      res.json({
        success: smsRes.sent,
        channel: 'sms',
        delivered: smsRes.sent,
        message: smsRes.sent
          ? `Verification code sent to ${target} via SMS.`
          : 'Unable to send the verification SMS right now. Please check your phone number or try again shortly.'
      });
      return;
    }
    res.json({
      success: true,
      channel: 'email',
      delivered: false,
      message: 'Email verification is temporarily unavailable. Please verify using Phone SMS or contact Support.'
    });
  })
);

app.post(
  '/api/public/otp/verify',
  submitLimiter,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const channel = String(b.channel || 'sms').toLowerCase() === 'email' ? 'email' : 'sms';
    const target = channel === 'email'
      ? String(b.target || b.email || '').trim().toLowerCase()
      : normalizePhone(String(b.target || b.phone || ''));
    const code = String(b.code || '').trim();
    if (!target || !/^\d{6}$/.test(code)) {
      res.status(400).json({ error: 'Enter the 6-digit verification code.' });
      return;
    }
    const row = await db.get<Record<string, any>>(
      'SELECT * FROM otp_verifications WHERE target = ? AND channel = ? AND verified = 0 ORDER BY id DESC LIMIT 1',
      [target, channel]
    );
    if (!row || new Date(String(row.expires_at)).getTime() < Date.now()) {
      res.status(400).json({ error: 'Verification code expired or not found. Request a new OTP.' });
      return;
    }
    const providedHash = crypto.createHash('sha256').update(code).digest('hex');
    if (providedHash !== String(row.code_hash)) {
      await db.run('UPDATE otp_verifications SET attempts = attempts + 1 WHERE id = ?', [row.id]);
      res.status(400).json({ error: 'Incorrect OTP code. Please check and try again.' });
      return;
    }
    await db.run('UPDATE otp_verifications SET verified = 1 WHERE id = ?', [row.id]);
    res.json({ success: true, verified: true });
  })
);

// Public OneSignal App ID (safe public identifier only; NEVER exposes REST API key or tokens)
app.get('/api/public/push-config', (_req, res) => {
  res.json({
    onesignalAppId: String(process.env.ONESIGNAL_APP_ID || '').trim(),
    egosmsConfigured: Boolean(process.env.EGOSMS_USERNAME && process.env.EGOSMS_PASSWORD),
    whatsappConfigured: getMetaWhatsappConfig().configured
  });
});

// Meta WhatsApp Business Cloud API Webhook (Verification Handshake + Status/Message Events)
app.get('/api/webhooks/whatsapp', (req, res) => {
  const mode = String(req.query['hub.mode'] || '');
  const token = String(req.query['hub.verify_token'] || '');
  const challenge = String(req.query['hub.challenge'] || '');
  const { verifyToken } = getMetaWhatsappConfig();
  if (!verifyToken) {
    res.status(403).send('Webhook verify token not configured.');
    return;
  }
  if (mode === 'subscribe' && token && safeTimingEqual(token, verifyToken)) {
    res.status(200).type('text/plain').send(challenge);
    return;
  }
  res.status(403).send('Forbidden');
});

app.post(
  '/api/webhooks/whatsapp',
  asyncHandler(async (req, res) => {
    const waCfg = getMetaWhatsappConfig();
    if (waCfg.appSecret) {
      const signature = String(req.headers['x-hub-signature-256'] || '');
      const rawBody: Buffer = (req as any).rawBody || Buffer.from(JSON.stringify(req.body || {}), 'utf8');
      const expected = 'sha256=' + crypto.createHmac('sha256', waCfg.appSecret).update(rawBody).digest('hex');
      if (!signature || !safeTimingEqual(signature, expected)) {
        res.status(403).json({ error: 'Invalid webhook signature.' });
        return;
      }
    }

    const body = req.body || {};
    if (body.object === 'whatsapp_business_account' && Array.isArray(body.entry)) {
      for (const entry of body.entry) {
        const changes = Array.isArray(entry?.changes) ? entry.changes : [];
        for (const change of changes) {
          const val = change?.value || {};
          const statuses = Array.isArray(val.statuses) ? val.statuses : [];
          for (const st of statuses) {
            const msgId = String(st?.id || '').trim().slice(0, 120);
            const rawStatus = String(st?.status || '').toUpperCase();
            if (!msgId || !rawStatus) continue;
            const mappedStatus =
              rawStatus === 'READ' ? 'READ'
              : rawStatus === 'DELIVERED' ? 'DELIVERED'
              : rawStatus === 'FAILED' ? 'FAILED'
              : rawStatus === 'SENT' ? 'SENT'
              : '';
            if (!mappedStatus) continue;
            const errMsg = rawStatus === 'FAILED'
              ? String(st?.errors?.[0]?.title || st?.errors?.[0]?.message || 'Delivery failed').slice(0, 200)
              : '';
            const ts = nowTimestampISO();
            await db.run(
              `UPDATE message_deliveries
               SET delivery_status = ?,
                   failure_reason = CASE WHEN ? <> '' THEN ? ELSE failure_reason END,
                   delivered_at = CASE WHEN ? IN ('DELIVERED','READ') THEN ? ELSE delivered_at END
               WHERE provider_message_id = ?`,
              [mappedStatus, errMsg, errMsg, mappedStatus, ts, msgId]
            );
          }

          const messages = Array.isArray(val.messages) ? val.messages : [];
          for (const m of messages) {
            const fromPhone = normalizePhone(String(m?.from || ''));
            const msgText = String(m?.text?.body || m?.button?.text || `[${String(m?.type || 'message')}]`).trim().slice(0, 500);
            const waMsgId = String(m?.id || '').trim().slice(0, 120);
            if (!fromPhone || !msgText) continue;
            await logAuditEvent(
              { id: 0, name: fromPhone, role: 'whatsapp_webhook' },
              'WA_INBOUND_MESSAGE',
              'whatsapp',
              waMsgId,
              msgText.slice(0, 240),
              { from: fromPhone, preview: msgText.slice(0, 240) }
            );
          }
        }
      }
    }
    res.status(200).json({ received: true });
  })
);

// Staff Alerts (staff alerts ONLY visible to manager, md_board, admin; client alerts visible to all departments)
app.get(
  '/api/staff/alerts',
  requireStaffRole(),
  asyncHandler(async (req, res) => {
    const role = String(req.authSession?.role || '').toLowerCase();
    const canSeeStaffAlerts = role === 'manager' || isMdOrAdmin(role);
    const rows = canSeeStaffAlerts
      ? await db.all('SELECT * FROM system_alerts ORDER BY id DESC LIMIT 120')
      : await db.all("SELECT * FROM system_alerts WHERE scope = 'client' ORDER BY id DESC LIMIT 120");
    res.json({ alerts: rows, canSeeStaffAlerts });
  })
);

app.post(
  '/api/staff/alerts/:id/ack',
  requireStaffRole(),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid alert ID.' });
      return;
    }
    const existing = await db.get<Record<string, any>>('SELECT * FROM system_alerts WHERE id = ?', [id]);
    if (!existing) {
      res.status(404).json({ error: 'Alert not found.' });
      return;
    }
    const role = String(req.authSession?.role || '').toLowerCase();
    if (String(existing.scope) === 'staff' && role !== 'manager' && !isMdOrAdmin(role)) {
      res.status(403).json({ error: 'Only Manager, MD & Board can acknowledge staff alerts.' });
      return;
    }
    await db.run(
      "UPDATE system_alerts SET status = 'ACKNOWLEDGED', acknowledged_by = ?, acknowledged_at = ? WHERE id = ?",
      [String(req.authSession?.staff_name || req.authSession?.identifier || 'Staff'), nowTimestampISO(), id]
    );
    res.json({ success: true });
  })
);

// Unlock locked client or staff account (Manager / MD)
app.post(
  '/api/staff/unlock-account',
  requireStaffRole('manager', 'md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const accountType = String(req.body?.account_type || 'member').toLowerCase();
    const id = parsePositiveId(req.body?.id);
    if (!id) {
      res.status(400).json({ error: 'Valid account ID required.' });
      return;
    }
    if (accountType === 'staff') {
      if (!isMdOrAdmin(req.authSession!.role)) {
        res.status(403).json({ error: 'Only MD & Board / Admin can unlock or re-enable staff accounts.' });
        return;
      }
      await db.run('UPDATE admin_users SET is_locked = 0, is_active = 1, failed_login_attempts = 0, unauth_attempts = 0, locked_at = \'\' WHERE id = ?', [id]);
    } else {
      await db.run('UPDATE members SET is_locked = 0, failed_login_attempts = 0, locked_at = \'\' WHERE id = ?', [id]);
    }
    await logAuditEvent(
      { id: req.authSession!.user_id, name: req.authSession!.staff_name, role: req.authSession!.role },
      'ACCOUNT_UNLOCKED',
      accountType === 'staff' ? 'admin_users' : 'members',
      id,
      String(req.body?.reason || 'Unlocked via Service Center / Management'),
      {}
    );
    res.json({ success: true });
  })
);

// MD Dashboard: Full Service Financial Status, Partnerships, Reconciliation, Settlement Projection & Scenarios
app.get(
  '/api/staff/md/financial-status',
  requireStaffRole('md_board', 'admin', 'finance'),
  asyncHandler(async (_req, res) => {
    const [
      savingsRows,
      accountRows,
      loanRows,
      invRows,
      cycleRows,
      partnershipRows,
      expenseRows,
      extraRecords,
      advisoryRows,
      refundRows
    ] = await Promise.all([
      db.all<Record<string, any>>('SELECT * FROM savings ORDER BY id DESC'),
      db.all<Record<string, any>>('SELECT * FROM accounts ORDER BY id DESC'),
      db.all<Record<string, any>>('SELECT * FROM loans ORDER BY id DESC'),
      db.all<Record<string, any>>('SELECT * FROM investments ORDER BY id DESC'),
      db.all<Record<string, any>>('SELECT * FROM member_cycles ORDER BY id DESC'),
      db.all<Record<string, any>>('SELECT * FROM partnership_projects ORDER BY id DESC'),
      db.all<Record<string, any>>('SELECT * FROM internal_expenses ORDER BY id DESC'),
      db.all<Record<string, any>>('SELECT * FROM company_financial_records ORDER BY id DESC'),
      db.all<Record<string, any>>('SELECT * FROM advisory_enquiries ORDER BY id DESC'),
      db.all<Record<string, any>>("SELECT * FROM transaction_requests WHERE LOWER(transaction_type) LIKE '%refund%' OR LOWER(purpose) LIKE '%refund%' ORDER BY id DESC")
    ]);

    const savingsItems = accountRows.filter((a) => !String(a.product_type || '').toLowerCase().includes('loan')).map((a) => ({
      account_number: a.account_number,
      member_name: a.member_name,
      type: a.product_type || 'Secure Savings',
      amount: Math.round(Number(a.balance || 0)),
      date: String(a.activated_at || a.created_at || '').slice(0, 10)
    }));
    const totalSavings = savingsItems.reduce((s, r) => s + r.amount, 0) || savingsRows.reduce((s, r) => s + Math.round(Number(r.balance || 0)), 0);

    const loanItems = loanRows.map((l) => {
      const m = computeLoanScheduleMetrics(l);
      return {
        id: l.id,
        account_number: l.account_number || l.member_phone || '',
        member_name: l.member_name,
        amount: Math.round(Number(l.amount || 0)),
        total_repayable: m.total_repayable,
        penalty_amount: m.penalty_amount,
        remaining_balance: m.remaining_balance,
        status: m.status,
        deadline: l.return_date || computeLoanReturnDate(String(l.request_date || todayISO()), String(l.duration || '30 days')),
        date: String(l.request_date || '').slice(0, 10)
      };
    });
    const totalLoans = loanItems.reduce((s, r) => s + r.amount, 0);
    const totalLoansReceivable = loanItems.filter((l) => !['repaid', 'paid', 'closed'].includes(String(l.status || '').toLowerCase())).reduce((s, r) => s + r.remaining_balance, 0);

    const invPlanMap = new Map<string, { plan_name: string; total_booked: number; expected_returns: number; slots: number; latest_date: string }>();
    for (const inv of invRows) {
      const key = String(inv.plan_name || 'Investment Plan').trim();
      const cur = invPlanMap.get(key) || { plan_name: key, total_booked: 0, expected_returns: 0, slots: 0, latest_date: '' };
      cur.total_booked += Math.round(Number(inv.amount || 0));
      cur.expected_returns += Math.round(Number(inv.expected_return || inv.max_return || 0));
      cur.slots += 1;
      const d = String(inv.created_at || '').slice(0, 10);
      if (d > cur.latest_date) cur.latest_date = d;
      invPlanMap.set(key, cur);
    }
    const investmentItems = Array.from(invPlanMap.values());
    const totalInvestments = investmentItems.reduce((s, r) => s + r.total_booked, 0);
    const totalInvestmentReturnsDue = investmentItems.reduce((s, r) => s + r.expected_returns, 0);

    const cycleMap = new Map<string, { cycle_name: string; cycle_type: string; total_contribution: number; members: number; latest_date: string }>();
    for (const cy of cycleRows) {
      const key = `${String(cy.cycle_name || 'Cycle').trim()}::${String(cy.cycle_type || 'public').toLowerCase()}`;
      const cur = cycleMap.get(key) || {
        cycle_name: String(cy.cycle_name || 'Cycle').trim(),
        cycle_type: String(cy.cycle_type || 'public').toLowerCase(),
        total_contribution: 0,
        members: 0,
        latest_date: ''
      };
      cur.total_contribution += Math.round(Number(cy.contribution || 0));
      cur.members += 1;
      const d = String(cy.created_at || '').slice(0, 10);
      if (d > cur.latest_date) cur.latest_date = d;
      cycleMap.set(key, cur);
    }
    const cycleItems = Array.from(cycleMap.values());
    const totalCyclesPublic = cycleItems.filter((c) => c.cycle_type !== 'custom').reduce((s, r) => s + r.total_contribution, 0);
    const totalCyclesCustom = cycleItems.filter((c) => c.cycle_type === 'custom').reduce((s, r) => s + r.total_contribution, 0);
    const totalCycles = totalCyclesPublic + totalCyclesCustom;

    const totalPartnershipsInvested = partnershipRows.reduce((s, r) => s + Math.round(Number(r.total_invested || 0)), 0);
    const totalPartnershipsReturned = partnershipRows.reduce((s, r) => s + Math.round(Number(r.return_funds || 0)), 0);
    const totalPartnershipsRemaining = partnershipRows.reduce((s, r) => s + Math.round(Number(r.remaining_balance || 0)), 0);

    const totalExpenses = expenseRows
      .filter((e) => !['REJECTED', 'CANCELLED'].includes(String(e.status || '').toUpperCase()))
      .reduce((s, r) => s + Math.round(Number(r.amount || 0)), 0);
    const totalCapital = extraRecords.filter((r) => String(r.category).toLowerCase() === 'capital').reduce((s, r) => s + Math.round(Number(r.amount || 0)), 0);
    const totalDonations = extraRecords.filter((r) => String(r.category).toLowerCase() === 'donation').reduce((s, r) => s + Math.round(Number(r.amount || 0)), 0);
    const totalConsultationFees = extraRecords
      .filter((r) => String(r.category).toLowerCase().includes('consult'))
      .reduce((s, r) => s + Math.round(Number(r.amount || 0)), 0);
    const totalRefunds = refundRows.reduce((s, r) => s + Math.round(Number(r.amount || 0)), 0);

    const assetsInflow = totalCapital + totalDonations + totalConsultationFees + totalLoansReceivable + totalPartnershipsReturned + totalPartnershipsRemaining;
    const liabilitiesOutflow = totalSavings + totalInvestmentReturnsDue + totalCycles + totalExpenses + totalRefunds;
    const netSettlementPosition = assetsInflow - liabilitiesOutflow;

    res.json({
      totals: {
        totalSavings,
        totalLoans,
        totalLoansReceivable,
        totalInvestments,
        totalInvestmentReturnsDue,
        totalCycles,
        totalCyclesPublic,
        totalCyclesCustom,
        totalPartnershipsInvested,
        totalPartnershipsReturned,
        totalPartnershipsRemaining,
        totalConsultationFees,
        advisoryCount: advisoryRows.length,
        totalExpenses,
        totalCapital,
        totalDonations,
        totalRefunds
      },
      details: {
        savings: savingsItems,
        loans: loanItems,
        investments: investmentItems,
        cycles: cycleItems,
        partnerships: partnershipRows,
        expenses: expenseRows,
        extraRecords
      },
      reconciliation: {
        assetsTotal: assetsInflow,
        liabilitiesTotal: liabilitiesOutflow,
        netSettlementPosition,
        status: netSettlementPosition >= 0 ? 'SOLVENT' : 'DEFICIT_WATCH'
      },
      scenarios: {
        best: {
          label: 'Best Case',
          loanRecoveryPct: 100,
          partnershipReturnPct: 120,
          projectedNet: Math.round(totalCapital + totalDonations + totalConsultationFees + totalLoansReceivable + (totalPartnershipsInvested * 1.2) - totalSavings - totalInvestmentReturnsDue - totalCycles - totalExpenses)
        },
        normal: {
          label: 'Normal Case',
          loanRecoveryPct: 90,
          partnershipReturnPct: 100,
          projectedNet: Math.round(totalCapital + totalDonations + totalConsultationFees + (totalLoansReceivable * 0.9) + totalPartnershipsInvested - totalSavings - totalInvestmentReturnsDue - totalCycles - totalExpenses)
        },
        worst: {
          label: 'Worst Case',
          loanRecoveryPct: 65,
          partnershipReturnPct: 70,
          projectedNet: Math.round(totalCapital + totalDonations + totalConsultationFees + (totalLoansReceivable * 0.65) + (totalPartnershipsInvested * 0.7) - totalSavings - totalInvestmentReturnsDue - totalCycles - totalExpenses - totalRefunds)
        }
      }
    });
  })
);

app.post(
  '/api/staff/md/partnerships',
  requireStaffRole('md_board', 'admin'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const projectName = String(b.project_name || '').trim().slice(0, 140);
    if (!projectName) {
      res.status(400).json({ error: 'Project name is required.' });
      return;
    }
    const invested = toNonNegativeNumber(b.total_invested, 0) || 0;
    const returned = toNonNegativeNumber(b.return_funds, 0) || 0;
    const rem = Math.max(0, invested - returned);
    const code = `PRT-${Date.now().toString(36).toUpperCase()}`;
    const info = await db.run(
      `INSERT INTO partnership_projects (project_code, project_name, partner_name, project_type, total_invested, return_funds, remaining_balance, duration, start_date, end_date, status, notes, created_by_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        code,
        projectName,
        String(b.partner_name || '').trim().slice(0, 120),
        String(b.project_type || 'Equity Share').trim().slice(0, 60),
        invested,
        returned,
        rem,
        String(b.duration || '').trim().slice(0, 60),
        String(b.start_date || todayISO()).slice(0, 20),
        String(b.end_date || '').slice(0, 20),
        String(b.status || 'ACTIVE').toUpperCase(),
        String(b.notes || '').slice(0, 500),
        String(req.authSession?.staff_name || 'MD')
      ]
    );
    res.status(201).json({ id: info.lastInsertRowid, project_code: code });
  })
);

app.post(
  '/api/staff/md/financial-records',
  requireStaffRole('md_board', 'admin', 'finance'),
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const category = String(b.category || 'Capital').trim().slice(0, 60);
    const amount = toNonNegativeNumber(b.amount, 0) || 0;
    if (amount <= 0) {
      res.status(400).json({ error: 'Amount must be greater than zero.' });
      return;
    }
    const direction = String(b.direction || 'IN').toUpperCase() === 'OUT' ? 'OUT' : 'IN';
    const code = `CFR-${Date.now().toString(36).toUpperCase()}`;
    const info = await db.run(
      `INSERT INTO company_financial_records (record_code, category, direction, amount, description, counterparty, record_date, status, recorded_by_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'POSTED', ?)`,
      [
        code,
        category,
        direction,
        amount,
        String(b.description || '').slice(0, 400),
        String(b.counterparty || '').slice(0, 120),
        String(b.record_date || todayISO()).slice(0, 20),
        String(req.authSession?.staff_name || 'MD')
      ]
    );
    res.status(201).json({ id: info.lastInsertRowid, record_code: code });
  })
);

async function startServer() {
  await db.initialize();
  await writeStaticSupabaseSchemaFile(db);
  await ensureVapidConfig();
  void sweepLoanReminders();
  setInterval(() => {
    void sweepLoanReminders();
  }, 4 * 60 * 60 * 1000);

  const staticOpts = {
    extensions: ['html'],
    maxAge: IS_PROD ? '1d' : 0,
    setHeaders: (res: Response, filePath: string) => {
      if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest') || filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      } else if (/\.(?:jpg|jpeg|png|webp|gif|svg|ico)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      }
    }
  };
  app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '7d' }));
  app.get('/js/runtime-config.js', (_req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.send(
      `window.__SHIMOGY_PUBLIC_CONFIG__ = ${JSON.stringify({
        supabaseUrl: SUPABASE_URL,
        supabaseAnonKey: SUPABASE_ANON_KEY,
        supabaseConfigured: Boolean(SUPABASE_URL && SUPABASE_ANON_KEY)
      })};\n`
    );
  });
  app.use('/js', express.static(path.resolve(__dirname, 'public', 'js'), {
    maxAge: IS_PROD ? '1h' : 0,
    setHeaders: (res) => {
      res.setHeader('Cache-Control', IS_PROD ? 'public, max-age=3600' : 'no-cache, no-store, must-revalidate');
    }
  }));
  app.use('/js', (_req, res) => {
    res.status(404).type('text/plain').send('Script not found.');
  });
  app.use('/css', express.static(path.resolve(__dirname, 'public', 'css'), {
    maxAge: IS_PROD ? '1h' : 0,
    setHeaders: (res) => {
      res.setHeader('Cache-Control', IS_PROD ? 'public, max-age=3600' : 'no-cache, no-store, must-revalidate');
    }
  }));
  app.use('/css', (_req, res) => {
    res.status(404).type('text/plain').send('Stylesheet not found.');
  });
  app.get('/sw.js', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(path.resolve(__dirname, 'public', 'sw.js'));
  });
  app.get(['/admin', '/admin/'], (_req, res) => {
    res.redirect(302, '/admin.html');
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'mpa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const publicDir = path.resolve(__dirname, 'public');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir, staticOpts));
    }
    app.use(express.static(publicDir, staticOpts));
  }

  // Production-safe JSON/HTTP error handler (never leaks stack traces or SQL internals)
  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON request payload.' });
      return;
    }
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload exceeds the maximum allowed size.' });
      return;
    }
    console.error('Unhandled request error:', err?.message || err);
    if (req.path.startsWith('/api/')) {
      res.status(500).json({ error: 'Unable to process request right now. Please try again.' });
      return;
    }
    res.status(500).type('text/plain').send('Server error.');
  });

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    const reqUrl = String(request.url || '');
    if (!reqUrl.startsWith('/ws')) {
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws, req) => {
    let ctx: WsClientCtx | null = null;
    let authTimer: NodeJS.Timeout | null = setTimeout(() => {
      if (!ctx) {
        try {
          ws.close(4001, 'Authentication timeout');
        } catch {}
      }
    }, 5000);

    const parsedUrl = new URL(String(req.url || '/ws'), 'http://localhost');
    const initialToken = parsedUrl.searchParams.get('token') || '';
    if (initialToken) {
      void attachWsClient(ws, initialToken).then((bound) => {
        if (authTimer) {
          clearTimeout(authTimer);
          authTimer = null;
        }
        if (!bound) {
          try {
            ws.close(4003, 'Invalid authentication token');
          } catch {}
          return;
        }
        ctx = bound;
      });
    }

    ws.on('pong', () => {
      if (ctx) ctx.isAlive = true;
    });

    ws.on('message', (rawData) => {
      let msg: any = null;
      try {
        msg = JSON.parse(String(rawData || ''));
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'auth' && typeof msg.token === 'string') {
        void attachWsClient(ws, msg.token).then((bound) => {
          if (authTimer) {
            clearTimeout(authTimer);
            authTimer = null;
          }
          if (!bound) {
            try {
              ws.close(4003, 'Invalid authentication token');
            } catch {}
            return;
          }
          ctx = bound;
        });
        return;
      }

      if (msg.type === 'ping') {
        if (ctx) ctx.isAlive = true;
        try {
          ws.send(JSON.stringify({ type: 'pong' }));
        } catch {}
        return;
      }

      if (!ctx) return;

      if (msg.type === 'staff:chat:typing' && ctx.isStaff) {
        const chRaw = String(msg.channel || 'general').trim().toLowerCase();
        const ch = ALLOWED_STAFF_CHAT_CHANNELS.has(chRaw) ? chRaw : 'general';
        if (!isStaffChannelAllowed(ctx.role, ch)) return;
        broadcastToWsRoom(
          `staff:group:${ch}`,
          {
            type: 'staff:chat:typing',
            channel: ch,
            userId: ctx.userId,
            name: ctx.name,
            dept: ctx.deptKey,
            isTyping: Boolean(msg.isTyping)
          },
          ws
        );
      } else if (msg.type === 'support:chat:typing') {
        if (ctx.role === 'member') {
          broadcastToWsRoom(
            'support:admin',
            {
              type: 'support:chat:typing',
              memberId: ctx.userId,
              senderType: 'member',
              name: ctx.name,
              isTyping: Boolean(msg.isTyping)
            },
            ws
          );
        } else if (ctx.isAdmin || ctx.deptKey === 'operations') {
          const targetId = parsePositiveId(msg.memberId);
          if (targetId) {
            broadcastToWsRoom(
              `support:member:${targetId}`,
              {
                type: 'support:chat:typing',
                memberId: targetId,
                senderType: 'admin',
                name: ctx.name,
                isTyping: Boolean(msg.isTyping)
              },
              ws
            );
          }
        }
      }
    });

    ws.on('close', () => {
      if (authTimer) {
        clearTimeout(authTimer);
        authTimer = null;
      }
      const prev = wsClients.get(ws);
      wsClients.delete(ws);
      if (prev?.isStaff) {
        broadcastStaffPresence();
      }
    });

    ws.on('error', () => {
      const prev = wsClients.get(ws);
      wsClients.delete(ws);
      if (prev?.isStaff) {
        broadcastStaffPresence();
      }
    });
  });

  const wsHeartbeat = setInterval(() => {
    for (const [sock, ctx] of wsClients.entries()) {
      if (!ctx.isAlive) {
        wsClients.delete(sock);
        try {
          sock.terminate();
        } catch {}
        if (ctx.isStaff) broadcastStaffPresence();
        continue;
      }
      ctx.isAlive = false;
      try {
        sock.ping();
      } catch {}
    }
  }, 25000);

  httpServer.on('close', () => clearInterval(wsHeartbeat));

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`SHIMOGY Investment Group server running on http://localhost:${PORT} [DB: ${db.mode}]`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
