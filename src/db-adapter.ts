import Database from 'better-sqlite3';
import { Pool, type PoolClient } from 'pg';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export const SUPABASE_URL = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
export const SUPABASE_ANON_KEY = String(process.env.SUPABASE_ANON_KEY || '').trim();

function hasPlaceholder(val: string): boolean {
  return (
    val.includes('[YOUR-DATABASE-PASSWORD]') ||
    val.includes('CHANGE_ME') ||
    val.includes('YOUR_')
  );
}

function parsePoolerSpec(poolerRaw: string): { host: string; port: string; fullUrl: string } {
  const clean = String(poolerRaw || '').trim();
  if (!clean) return { host: '', port: '5432', fullUrl: '' };
  if (/^postgres(?:ql)?:\/\//i.test(clean)) {
    try {
      const parsed = new URL(clean);
      return {
        host: parsed.hostname || '',
        port: parsed.port || '5432',
        fullUrl: !hasPlaceholder(clean) ? clean : ''
      };
    } catch {
      return { host: '', port: '5432', fullUrl: '' };
    }
  }
  const hostPort = clean.replace(/^\/+|\/+$/g, '').split(':');
  return {
    host: hostPort[0] || '',
    port: hostPort[1] && /^\d+$/.test(hostPort[1]) ? hostPort[1] : '5432',
    fullUrl: ''
  };
}

export function resolvePostgresConnectionString(): string {
  const rawUrl = String(process.env.DATABASE_URL || '').trim();
  const dbPass = String(process.env.SUPABASE_DB_PASSWORD || '').trim();
  const poolerRaw = String(process.env.SUPABASE_POOLER_HOST || '').trim();
  const hasRealPass = Boolean(dbPass && !hasPlaceholder(dbPass));
  const encodedPass = hasRealPass ? encodeURIComponent(dbPass) : '';

  if (rawUrl && !hasPlaceholder(rawUrl)) {
    return rawUrl;
  }

  const pooler = parsePoolerSpec(poolerRaw);
  if (pooler.fullUrl && !hasRealPass) {
    return pooler.fullUrl;
  }
  if (poolerRaw && poolerRaw.includes('[YOUR-DATABASE-PASSWORD]') && hasRealPass) {
    return poolerRaw.replace(/\[YOUR-DATABASE-PASSWORD\]/g, encodedPass);
  }

  if (hasRealPass) {
    const refMatch = SUPABASE_URL.match(/^https:\/\/([a-z0-9-]+)\.supabase\.co/i);
    if (refMatch && refMatch[1]) {
      if (pooler.host) {
        return `postgresql://postgres.${refMatch[1]}:${encodedPass}@${pooler.host}:${pooler.port}/postgres`;
      }
      if (rawUrl && rawUrl.includes('[YOUR-DATABASE-PASSWORD]')) {
        return rawUrl.replace(/\[YOUR-DATABASE-PASSWORD\]/g, encodedPass);
      }
      return `postgresql://postgres:${encodedPass}@db.${refMatch[1]}.supabase.co:5432/postgres`;
    }
  }

  if (rawUrl && rawUrl.includes('[YOUR-DATABASE-PASSWORD]') && hasRealPass) {
    return rawUrl.replace(/\[YOUR-DATABASE-PASSWORD\]/g, encodedPass);
  }
  return '';
}

export function hashPgPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const digestHex = crypto.createHash('sha256').update(`${salt}:${password}`).digest('hex');
  return `sha256:${salt}:${digestHex}`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  if (!stored || !password) return false;
  if (stored.startsWith('unclaimed:') || stored === 'supabase_auth') return false;
  if (stored.startsWith('sha256:')) {
    const parts = stored.split(':');
    const salt = parts[1] || '';
    const hash = parts[2] || '';
    if (!/^[0-9a-f]+$/i.test(salt) || !/^[0-9a-f]+$/i.test(hash) || hash.length !== 64) return false;
    const derived = crypto.createHash('sha256').update(`${salt}:${password}`).digest('hex');
    try {
      const a = Buffer.from(hash, 'hex');
      const b = Buffer.from(derived, 'hex');
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch {
      return false;
    }
  }
  if (!stored.includes(':')) {
    return false;
  }
  const parts = stored.split(':');
  const salt = parts[0] || '';
  const hash = parts[1] || '';
  if (!/^[0-9a-f]+$/i.test(salt) || !/^[0-9a-f]+$/i.test(hash) || hash.length !== 128) return false;
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  try {
    const a = Buffer.from(hash, 'hex');
    const b = Buffer.from(derived, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function normalizePhone(phone: string): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.startsWith('256') && digits.length >= 12) {
    return '0' + digits.slice(3);
  }
  return digits || String(phone || '').trim();
}

export function sanitizeUrl(url: string, fallback = '', allowDataImage = false): string {
  const clean = String(url || '').trim();
  if (!clean) return fallback;
  const lower = clean.toLowerCase().replace(/[\u0000-\u001F\u007F\s]+/g, '');
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:text/') ||
    lower.startsWith('data:application/') ||
    lower.startsWith('data:image/svg')
  ) {
    return fallback;
  }

  const safeDataImageRe = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
  if (lower.startsWith('data:')) {
    return allowDataImage && safeDataImageRe.test(clean) ? clean : fallback;
  }

  let candidate = clean;
  if (candidate.startsWith('//')) {
    candidate = 'https:' + candidate;
  } else if (
    !candidate.startsWith('/') &&
    !candidate.startsWith('assets/') &&
    !candidate.startsWith('https://') &&
    !candidate.startsWith('http://') &&
    !candidate.startsWith('mailto:') &&
    !candidate.startsWith('tel:') &&
    !/^(?:\.\/)?[a-zA-Z0-9._-]+\.html([#?].*)?$/.test(candidate) &&
    /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/|$|\?)/.test(candidate)
  ) {
    candidate = 'https://' + candidate;
  }

  // Convert Google Drive share links into direct viewable image URLs
  const driveFileMatch = candidate.match(/^https?:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
  if (driveFileMatch) {
    return `https://drive.google.com/thumbnail?id=${driveFileMatch[1]}&sz=w1200`;
  }
  const driveOpenMatch = candidate.match(/^https?:\/\/drive\.google\.com\/(?:open|uc)\?(?:[^#]*&)?id=([a-zA-Z0-9_-]+)/i);
  if (driveOpenMatch) {
    return `https://drive.google.com/thumbnail?id=${driveOpenMatch[1]}&sz=w1200`;
  }

  if (
    candidate.startsWith('/') ||
    candidate.startsWith('assets/') ||
    candidate.startsWith('https://') ||
    candidate.startsWith('http://') ||
    candidate.startsWith('mailto:') ||
    candidate.startsWith('tel:') ||
    /^(?:\.\/)?[a-zA-Z0-9._-]+\.html([#?].*)?$/.test(candidate)
  ) {
    return candidate;
  }
  return fallback;
}

export function todayISO(): string {
  return new Date().toISOString().split('T')[0];
}

export function nowTimestampISO(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

export function addDaysToISO(baseDateStr: string, daysToAdd: number): string {
  const clean = String(baseDateStr || '').slice(0, 10);
  const base = /^\d{4}-\d{2}-\d{2}$/.test(clean) ? new Date(clean + 'T00:00:00Z') : new Date();
  if (Number.isNaN(base.getTime())) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + daysToAdd);
    return d.toISOString().split('T')[0];
  }
  base.setUTCDate(base.getUTCDate() + daysToAdd);
  return base.toISOString().split('T')[0];
}

export function parseDurationDays(durationText: string, fallbackDays = 30): number {
  const s = String(durationText || '').toLowerCase();
  const numMatch = s.match(/(\d+)/);
  const num = numMatch ? Number(numMatch[1]) : 0;
  if (s.includes('year')) return (num || 1) * 365;
  if (s.includes('month')) return (num || 1) * 30;
  if (s.includes('week') || s.includes('bi-week')) return s.includes('bi-week') ? 14 : (num || 1) * 7;
  if (s.includes('daily')) return 1;
  if (num > 0) return num;
  return fallbackDays;
}

export function computeReturnsDate(startDate: string, duration: string, explicitDate?: string): string {
  const given = String(explicitDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(given)) return given;
  const days = parseDurationDays(duration, 60);
  return addDaysToISO(startDate || todayISO(), days);
}

export function computeLoanReturnDate(requestDate: string, duration: string, explicitDate?: string): string {
  const given = String(explicitDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(given)) return given;
  const days = parseDurationDays(duration, 30);
  return addDaysToISO(requestDate || todayISO(), days);
}

export function normalizeSavingsStatus(accountType: string, requestedStatus?: string): string {
  const raw = String(requestedStatus || '').trim().toLowerCase();
  if (raw === 'suspended' || raw === 'closed') return requestedStatus!;
  if (String(accountType || '').toLowerCase().includes('fixed')) return 'Locked';
  return 'Available';
}

function toPgPlaceholders(query: string): string {
  let idx = 0;
  let out = '';
  let inSingleQuote = false;
  for (let i = 0; i < query.length; i++) {
    const ch = query[i];
    if (ch === "'" && query[i - 1] !== '\\') {
      inSingleQuote = !inSingleQuote;
      out += ch;
    } else if (ch === '?' && !inSingleQuote) {
      idx += 1;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

export interface DbRunner {
  all<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  run(sql: string, params?: unknown[]): Promise<{ lastInsertRowid: number; changes: number }>;
}

class SqliteRunner implements DbRunner {
  private conn: Database.Database;
  constructor(conn: Database.Database) {
    this.conn = conn;
  }
  async all<T = Record<string, any>>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.conn.prepare(sql).all(...params) as T[];
  }
  async get<T = Record<string, any>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return this.conn.prepare(sql).get(...params) as T | undefined;
  }
  async run(sql: string, params: unknown[] = []): Promise<{ lastInsertRowid: number; changes: number }> {
    const info = this.conn.prepare(sql).run(...params);
    return { lastInsertRowid: Number(info.lastInsertRowid || 0), changes: Number(info.changes || 0) };
  }
}

function isTransientPgError(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | undefined;
  const code = String(e?.code || '');
  const msg = String(e?.message || '');
  return (
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'EPIPE' ||
    code === '57P01' ||
    code === '57P02' ||
    code === '57P03' ||
    code === '08000' ||
    code === '08003' ||
    code === '08006' ||
    /connection terminated|connection reset|timeout|encountered a connection error|socket hang up/i.test(msg)
  );
}

class PgRunner implements DbRunner {
  private client: Pool | PoolClient;
  private canRetry: boolean;
  constructor(client: Pool | PoolClient, canRetry = false) {
    this.client = client;
    this.canRetry = canRetry;
  }
  private async execQuery(sql: string, params: unknown[]) {
    try {
      return await this.client.query(sql, params);
    } catch (err) {
      if (this.canRetry && isTransientPgError(err)) {
        return await this.client.query(sql, params);
      }
      throw err;
    }
  }
  async all<T = Record<string, any>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const res = await this.execQuery(toPgPlaceholders(sql), params);
    return res.rows as T[];
  }
  async get<T = Record<string, any>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const res = await this.execQuery(toPgPlaceholders(sql), params);
    return res.rows[0] as T | undefined;
  }
  async run(sql: string, params: unknown[] = []): Promise<{ lastInsertRowid: number; changes: number }> {
    let pgSql = toPgPlaceholders(sql).trim();
    const isInsert = /^insert\s+/i.test(pgSql) && !/\breturning\b/i.test(pgSql) && !/\bon\s+conflict\b/i.test(pgSql);
    // Tables without serial id column use explicit keys
    const tablesWithoutId = /\binto\s+(site_settings|auth_sessions|pwa_config|services_catalogue|transaction_routing_rules)\b/i.test(pgSql);
    if (isInsert && !tablesWithoutId) {
      pgSql += ' RETURNING id';
    }
    const res = await this.execQuery(pgSql, params);
    const insertedId = res.rows && res.rows[0] && res.rows[0].id !== undefined ? Number(res.rows[0].id) : 0;
    return { lastInsertRowid: insertedId, changes: Number(res.rowCount || 0) };
  }
}

const PG_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_users (
  id BIGSERIAL PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  approval_limit BIGINT NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  phone TEXT NOT NULL DEFAULT '',
  staff_code TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  user_id BIGINT NOT NULL,
  identifier TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hero_slides (
  id BIGSERIAL PRIMARY KEY,
  badge_text TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL,
  cta_text TEXT NOT NULL DEFAULT 'Explore Investments',
  cta_link TEXT NOT NULL DEFAULT 'investments.html',
  image_url TEXT NOT NULL,
  image_alt TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS testimonials (
  id BIGSERIAL PRIMARY KEY,
  client_name TEXT NOT NULL,
  role TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT 'Kampala, Uganda',
  quote TEXT NOT NULL,
  photo_url TEXT NOT NULL,
  photo_alt TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS investment_plans (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  price BIGINT NOT NULL,
  expected_return BIGINT NOT NULL,
  duration TEXT NOT NULL,
  risk TEXT NOT NULL DEFAULT 'Low',
  risk_level INTEGER NOT NULL DEFAULT 1,
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL,
  image_alt TEXT NOT NULL DEFAULT '',
  slots_left INTEGER NOT NULL DEFAULT 5,
  status TEXT NOT NULL DEFAULT 'available',
  badge TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS public_cycles (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  contribution BIGINT NOT NULL,
  payout_duration TEXT NOT NULL DEFAULT 'Monthly',
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL,
  image_alt TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Active',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS updates (
  id BIGSERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'news',
  excerpt TEXT NOT NULL,
  detail TEXT NOT NULL,
  image_url TEXT NOT NULL,
  image_alt TEXT NOT NULL DEFAULT '',
  published_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published'
);

CREATE TABLE IF NOT EXISTS members (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT UNIQUE NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  national_id TEXT NOT NULL DEFAULT '',
  group_name TEXT NOT NULL DEFAULT '',
  balance BIGINT NOT NULL DEFAULT 0,
  total_invested BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  password_hash TEXT NOT NULL,
  pg_pass_hash TEXT NOT NULL DEFAULT '',
  password_updated_at TEXT NOT NULL DEFAULT '',
  password_changed_by TEXT NOT NULL DEFAULT '',
  age_verified INTEGER NOT NULL DEFAULT 1,
  guardian_name TEXT NOT NULL DEFAULT '',
  joined_date TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS investments (
  id BIGSERIAL PRIMARY KEY,
  member_id BIGINT,
  member_phone TEXT NOT NULL,
  member_name TEXT NOT NULL,
  plan_name TEXT NOT NULL,
  amount BIGINT NOT NULL,
  expected_return BIGINT NOT NULL,
  duration TEXT NOT NULL DEFAULT '30 Days',
  returns_date TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS savings (
  id BIGSERIAL PRIMARY KEY,
  member_id BIGINT,
  member_phone TEXT NOT NULL,
  member_name TEXT NOT NULL,
  account_type TEXT NOT NULL,
  balance BIGINT NOT NULL DEFAULT 0,
  open_date TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD'),
  status TEXT NOT NULL DEFAULT 'Available',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS loans (
  id BIGSERIAL PRIMARY KEY,
  member_id BIGINT,
  member_phone TEXT NOT NULL,
  member_name TEXT NOT NULL,
  amount BIGINT NOT NULL,
  purpose TEXT NOT NULL DEFAULT '',
  duration TEXT NOT NULL DEFAULT '30 days',
  interest_rate TEXT NOT NULL DEFAULT '10%',
  status TEXT NOT NULL DEFAULT 'active',
  request_date TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD'),
  return_date TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS member_cycles (
  id BIGSERIAL PRIMARY KEY,
  member_id BIGINT,
  member_phone TEXT NOT NULL,
  member_name TEXT NOT NULL,
  cycle_name TEXT NOT NULL,
  contribution BIGINT NOT NULL DEFAULT 0,
  payout_duration TEXT NOT NULL DEFAULT 'Monthly',
  number_of_members INTEGER NOT NULL DEFAULT 10,
  cycle_number INTEGER NOT NULL DEFAULT 1,
  cycle_type TEXT NOT NULL DEFAULT 'public',
  join_date TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD'),
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS service_requests (
  id BIGSERIAL PRIMARY KEY,
  request_type TEXT NOT NULL,
  applicant_name TEXT NOT NULL,
  applicant_phone TEXT NOT NULL,
  details_json TEXT NOT NULL,
  age_confirmed INTEGER NOT NULL DEFAULT 1,
  guardian_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS deletion_requests (
  id BIGSERIAL PRIMARY KEY,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  requested_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'),
  processed_at TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS media_files (
  id BIGSERIAL PRIMARY KEY,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  data BYTEA NOT NULL,
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS cycle_exit_requests (
  id BIGSERIAL PRIMARY KEY,
  member_cycle_id BIGINT NOT NULL,
  member_id BIGINT,
  member_phone TEXT NOT NULL,
  member_name TEXT NOT NULL,
  cycle_name TEXT NOT NULL,
  cycle_type TEXT NOT NULL DEFAULT 'public',
  action_type TEXT NOT NULL DEFAULT 'exit',
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'),
  processed_at TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS client_notifications (
  id BIGSERIAL PRIMARY KEY,
  member_id BIGINT,
  member_phone TEXT NOT NULL,
  notif_type TEXT NOT NULL DEFAULT 'cycle_exit',
  cycle_name TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS client_password_changes (
  id BIGSERIAL PRIMARY KEY,
  member_id BIGINT,
  member_name TEXT NOT NULL,
  member_phone TEXT NOT NULL,
  member_email TEXT NOT NULL DEFAULT '',
  changed_by TEXT NOT NULL DEFAULT 'Client',
  change_source TEXT NOT NULL DEFAULT 'client_portal',
  change_note TEXT NOT NULL DEFAULT '',
  changed_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS pwa_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id BIGSERIAL PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'public',
  member_id BIGINT,
  member_phone TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);
CREATE TABLE IF NOT EXISTS services_catalogue (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'financial',
  description TEXT NOT NULL DEFAULT '',
  reporting_category TEXT NOT NULL DEFAULT 'Core Financial',
  changes_balance INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS transaction_routing_rules (
  transaction_type TEXT PRIMARY KEY,
  service_code TEXT NOT NULL,
  requires_manager_approval INTEGER NOT NULL DEFAULT 1,
  requires_finance_execution INTEGER NOT NULL DEFAULT 1,
  allow_teller_intake_ref INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS accounts (
  id BIGSERIAL PRIMARY KEY,
  account_number TEXT UNIQUE NOT NULL,
  member_id BIGINT NOT NULL,
  member_phone TEXT NOT NULL,
  member_name TEXT NOT NULL,
  product_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  balance BIGINT NOT NULL DEFAULT 0,
  opened_by TEXT NOT NULL DEFAULT '',
  approved_by TEXT NOT NULL DEFAULT '',
  activated_at TEXT DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS account_applications (
  id BIGSERIAL PRIMARY KEY,
  application_code TEXT UNIQUE NOT NULL,
  member_id BIGINT,
  duplicate_match_id BIGINT,
  full_legal_name TEXT NOT NULL,
  primary_phone TEXT NOT NULL,
  alternative_contact TEXT NOT NULL DEFAULT '',
  address_location TEXT NOT NULL DEFAULT '',
  national_id TEXT NOT NULL DEFAULT '',
  occupation TEXT NOT NULL DEFAULT '',
  product_type TEXT NOT NULL,
  kyc_id_captured INTEGER NOT NULL DEFAULT 0,
  kyc_details_checked INTEGER NOT NULL DEFAULT 0,
  kyc_doc_url TEXT NOT NULL DEFAULT '',
  kyc_verified_by TEXT NOT NULL DEFAULT '',
  kyc_verified_at TEXT NOT NULL DEFAULT '',
  terms_accepted INTEGER NOT NULL DEFAULT 0,
  comm_pref_recorded INTEGER NOT NULL DEFAULT 0,
  sms_opt_in INTEGER NOT NULL DEFAULT 1,
  whatsapp_opt_in INTEGER NOT NULL DEFAULT 0,
  preferred_channel TEXT NOT NULL DEFAULT 'SMS',
  status TEXT NOT NULL DEFAULT 'DRAFT',
  created_by_id BIGINT NOT NULL DEFAULT 0,
  created_by_name TEXT NOT NULL DEFAULT '',
  reviewed_by_id BIGINT,
  reviewed_by_name TEXT NOT NULL DEFAULT '',
  review_reason TEXT NOT NULL DEFAULT '',
  review_feedback TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL DEFAULT '',
  pg_pass_hash TEXT NOT NULL DEFAULT '',
  auth_provider TEXT NOT NULL DEFAULT 'staff',
  signup_source TEXT NOT NULL DEFAULT 'staff_desk',
  generated_account_number TEXT NOT NULL DEFAULT '',
  opening_balance BIGINT NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS transaction_requests (
  id BIGSERIAL PRIMARY KEY,
  request_code TEXT UNIQUE NOT NULL,
  member_id BIGINT NOT NULL,
  member_name TEXT NOT NULL,
  member_phone TEXT NOT NULL,
  account_id BIGINT,
  account_number TEXT NOT NULL DEFAULT '',
  service_code TEXT NOT NULL,
  transaction_type TEXT NOT NULL,
  amount BIGINT NOT NULL,
  purpose TEXT NOT NULL DEFAULT '',
  proposed_beneficiary TEXT NOT NULL DEFAULT '',
  proposed_channel TEXT NOT NULL DEFAULT 'Mobile Money',
  intake_reference TEXT NOT NULL DEFAULT '',
  supporting_docs_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'DRAFT',
  created_by_id BIGINT NOT NULL DEFAULT 0,
  created_by_name TEXT NOT NULL DEFAULT '',
  created_by_role TEXT NOT NULL DEFAULT 'operations',
  manager_id BIGINT,
  manager_name TEXT NOT NULL DEFAULT '',
  manager_decision_at TEXT NOT NULL DEFAULT '',
  decision_reason TEXT NOT NULL DEFAULT '',
  requires_reapproval INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS finance_executions (
  id BIGSERIAL PRIMARY KEY,
  request_id BIGINT UNIQUE NOT NULL,
  request_code TEXT NOT NULL,
  finance_user_id BIGINT NOT NULL DEFAULT 0,
  finance_user_name TEXT NOT NULL DEFAULT '',
  actual_channel TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT '',
  provider_tx_id TEXT NOT NULL DEFAULT '',
  actual_amount BIGINT NOT NULL,
  actual_beneficiary TEXT NOT NULL DEFAULT '',
  execution_timestamp TEXT NOT NULL,
  evidence_key TEXT NOT NULL DEFAULT '',
  evidence_url TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'EXECUTED_POSTED',
  failure_reason TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id BIGSERIAL PRIMARY KEY,
  entry_code TEXT UNIQUE NOT NULL,
  request_id BIGINT,
  execution_id BIGINT,
  member_id BIGINT NOT NULL,
  account_id BIGINT,
  account_number TEXT NOT NULL DEFAULT '',
  ledger_bucket TEXT NOT NULL,
  transaction_type TEXT NOT NULL,
  direction TEXT NOT NULL,
  amount BIGINT NOT NULL,
  principal_part BIGINT NOT NULL DEFAULT 0,
  interest_part BIGINT NOT NULL DEFAULT 0,
  fee_part BIGINT NOT NULL DEFAULT 0,
  penalty_part BIGINT NOT NULL DEFAULT 0,
  balance_before BIGINT NOT NULL DEFAULT 0,
  balance_after BIGINT NOT NULL DEFAULT 0,
  is_reversal INTEGER NOT NULL DEFAULT 0,
  reversed_entry_id BIGINT,
  posted_by_id BIGINT NOT NULL DEFAULT 0,
  posted_by_name TEXT NOT NULL DEFAULT '',
  posted_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS receipts (
  id BIGSERIAL PRIMARY KEY,
  receipt_number TEXT UNIQUE NOT NULL,
  request_id BIGINT UNIQUE NOT NULL,
  execution_id BIGINT,
  ledger_entry_id BIGINT,
  member_id BIGINT NOT NULL,
  member_name TEXT NOT NULL,
  member_phone TEXT NOT NULL,
  account_number TEXT NOT NULL DEFAULT '',
  service_name TEXT NOT NULL,
  transaction_type TEXT NOT NULL,
  amount BIGINT NOT NULL,
  payment_reference TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT '',
  issued_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'),
  issued_by_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'EXECUTED_POSTED'
);

CREATE TABLE IF NOT EXISTS reversals (
  id BIGSERIAL PRIMARY KEY,
  reversal_code TEXT UNIQUE NOT NULL,
  original_request_id BIGINT NOT NULL,
  original_receipt_number TEXT NOT NULL DEFAULT '',
  original_ledger_entry_id BIGINT NOT NULL,
  counter_ledger_entry_id BIGINT NOT NULL,
  amount BIGINT NOT NULL,
  reason TEXT NOT NULL,
  requested_by_id BIGINT NOT NULL DEFAULT 0,
  requested_by_name TEXT NOT NULL DEFAULT '',
  approved_by_id BIGINT NOT NULL DEFAULT 0,
  approved_by_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'POSTED',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS advisory_enquiries (
  id BIGSERIAL PRIMARY KEY,
  enquiry_code TEXT UNIQUE NOT NULL,
  service_type TEXT NOT NULL,
  reporting_category TEXT NOT NULL DEFAULT 'Advisory',
  applicant_name TEXT NOT NULL,
  applicant_phone TEXT NOT NULL,
  applicant_email TEXT NOT NULL DEFAULT '',
  organization_name TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  details_json TEXT NOT NULL DEFAULT '{}',
  assigned_staff_id BIGINT,
  assigned_staff_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'NEW',
  fee_request_id BIGINT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS communications_consent (
  id BIGSERIAL PRIMARY KEY,
  phone TEXT UNIQUE NOT NULL,
  member_id BIGINT,
  member_name TEXT NOT NULL DEFAULT '',
  sms_opt_in INTEGER NOT NULL DEFAULT 1,
  whatsapp_opt_in INTEGER NOT NULL DEFAULT 0,
  promotional_opt_in INTEGER NOT NULL DEFAULT 1,
  preferred_channel TEXT NOT NULL DEFAULT 'SMS',
  opted_out INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS message_templates (
  id BIGSERIAL PRIMARY KEY,
  template_code TEXT UNIQUE NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'SMS',
  body TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS message_campaigns (
  id BIGSERIAL PRIMARY KEY,
  campaign_code TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'SMS',
  template_id BIGINT,
  body TEXT NOT NULL,
  segment_filter_json TEXT NOT NULL DEFAULT '{}',
  recipient_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  created_by_id BIGINT NOT NULL DEFAULT 0,
  created_by_name TEXT NOT NULL DEFAULT '',
  approved_by_id BIGINT,
  approved_by_name TEXT NOT NULL DEFAULT '',
  scheduled_at TEXT NOT NULL DEFAULT '',
  executed_at TEXT NOT NULL DEFAULT '',
  rate_limit_per_min INTEGER NOT NULL DEFAULT 60,
  test_sent_at TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS message_deliveries (
  id BIGSERIAL PRIMARY KEY,
  campaign_id BIGINT,
  category TEXT NOT NULL,
  channel TEXT NOT NULL,
  recipient_phone TEXT NOT NULL,
  recipient_name TEXT NOT NULL DEFAULT '',
  template_version TEXT NOT NULL DEFAULT 'v1',
  message_body TEXT NOT NULL,
  sender_name TEXT NOT NULL DEFAULT '',
  approver_name TEXT NOT NULL DEFAULT '',
  provider_message_id TEXT NOT NULL DEFAULT '',
  delivery_status TEXT NOT NULL DEFAULT 'QUEUED',
  failure_reason TEXT NOT NULL DEFAULT '',
  related_receipt_number TEXT NOT NULL DEFAULT '',
  sent_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'),
  delivered_at TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS audit_events (
  id BIGSERIAL PRIMARY KEY,
  event_code TEXT NOT NULL,
  actor_id BIGINT NOT NULL DEFAULT 0,
  actor_name TEXT NOT NULL DEFAULT 'System',
  actor_role TEXT NOT NULL DEFAULT 'system',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS board_room_messages (
  id BIGSERIAL PRIMARY KEY,
  thread_code TEXT UNIQUE NOT NULL,
  parent_id BIGINT,
  sender_id BIGINT NOT NULL DEFAULT 0,
  sender_name TEXT NOT NULL DEFAULT '',
  sender_role TEXT NOT NULL DEFAULT 'operations',
  target_department TEXT NOT NULL DEFAULT 'all',
  priority TEXT NOT NULL DEFAULT 'normal',
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  reference_code TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'OPEN',
  resolved_by_name TEXT NOT NULL DEFAULT '',
  resolved_at TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS staff_group_messages (
  id BIGSERIAL PRIMARY KEY,
  message_code TEXT UNIQUE NOT NULL,
  channel TEXT NOT NULL DEFAULT 'general',
  sender_id BIGINT NOT NULL DEFAULT 0,
  sender_name TEXT NOT NULL DEFAULT '',
  sender_role TEXT NOT NULL DEFAULT 'operations',
  message TEXT NOT NULL DEFAULT '',
  reply_to_id BIGINT,
  reference_code TEXT NOT NULL DEFAULT '',
  attachment_url TEXT NOT NULL DEFAULT '',
  client_msg_id TEXT NOT NULL DEFAULT '',
  is_edited INTEGER NOT NULL DEFAULT 0,
  edited_at TEXT NOT NULL DEFAULT '',
  is_deleted INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT NOT NULL DEFAULT '',
  deleted_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS client_support_messages (
  id BIGSERIAL PRIMARY KEY,
  message_code TEXT UNIQUE NOT NULL,
  member_id BIGINT NOT NULL,
  member_name TEXT NOT NULL DEFAULT '',
  member_phone TEXT NOT NULL DEFAULT '',
  sender_type TEXT NOT NULL DEFAULT 'member',
  sender_id BIGINT NOT NULL DEFAULT 0,
  sender_name TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  attachment_url TEXT NOT NULL DEFAULT '',
  is_read_by_admin INTEGER NOT NULL DEFAULT 0,
  is_read_by_member INTEGER NOT NULL DEFAULT 0,
  client_msg_id TEXT NOT NULL DEFAULT '',
  is_edited INTEGER NOT NULL DEFAULT 0,
  edited_at TEXT NOT NULL DEFAULT '',
  is_deleted INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT NOT NULL DEFAULT '',
  deleted_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id BIGSERIAL PRIMARY KEY,
  account_type TEXT NOT NULL,
  user_id BIGINT NOT NULL,
  identifier TEXT NOT NULL DEFAULT '',
  code_hash TEXT NOT NULL,
  reset_token_hash TEXT NOT NULL DEFAULT '',
  delivery_channel TEXT NOT NULL DEFAULT 'code',
  issued_by TEXT NOT NULL DEFAULT 'self',
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  used_at TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS scheduled_appointments (
  id BIGSERIAL PRIMARY KEY,
  appointment_code TEXT UNIQUE NOT NULL,
  enquiry_id BIGINT,
  member_id BIGINT,
  client_name TEXT NOT NULL,
  client_phone TEXT NOT NULL,
  service_team TEXT NOT NULL DEFAULT 'advisory',
  consultation_type TEXT NOT NULL DEFAULT 'Advisory Consultation',
  topic TEXT NOT NULL DEFAULT 'Advisory Consultation',
  scheduled_for TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'SCHEDULED',
  ops_notes TEXT NOT NULL DEFAULT '',
  manager_notes TEXT NOT NULL DEFAULT '',
  created_by_id BIGINT NOT NULL DEFAULT 0,
  created_by_name TEXT NOT NULL DEFAULT '',
  confirmed_by_id BIGINT,
  confirmed_by_name TEXT NOT NULL DEFAULT '',
  confirmed_at TEXT NOT NULL DEFAULT '',
  manager_edited_by TEXT NOT NULL DEFAULT '',
  manager_edited_at TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS internal_expenses (
  id BIGSERIAL PRIMARY KEY,
  expense_code TEXT UNIQUE NOT NULL,
  category TEXT NOT NULL,
  accounting_scope TEXT NOT NULL DEFAULT 'DEPARTMENT',
  department TEXT NOT NULL DEFAULT 'operations',
  department_name TEXT NOT NULL DEFAULT '',
  staff_id BIGINT,
  staff_code TEXT NOT NULL DEFAULT '',
  staff_name TEXT NOT NULL DEFAULT '',
  amount BIGINT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'UGX',
  expense_date TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PENDING_MANAGER',
  requires_md_approval INTEGER NOT NULL DEFAULT 0,
  creator_id BIGINT NOT NULL DEFAULT 0,
  creator_name TEXT NOT NULL DEFAULT '',
  created_by_id BIGINT NOT NULL DEFAULT 0,
  created_by_name TEXT NOT NULL DEFAULT '',
  approver_id BIGINT,
  approver_name TEXT NOT NULL DEFAULT '',
  approver_role TEXT NOT NULL DEFAULT '',
  decision_reason TEXT NOT NULL DEFAULT '',
  approved_at TEXT NOT NULL DEFAULT '',
  posted_at TEXT NOT NULL DEFAULT '',
  manager_approver_id BIGINT,
  manager_approver_name TEXT NOT NULL DEFAULT '',
  md_approver_id BIGINT,
  md_approver_name TEXT NOT NULL DEFAULT '',
  approval_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS staff_tasks (
  id BIGSERIAL PRIMARY KEY,
  task_code TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT 'operations',
  assigned_department TEXT NOT NULL DEFAULT 'operations',
  service_team TEXT NOT NULL DEFAULT '',
  assigned_staff_id BIGINT,
  assigned_staff_name TEXT NOT NULL DEFAULT '',
  assigned_to_id BIGINT,
  assigned_to_name TEXT NOT NULL DEFAULT '',
  assigned_by_id BIGINT NOT NULL DEFAULT 0,
  assigned_by_name TEXT NOT NULL DEFAULT '',
  created_by_id BIGINT NOT NULL DEFAULT 0,
  created_by_name TEXT NOT NULL DEFAULT '',
  due_date TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'NORMAL',
  status TEXT NOT NULL DEFAULT 'OPEN',
  follow_up_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS system_alerts (
  id BIGSERIAL PRIMARY KEY,
  alert_code TEXT UNIQUE NOT NULL,
  alert_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'HIGH',
  scope TEXT NOT NULL DEFAULT 'staff',
  actor_type TEXT NOT NULL DEFAULT 'system',
  actor_id BIGINT,
  actor_name TEXT NOT NULL DEFAULT '',
  actor_identifier TEXT NOT NULL DEFAULT '',
  actor_role TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'OPEN',
  acknowledged_by TEXT NOT NULL DEFAULT '',
  acknowledged_at TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS partnership_projects (
  id BIGSERIAL PRIMARY KEY,
  project_code TEXT UNIQUE NOT NULL,
  project_name TEXT NOT NULL,
  partner_name TEXT NOT NULL DEFAULT '',
  project_type TEXT NOT NULL DEFAULT 'Equity Share',
  total_invested BIGINT NOT NULL DEFAULT 0,
  return_funds BIGINT NOT NULL DEFAULT 0,
  remaining_balance BIGINT NOT NULL DEFAULT 0,
  duration TEXT NOT NULL DEFAULT '',
  start_date TEXT NOT NULL DEFAULT '',
  end_date TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  notes TEXT NOT NULL DEFAULT '',
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS company_financial_records (
  id BIGSERIAL PRIMARY KEY,
  record_code TEXT UNIQUE NOT NULL,
  category TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'IN',
  amount BIGINT NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  counterparty TEXT NOT NULL DEFAULT '',
  record_date TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'POSTED',
  recorded_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS otp_verifications (
  id BIGSERIAL PRIMARY KEY,
  target TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'sms',
  purpose TEXT NOT NULL DEFAULT 'signup',
  code_hash TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
);
`;

export const PG_RLS_SQL = `
-- Security Hardening & Live Supabase Auth Access: Enable Row Level Security (RLS) on all tables
ALTER TABLE site_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE hero_slides ENABLE ROW LEVEL SECURITY;
ALTER TABLE testimonials ENABLE ROW LEVEL SECURITY;
ALTER TABLE investment_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public_cycles ENABLE ROW LEVEL SECURITY;
ALTER TABLE updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE members ENABLE ROW LEVEL SECURITY;
ALTER TABLE investments ENABLE ROW LEVEL SECURITY;
ALTER TABLE savings ENABLE ROW LEVEL SECURITY;
ALTER TABLE loans ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_cycles ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE deletion_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE media_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE cycle_exit_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_password_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE pwa_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE services_catalogue ENABLE ROW LEVEL SECURITY;
ALTER TABLE transaction_routing_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE transaction_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE reversals ENABLE ROW LEVEL SECURITY;
ALTER TABLE advisory_enquiries ENABLE ROW LEVEL SECURITY;
ALTER TABLE communications_consent ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE board_room_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_group_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE client_support_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE password_reset_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduled_appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE internal_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE partnership_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_financial_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE otp_verifications ENABLE ROW LEVEL SECURITY;

-- Role Privileges (enforced strictly by RLS below)
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON site_settings, hero_slides, testimonials, investment_plans, public_cycles, updates, services_catalogue TO anon;
GRANT INSERT ON service_requests, deletion_requests, advisory_enquiries TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  site_settings, admin_users, hero_slides, testimonials, investment_plans, public_cycles,
  updates, members, investments, savings, loans, member_cycles, service_requests,
  deletion_requests, media_files, cycle_exit_requests, client_notifications, client_password_changes,
  push_subscriptions, services_catalogue, transaction_routing_rules, accounts, account_applications,
  transaction_requests, finance_executions, ledger_entries, receipts, reversals, advisory_enquiries,
  communications_consent, message_templates, message_campaigns, message_deliveries, audit_events, board_room_messages,
  staff_group_messages, client_support_messages, password_reset_tokens, scheduled_appointments, internal_expenses, staff_tasks,
  system_alerts, partnership_projects, company_financial_records, otp_verifications
TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;

-- Security-Definer Role & Identity Helpers for Supabase Auth JWTs
CREATE OR REPLACE FUNCTION public.is_shimogy_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    (
      NULLIF(LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', ''))), '') IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.admin_users au
        WHERE LOWER(TRIM(COALESCE(au.email, ''))) = LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')))
          AND COALESCE(au.is_active, 1) = 1
      )
    )
    OR (
      COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
      AND NOT EXISTS (SELECT 1 FROM public.admin_users)
    );
$$;

CREATE OR REPLACE FUNCTION public.shimogy_member_id()
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id
  FROM public.members
  WHERE NULLIF(LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', ''))), '') IS NOT NULL
    AND LOWER(TRIM(COALESCE(email, ''))) = LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')))
  ORDER BY id ASC
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.shimogy_member_phone()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT phone
  FROM public.members
  WHERE NULLIF(LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', ''))), '') IS NOT NULL
    AND LOWER(TRIM(COALESCE(email, ''))) = LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')))
  ORDER BY id ASC
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.get_my_cycle_co_members()
RETURNS TABLE (cycle_name text, co_member_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH me AS (
    SELECT id, phone
    FROM public.members
    WHERE NULLIF(LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', ''))), '') IS NOT NULL
      AND LOWER(TRIM(COALESCE(email, ''))) = LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')))
    ORDER BY id ASC
    LIMIT 1
  ),
  my_cycles AS (
    SELECT DISTINCT LOWER(TRIM(mc.cycle_name)) AS ckey
    FROM public.member_cycles mc
    CROSS JOIN me
    WHERE mc.member_id = me.id OR mc.member_phone = me.phone
  )
  SELECT DISTINCT
    mc.cycle_name::text,
    COALESCE(NULLIF(m.name, ''), mc.member_name)::text AS co_member_name
  FROM public.member_cycles mc
  JOIN my_cycles myc ON LOWER(TRIM(mc.cycle_name)) = myc.ckey
  LEFT JOIN public.members m ON m.id = mc.member_id
  CROSS JOIN me
  WHERE LOWER(COALESCE(mc.status, 'active')) NOT IN ('exited', 'stopped')
    AND NOT (COALESCE(mc.member_id = me.id, false) OR (COALESCE(me.phone, '') <> '' AND mc.member_phone = me.phone))
    AND COALESCE(NULLIF(m.name, ''), mc.member_name) <> '';
$$;

REVOKE ALL ON FUNCTION public.is_shimogy_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.shimogy_member_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.shimogy_member_phone() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_cycle_co_members() FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.is_shimogy_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.shimogy_member_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.shimogy_member_phone() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_cycle_co_members() TO authenticated;

-- Public Catalog Read-Only Policies (for static hosts / REST reads)
DROP POLICY IF EXISTS "Public read site_settings" ON site_settings;
CREATE POLICY "Public read site_settings" ON site_settings FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Public read hero_slides" ON hero_slides;
CREATE POLICY "Public read hero_slides" ON hero_slides FOR SELECT TO anon, authenticated USING (is_active = 1);

DROP POLICY IF EXISTS "Public read testimonials" ON testimonials;
CREATE POLICY "Public read testimonials" ON testimonials FOR SELECT TO anon, authenticated USING (is_active = 1);

DROP POLICY IF EXISTS "Public read investment_plans" ON investment_plans;
CREATE POLICY "Public read investment_plans" ON investment_plans FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Public read public_cycles" ON public_cycles;
CREATE POLICY "Public read public_cycles" ON public_cycles FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Public read updates" ON updates;
CREATE POLICY "Public read updates" ON updates FOR SELECT TO anon, authenticated USING (status = 'published');

-- Public Write-Only Policies for Inbound Requests (no anonymous SELECT/UPDATE/DELETE)
DROP POLICY IF EXISTS "Public insert service_requests" ON service_requests;
CREATE POLICY "Public insert service_requests" ON service_requests FOR INSERT TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "Public insert deletion_requests" ON deletion_requests;
CREATE POLICY "Public insert deletion_requests" ON deletion_requests FOR INSERT TO anon, authenticated WITH CHECK (true);

-- Authenticated Admin Full Access Policies (verified via public.is_shimogy_admin())
DROP POLICY IF EXISTS "Admin full site_settings" ON site_settings;
CREATE POLICY "Admin full site_settings" ON site_settings FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin read admin_users" ON admin_users;
CREATE POLICY "Admin read admin_users" ON admin_users FOR SELECT TO authenticated USING (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin update own admin_users" ON admin_users;
DROP POLICY IF EXISTS "Admin update admin_users" ON admin_users;
CREATE POLICY "Admin update admin_users" ON admin_users FOR UPDATE TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin insert admin_users" ON admin_users;
CREATE POLICY "Admin insert admin_users" ON admin_users FOR INSERT TO authenticated WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin delete admin_users" ON admin_users;
CREATE POLICY "Admin delete admin_users" ON admin_users FOR DELETE TO authenticated USING (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full hero_slides" ON hero_slides;
CREATE POLICY "Admin full hero_slides" ON hero_slides FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full testimonials" ON testimonials;
CREATE POLICY "Admin full testimonials" ON testimonials FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full investment_plans" ON investment_plans;
CREATE POLICY "Admin full investment_plans" ON investment_plans FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full public_cycles" ON public_cycles;
CREATE POLICY "Admin full public_cycles" ON public_cycles FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full updates" ON updates;
CREATE POLICY "Admin full updates" ON updates FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full members" ON members;
CREATE POLICY "Admin full members" ON members FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full investments" ON investments;
CREATE POLICY "Admin full investments" ON investments FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full savings" ON savings;
CREATE POLICY "Admin full savings" ON savings FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full loans" ON loans;
CREATE POLICY "Admin full loans" ON loans FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full member_cycles" ON member_cycles;
CREATE POLICY "Admin full member_cycles" ON member_cycles FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full service_requests" ON service_requests;
CREATE POLICY "Admin full service_requests" ON service_requests FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full deletion_requests" ON deletion_requests;
CREATE POLICY "Admin full deletion_requests" ON deletion_requests FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full media_files" ON media_files;
CREATE POLICY "Admin full media_files" ON media_files FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full cycle_exit_requests" ON cycle_exit_requests;
CREATE POLICY "Admin full cycle_exit_requests" ON cycle_exit_requests FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full client_notifications" ON client_notifications;
CREATE POLICY "Admin full client_notifications" ON client_notifications FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full client_password_changes" ON client_password_changes;
CREATE POLICY "Admin full client_password_changes" ON client_password_changes FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full pwa_config" ON pwa_config;
CREATE POLICY "Admin full pwa_config" ON pwa_config FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full push_subscriptions" ON push_subscriptions;
CREATE POLICY "Admin full push_subscriptions" ON push_subscriptions FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Public read services_catalogue" ON services_catalogue;
CREATE POLICY "Public read services_catalogue" ON services_catalogue FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Admin full services_catalogue" ON services_catalogue;
CREATE POLICY "Admin full services_catalogue" ON services_catalogue FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full transaction_routing_rules" ON transaction_routing_rules;
CREATE POLICY "Admin full transaction_routing_rules" ON transaction_routing_rules FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full accounts" ON accounts;
CREATE POLICY "Admin full accounts" ON accounts FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full account_applications" ON account_applications;
CREATE POLICY "Admin full account_applications" ON account_applications FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full transaction_requests" ON transaction_requests;
CREATE POLICY "Admin full transaction_requests" ON transaction_requests FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full finance_executions" ON finance_executions;
CREATE POLICY "Admin full finance_executions" ON finance_executions FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full ledger_entries" ON ledger_entries;
CREATE POLICY "Admin full ledger_entries" ON ledger_entries FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full receipts" ON receipts;
CREATE POLICY "Admin full receipts" ON receipts FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full reversals" ON reversals;
CREATE POLICY "Admin full reversals" ON reversals FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Public insert advisory_enquiries" ON advisory_enquiries;
CREATE POLICY "Public insert advisory_enquiries" ON advisory_enquiries FOR INSERT TO anon, authenticated WITH CHECK (status = 'NEW');
DROP POLICY IF EXISTS "Admin full advisory_enquiries" ON advisory_enquiries;
CREATE POLICY "Admin full advisory_enquiries" ON advisory_enquiries FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full communications_consent" ON communications_consent;
CREATE POLICY "Admin full communications_consent" ON communications_consent FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full message_templates" ON message_templates;
CREATE POLICY "Admin full message_templates" ON message_templates FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full message_campaigns" ON message_campaigns;
CREATE POLICY "Admin full message_campaigns" ON message_campaigns FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full message_deliveries" ON message_deliveries;
CREATE POLICY "Admin full message_deliveries" ON message_deliveries FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full audit_events" ON audit_events;
CREATE POLICY "Admin full audit_events" ON audit_events FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full board_room_messages" ON board_room_messages;
CREATE POLICY "Admin full board_room_messages" ON board_room_messages FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full staff_group_messages" ON staff_group_messages;
CREATE POLICY "Admin full staff_group_messages" ON staff_group_messages FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full client_support_messages" ON client_support_messages;
CREATE POLICY "Admin full client_support_messages" ON client_support_messages FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full password_reset_tokens" ON password_reset_tokens;
CREATE POLICY "Admin full password_reset_tokens" ON password_reset_tokens FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full scheduled_appointments" ON scheduled_appointments;
CREATE POLICY "Admin full scheduled_appointments" ON scheduled_appointments FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full internal_expenses" ON internal_expenses;
CREATE POLICY "Admin full internal_expenses" ON internal_expenses FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

DROP POLICY IF EXISTS "Admin full staff_tasks" ON staff_tasks;
CREATE POLICY "Admin full staff_tasks" ON staff_tasks FOR ALL TO authenticated USING (public.is_shimogy_admin()) WITH CHECK (public.is_shimogy_admin());

-- Authenticated Client Self-Service Policies (strictly scoped to logged-in client)
DROP POLICY IF EXISTS "Client read own member" ON members;
CREATE POLICY "Client read own member" ON members FOR SELECT TO authenticated USING (id = public.shimogy_member_id());

DROP POLICY IF EXISTS "Client read own investments" ON investments;
CREATE POLICY "Client read own investments" ON investments FOR SELECT TO authenticated
  USING (member_id = public.shimogy_member_id() OR (member_id IS NULL AND COALESCE(public.shimogy_member_phone(), '') <> '' AND member_phone = public.shimogy_member_phone()));

DROP POLICY IF EXISTS "Client read own savings" ON savings;
CREATE POLICY "Client read own savings" ON savings FOR SELECT TO authenticated
  USING (member_id = public.shimogy_member_id() OR (member_id IS NULL AND COALESCE(public.shimogy_member_phone(), '') <> '' AND member_phone = public.shimogy_member_phone()));

DROP POLICY IF EXISTS "Client read own loans" ON loans;
CREATE POLICY "Client read own loans" ON loans FOR SELECT TO authenticated
  USING (member_id = public.shimogy_member_id() OR (member_id IS NULL AND COALESCE(public.shimogy_member_phone(), '') <> '' AND member_phone = public.shimogy_member_phone()));

DROP POLICY IF EXISTS "Client read own cycles" ON member_cycles;
CREATE POLICY "Client read own cycles" ON member_cycles FOR SELECT TO authenticated
  USING (member_id = public.shimogy_member_id() OR (member_id IS NULL AND COALESCE(public.shimogy_member_phone(), '') <> '' AND member_phone = public.shimogy_member_phone()));

DROP POLICY IF EXISTS "Client request own cycle exit" ON member_cycles;
CREATE POLICY "Client request own cycle exit" ON member_cycles FOR UPDATE TO authenticated
  USING (member_id = public.shimogy_member_id() OR (member_id IS NULL AND COALESCE(public.shimogy_member_phone(), '') <> '' AND member_phone = public.shimogy_member_phone()))
  WITH CHECK ((member_id = public.shimogy_member_id() OR (member_id IS NULL AND COALESCE(public.shimogy_member_phone(), '') <> '' AND member_phone = public.shimogy_member_phone())) AND status IN ('exit_pending', 'stopped'));

DROP POLICY IF EXISTS "Client read own exit requests" ON cycle_exit_requests;
CREATE POLICY "Client read own exit requests" ON cycle_exit_requests FOR SELECT TO authenticated
  USING (member_id = public.shimogy_member_id() OR (member_id IS NULL AND COALESCE(public.shimogy_member_phone(), '') <> '' AND member_phone = public.shimogy_member_phone()));

DROP POLICY IF EXISTS "Client insert own exit requests" ON cycle_exit_requests;
CREATE POLICY "Client insert own exit requests" ON cycle_exit_requests FOR INSERT TO authenticated
  WITH CHECK ((member_id = public.shimogy_member_id() OR (member_id IS NULL AND COALESCE(public.shimogy_member_phone(), '') <> '' AND member_phone = public.shimogy_member_phone())) AND status = 'pending');

DROP POLICY IF EXISTS "Client read own notifications" ON client_notifications;
CREATE POLICY "Client read own notifications" ON client_notifications FOR SELECT TO authenticated
  USING (member_id = public.shimogy_member_id() OR (member_id IS NULL AND COALESCE(public.shimogy_member_phone(), '') <> '' AND member_phone = public.shimogy_member_phone()));

DROP POLICY IF EXISTS "Client mark own notifications read" ON client_notifications;
CREATE POLICY "Client mark own notifications read" ON client_notifications FOR UPDATE TO authenticated
  USING (member_id = public.shimogy_member_id() OR (member_id IS NULL AND COALESCE(public.shimogy_member_phone(), '') <> '' AND member_phone = public.shimogy_member_phone()))
  WITH CHECK ((member_id = public.shimogy_member_id() OR (member_id IS NULL AND COALESCE(public.shimogy_member_phone(), '') <> '' AND member_phone = public.shimogy_member_phone())) AND is_read = 1);

DROP POLICY IF EXISTS "Client read own client_support_messages" ON client_support_messages;
CREATE POLICY "Client read own client_support_messages" ON client_support_messages FOR SELECT TO authenticated
  USING (member_id = public.shimogy_member_id());

DROP POLICY IF EXISTS "Client insert own client_support_messages" ON client_support_messages;
CREATE POLICY "Client insert own client_support_messages" ON client_support_messages FOR INSERT TO authenticated
  WITH CHECK (member_id = public.shimogy_member_id() AND sender_type = 'member');

DROP POLICY IF EXISTS "Client mark own client_support_messages read" ON client_support_messages;
DROP POLICY IF EXISTS "Client update own client_support_messages" ON client_support_messages;
CREATE POLICY "Client update own client_support_messages" ON client_support_messages FOR UPDATE TO authenticated
  USING (member_id = public.shimogy_member_id())
  WITH CHECK (member_id = public.shimogy_member_id());

DROP POLICY IF EXISTS "Client read own accounts" ON accounts;
CREATE POLICY "Client read own accounts" ON accounts FOR SELECT TO authenticated
  USING (member_id = public.shimogy_member_id());

DROP POLICY IF EXISTS "Client read own receipts" ON receipts;
CREATE POLICY "Client read own receipts" ON receipts FOR SELECT TO authenticated
  USING (member_id = public.shimogy_member_id());

DROP POLICY IF EXISTS "Client read own transaction_requests" ON transaction_requests;
CREATE POLICY "Client read own transaction_requests" ON transaction_requests FOR SELECT TO authenticated
  USING (member_id = public.shimogy_member_id());

-- Column-level guards on direct PostgREST authenticated updates (cannot escalate immutable cycle/notification fields)
CREATE OR REPLACE FUNCTION public.shimogy_guard_member_cycle_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') AND NOT public.is_shimogy_admin() THEN
    IF NEW.id IS DISTINCT FROM OLD.id
      OR NEW.member_id IS DISTINCT FROM OLD.member_id
      OR NEW.member_phone IS DISTINCT FROM OLD.member_phone
      OR NEW.member_name IS DISTINCT FROM OLD.member_name
      OR NEW.cycle_name IS DISTINCT FROM OLD.cycle_name
      OR NEW.contribution IS DISTINCT FROM OLD.contribution
      OR NEW.payout_duration IS DISTINCT FROM OLD.payout_duration
      OR NEW.number_of_members IS DISTINCT FROM OLD.number_of_members
      OR NEW.cycle_number IS DISTINCT FROM OLD.cycle_number
      OR NEW.cycle_type IS DISTINCT FROM OLD.cycle_type
      OR NEW.join_date IS DISTINCT FROM OLD.join_date
      OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Only status transition is permitted from client session.';
    END IF;
    IF LOWER(COALESCE(OLD.status, 'active')) <> 'active' OR LOWER(COALESCE(NEW.status, '')) NOT IN ('exit_pending', 'stopped') THEN
      RAISE EXCEPTION 'Invalid client cycle status transition.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_shimogy_guard_member_cycle_update ON public.member_cycles;
CREATE TRIGGER trg_shimogy_guard_member_cycle_update
  BEFORE UPDATE ON public.member_cycles
  FOR EACH ROW
  EXECUTE FUNCTION public.shimogy_guard_member_cycle_update();

CREATE OR REPLACE FUNCTION public.shimogy_guard_notification_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') AND NOT public.is_shimogy_admin() THEN
    IF NEW.id IS DISTINCT FROM OLD.id
      OR NEW.member_id IS DISTINCT FROM OLD.member_id
      OR NEW.member_phone IS DISTINCT FROM OLD.member_phone
      OR NEW.notif_type IS DISTINCT FROM OLD.notif_type
      OR NEW.cycle_name IS DISTINCT FROM OLD.cycle_name
      OR NEW.title IS DISTINCT FROM OLD.title
      OR NEW.message IS DISTINCT FROM OLD.message
      OR NEW.created_at IS DISTINCT FROM OLD.created_at
      OR COALESCE(NEW.is_read, 0) <> 1 THEN
      RAISE EXCEPTION 'Clients may only mark own notifications as read.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_shimogy_guard_notification_update ON public.client_notifications;
CREATE TRIGGER trg_shimogy_guard_notification_update
  BEFORE UPDATE ON public.client_notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.shimogy_guard_notification_update();

CREATE OR REPLACE FUNCTION public.shimogy_guard_support_message_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') AND NOT public.is_shimogy_admin() THEN
    IF NEW.id IS DISTINCT FROM OLD.id
      OR NEW.message_code IS DISTINCT FROM OLD.message_code
      OR NEW.member_id IS DISTINCT FROM OLD.member_id
      OR NEW.member_name IS DISTINCT FROM OLD.member_name
      OR NEW.member_phone IS DISTINCT FROM OLD.member_phone
      OR NEW.sender_type IS DISTINCT FROM OLD.sender_type
      OR NEW.sender_id IS DISTINCT FROM OLD.sender_id
      OR NEW.sender_name IS DISTINCT FROM OLD.sender_name
      OR NEW.client_msg_id IS DISTINCT FROM OLD.client_msg_id
      OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Immutable chat metadata cannot be modified by client session.';
    END IF;
    IF LOWER(COALESCE(OLD.sender_type, '')) = 'admin' THEN
      IF NEW.message IS DISTINCT FROM OLD.message
        OR NEW.is_edited IS DISTINCT FROM OLD.is_edited
        OR NEW.is_deleted IS DISTINCT FROM OLD.is_deleted
        OR COALESCE(NEW.is_read_by_member, 0) <> 1 THEN
        RAISE EXCEPTION 'Clients may only mark incoming admin messages as read.';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_shimogy_guard_support_message_update ON public.client_support_messages;
CREATE TRIGGER trg_shimogy_guard_support_message_update
  BEFORE UPDATE ON public.client_support_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.shimogy_guard_support_message_update();

-- Cross-Device Client Portal RPCs (Phone/Email + Admin-Assigned Password via auth_sessions)
CREATE OR REPLACE FUNCTION public.shimogy_verify_pg_pass(p_password text, p_pg_hash text, p_legacy_hash text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_salt text;
  v_expected text;
  v_calc text;
BEGIN
  IF COALESCE(p_password, '') = '' THEN
    RETURN false;
  END IF;
  IF (COALESCE(p_pg_hash, '') LIKE '$2a$%' OR COALESCE(p_pg_hash, '') LIKE '$2b$%' OR COALESCE(p_pg_hash, '') LIKE '$2y$%') THEN
    IF crypt(p_password, p_pg_hash) = p_pg_hash THEN
      RETURN true;
    END IF;
  END IF;
  IF (COALESCE(p_legacy_hash, '') LIKE '$2a$%' OR COALESCE(p_legacy_hash, '') LIKE '$2b$%' OR COALESCE(p_legacy_hash, '') LIKE '$2y$%') THEN
    IF crypt(p_password, p_legacy_hash) = p_legacy_hash THEN
      RETURN true;
    END IF;
  END IF;
  IF COALESCE(p_pg_hash, '') LIKE 'sha256:%:%' THEN
    v_salt := split_part(p_pg_hash, ':', 2);
    v_expected := split_part(p_pg_hash, ':', 3);
    IF v_salt <> '' AND v_expected <> '' THEN
      v_calc := encode(digest(convert_to(v_salt || ':' || p_password, 'UTF8'), 'sha256'), 'hex');
      IF v_calc = v_expected THEN
        RETURN true;
      END IF;
    END IF;
  END IF;
  IF COALESCE(p_legacy_hash, '') LIKE 'sha256:%:%' THEN
    v_salt := split_part(p_legacy_hash, ':', 2);
    v_expected := split_part(p_legacy_hash, ':', 3);
    IF v_salt <> '' AND v_expected <> '' THEN
      v_calc := encode(digest(convert_to(v_salt || ':' || p_password, 'UTF8'), 'sha256'), 'hex');
      IF v_calc = v_expected THEN
        RETURN true;
      END IF;
    END IF;
  END IF;
  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_member_portal_login(p_identifier text, p_password text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_raw text := TRIM(COALESCE(p_identifier, ''));
  v_digits text;
  v_norm_phone text;
  v_is_email boolean;
  rec record;
  v_token text;
  v_now text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_exp text := to_char((now() AT TIME ZONE 'utc') + interval '7 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
BEGIN
  IF v_raw = '' OR COALESCE(p_password, '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Phone number (or email) and password are required.');
  END IF;

  v_is_email := (position('@' in v_raw) > 0);
  v_digits := regexp_replace(v_raw, '[^0-9]', '', 'g');
  IF v_digits LIKE '256%' AND length(v_digits) >= 12 THEN
    v_norm_phone := '0' || substr(v_digits, 4);
  ELSIF v_digits <> '' THEN
    v_norm_phone := v_digits;
  ELSE
    v_norm_phone := v_raw;
  END IF;

  FOR rec IN
    SELECT *
    FROM public.members
    WHERE (v_is_email AND LOWER(TRIM(email)) = LOWER(v_raw))
       OR (NOT v_is_email AND (phone = v_norm_phone OR phone = v_raw))
    ORDER BY id ASC
  LOOP
    IF public.shimogy_verify_pg_pass(p_password, rec.pg_pass_hash, rec.password_hash) THEN
      v_token := 'pg_mem_' || encode(gen_random_bytes(24), 'hex');
      DELETE FROM public.auth_sessions WHERE expires_at <= v_now;
      INSERT INTO public.auth_sessions (token, role, user_id, identifier, expires_at)
      VALUES (v_token, 'member', rec.id, rec.phone, v_exp);
      RETURN jsonb_build_object('ok', true, 'token', v_token, 'member_id', rec.id);
    END IF;
  END LOOP;

  -- Check if caller has a pending/returned/rejected self-signup application
  FOR rec IN
    SELECT application_code, status, review_feedback, review_reason, password_hash, pg_pass_hash
    FROM public.account_applications
    WHERE (v_is_email AND LOWER(TRIM(email)) = LOWER(v_raw))
       OR (NOT v_is_email AND (primary_phone = v_norm_phone OR primary_phone = v_raw))
    ORDER BY id DESC
    LIMIT 1
  LOOP
    IF LOWER(COALESCE(rec.status, '')) <> 'activated'
       AND public.shimogy_verify_pg_pass(p_password, rec.pg_pass_hash, rec.password_hash) THEN
      RETURN jsonb_build_object(
        'ok', false,
        'pendingApproval', true,
        'status', rec.status,
        'application_code', rec.application_code,
        'feedback', COALESCE(NULLIF(rec.review_feedback, ''), rec.review_reason, ''),
        'error', CASE
          WHEN UPPER(COALESCE(rec.status, '')) = 'REJECTED' THEN 'Your account signup application was declined. Check admin feedback below.'
          WHEN UPPER(COALESCE(rec.status, '')) = 'RETURNED_FOR_CORRECTION' THEN 'Admin requested corrections on your signup application.'
          ELSE 'Your signup application is awaiting SHIMOGY Admin approval.'
        END
      );
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', false, 'error', 'Invalid phone/email or password.');
END;
$$;

CREATE OR REPLACE FUNCTION public.member_portal_get_profile(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_now text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_member_id bigint;
  v_mem public.members%ROWTYPE;
  v_phone text;
  v_invs jsonb;
  v_savs jsonb;
  v_loans jsonb;
  v_cycles jsonb;
  v_notifs jsonb;
BEGIN
  SELECT user_id INTO v_member_id
  FROM public.auth_sessions
  WHERE token = COALESCE(p_token, '') AND role = 'member' AND expires_at > v_now
  LIMIT 1;

  IF v_member_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'error', 'Session expired. Please sign in again.');
  END IF;

  SELECT * INTO v_mem FROM public.members WHERE id = v_member_id LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', 'Client account not found.');
  END IF;

  v_phone := COALESCE(v_mem.phone, '');

  SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.id DESC), '[]'::jsonb) INTO v_invs
  FROM public.investments t
  WHERE t.member_id = v_member_id OR (t.member_id IS NULL AND v_phone <> '' AND t.member_phone = v_phone);

  SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.id DESC), '[]'::jsonb) INTO v_savs
  FROM public.savings t
  WHERE t.member_id = v_member_id OR (t.member_id IS NULL AND v_phone <> '' AND t.member_phone = v_phone);

  SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.id DESC), '[]'::jsonb) INTO v_loans
  FROM public.loans t
  WHERE t.member_id = v_member_id OR (t.member_id IS NULL AND v_phone <> '' AND t.member_phone = v_phone);

  SELECT COALESCE(jsonb_agg((
    to_jsonb(c) || jsonb_build_object(
      'co_members',
      COALESCE((
        SELECT jsonb_agg(DISTINCT COALESCE(NULLIF(m2.name, ''), p2.member_name) ORDER BY COALESCE(NULLIF(m2.name, ''), p2.member_name))
        FROM public.member_cycles p2
        LEFT JOIN public.members m2 ON m2.id = p2.member_id
        WHERE LOWER(TRIM(p2.cycle_name)) = LOWER(TRIM(c.cycle_name))
          AND LOWER(COALESCE(p2.status, 'active')) NOT IN ('exited', 'stopped')
          AND NOT (COALESCE(p2.member_id = v_member_id, false) OR (v_phone <> '' AND p2.member_phone = v_phone))
          AND COALESCE(NULLIF(m2.name, ''), p2.member_name) <> ''
      ), '[]'::jsonb)
    )
  ) ORDER BY c.id DESC), '[]'::jsonb) INTO v_cycles
  FROM public.member_cycles c
  WHERE c.member_id = v_member_id OR (c.member_id IS NULL AND v_phone <> '' AND c.member_phone = v_phone);

  SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.id DESC), '[]'::jsonb) INTO v_notifs
  FROM (
    SELECT *
    FROM public.client_notifications n
    WHERE n.member_id = v_member_id OR (n.member_id IS NULL AND v_phone <> '' AND n.member_phone = v_phone)
    ORDER BY n.id DESC
    LIMIT 30
  ) t;

  RETURN jsonb_build_object(
    'ok', true,
    'member', (
      (to_jsonb(v_mem) - 'password_hash' - 'pg_pass_hash') ||
      jsonb_build_object(
        'investments', v_invs,
        'savings', v_savs,
        'loans', v_loans,
        'cycles', v_cycles,
        'notifications', v_notifs,
        'accounts', COALESCE((
          SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id DESC)
          FROM public.accounts a
          WHERE a.member_id = v_member_id
        ), '[]'::jsonb),
        'receipts', COALESCE((
          SELECT jsonb_agg(to_jsonb(rc) ORDER BY rc.id DESC)
          FROM (
            SELECT * FROM public.receipts
            WHERE member_id = v_member_id AND status IN ('EXECUTED_POSTED', 'REVERSED')
            ORDER BY id DESC LIMIT 40
          ) rc
        ), '[]'::jsonb),
        'transaction_requests', COALESCE((
          SELECT jsonb_agg(to_jsonb(tr) ORDER BY tr.id DESC)
          FROM (
            SELECT * FROM public.transaction_requests
            WHERE member_id = v_member_id
            ORDER BY id DESC LIMIT 40
          ) tr
        ), '[]'::jsonb),
        'service_requests', COALESCE((
          SELECT jsonb_agg(to_jsonb(sr) ORDER BY sr.id DESC)
          FROM (
            SELECT * FROM public.service_requests
            WHERE v_phone <> '' AND applicant_phone = v_phone
            ORDER BY id DESC LIMIT 40
          ) sr
        ), '[]'::jsonb),
        'account_applications', COALESCE((
          SELECT jsonb_agg(to_jsonb(aa) ORDER BY aa.id DESC)
          FROM (
            SELECT id, application_code, product_type, status, generated_account_number, review_feedback, review_reason, created_at, updated_at
            FROM public.account_applications
            WHERE member_id = v_member_id OR (v_phone <> '' AND primary_phone = v_phone)
            ORDER BY id DESC LIMIT 20
          ) aa
        ), '[]'::jsonb),
        'comm_consent', COALESCE((
          SELECT to_jsonb(cc)
          FROM public.communications_consent cc
          WHERE cc.member_id = v_member_id OR (v_phone <> '' AND cc.phone = v_phone)
          LIMIT 1
        ), jsonb_build_object(
          'phone', v_phone,
          'sms_opt_in', 1,
          'whatsapp_opt_in', 0,
          'promotional_opt_in', 1,
          'preferred_channel', 'SMS',
          'opted_out', 0
        ))
      )
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.member_portal_change_password(p_token text, p_current_password text, p_new_password text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_now_iso text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_now text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS');
  v_member_id bigint;
  v_mem public.members%ROWTYPE;
  v_salt text;
  v_hash text;
BEGIN
  SELECT user_id INTO v_member_id
  FROM public.auth_sessions
  WHERE token = COALESCE(p_token, '') AND role = 'member' AND expires_at > v_now_iso
  LIMIT 1;

  IF v_member_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'error', 'Session expired. Please sign in again.');
  END IF;

  IF length(COALESCE(p_new_password, '')) < 4 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'New password must be at least 4 characters.');
  END IF;

  SELECT * INTO v_mem FROM public.members WHERE id = v_member_id LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', 'Client account not found.');
  END IF;

  IF NOT public.shimogy_verify_pg_pass(p_current_password, v_mem.pg_pass_hash, v_mem.password_hash) THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Current password is incorrect.');
  END IF;

  v_hash := crypt(p_new_password, gen_salt('bf', 10));

  UPDATE public.members
  SET pg_pass_hash = v_hash,
      password_hash = v_hash,
      password_updated_at = v_now,
      password_changed_by = 'Client'
  WHERE id = v_member_id;

  DELETE FROM public.auth_sessions
  WHERE role = 'member' AND user_id = v_member_id AND token <> COALESCE(p_token, '');

  INSERT INTO public.client_password_changes (member_id, member_name, member_phone, member_email, changed_by, change_source, change_note, changed_at)
  VALUES (v_mem.id, v_mem.name, v_mem.phone, v_mem.email, 'Client', 'client_portal', 'Client updated their password via Client Dashboard.', v_now);

  RETURN jsonb_build_object('ok', true, 'updated_at', v_now);
END;
$$;

CREATE OR REPLACE FUNCTION public.member_portal_cycle_action(p_token text, p_cycle_id bigint, p_action text, p_reason text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_now_iso text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_member_id bigint;
  v_mem public.members%ROWTYPE;
  v_cyc public.member_cycles%ROWTYPE;
  v_act text := LOWER(COALESCE(p_action, ''));
  v_st text;
  v_has_peers boolean;
BEGIN
  SELECT user_id INTO v_member_id
  FROM public.auth_sessions
  WHERE token = COALESCE(p_token, '') AND role = 'member' AND expires_at > v_now_iso
  LIMIT 1;

  IF v_member_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'error', 'Authentication required.');
  END IF;
  IF v_act NOT IN ('exit', 'stop') THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Valid action (exit or stop) is required.');
  END IF;

  SELECT * INTO v_mem FROM public.members WHERE id = v_member_id LIMIT 1;
  SELECT * INTO v_cyc FROM public.member_cycles WHERE id = p_cycle_id LIMIT 1;
  IF NOT FOUND OR v_mem.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', 'Cycle record not found.');
  END IF;
  IF NOT (v_cyc.member_id = v_member_id OR (v_cyc.member_id IS NULL AND v_mem.phone <> '' AND v_cyc.member_phone = v_mem.phone)) THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'You are not authorized to modify this cycle.');
  END IF;

  v_st := LOWER(COALESCE(v_cyc.status, 'active'));
  IF v_st IN ('exited', 'stopped', 'completed') THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'This cycle has already been closed.');
  END IF;
  IF v_st = 'exit_pending' THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'Your cycle exit request is already awaiting admin approval.');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.member_cycles p
    WHERE LOWER(TRIM(p.cycle_name)) = LOWER(TRIM(v_cyc.cycle_name))
      AND LOWER(COALESCE(p.status, 'active')) NOT IN ('exited', 'stopped')
      AND NOT (COALESCE(p.member_id = v_member_id, false) OR (v_mem.phone <> '' AND p.member_phone = v_mem.phone))
  ) INTO v_has_peers;

  IF v_act = 'stop' AND NOT v_has_peers THEN
    UPDATE public.member_cycles SET status = 'stopped' WHERE id = p_cycle_id;
    RETURN jsonb_build_object('ok', true, 'status', 'stopped', 'pendingApproval', false, 'message', 'Custom cycle stopped successfully.');
  END IF;

  UPDATE public.member_cycles SET status = 'exit_pending' WHERE id = p_cycle_id;
  IF NOT EXISTS (SELECT 1 FROM public.cycle_exit_requests WHERE member_cycle_id = p_cycle_id AND status = 'pending') THEN
    INSERT INTO public.cycle_exit_requests (member_cycle_id, member_id, member_phone, member_name, cycle_name, cycle_type, action_type, reason, status)
    VALUES (
      p_cycle_id,
      v_mem.id,
      v_mem.phone,
      COALESCE(NULLIF(v_mem.name, ''), v_cyc.member_name, 'Client'),
      COALESCE(v_cyc.cycle_name, ''),
      CASE WHEN LOWER(COALESCE(v_cyc.cycle_type, 'public')) = 'custom' THEN 'custom' ELSE 'public' END,
      v_act,
      LEFT(TRIM(COALESCE(p_reason, '')), 500),
      'pending'
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'status', 'exit_pending', 'pendingApproval', true, 'message', 'Cycle exit request submitted. It will take effect once accepted by Admin.');
END;
$$;

CREATE OR REPLACE FUNCTION public.member_portal_mark_notif_read(p_token text, p_notif_id bigint DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_now_iso text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_member_id bigint;
  v_phone text;
BEGIN
  SELECT user_id INTO v_member_id
  FROM public.auth_sessions
  WHERE token = COALESCE(p_token, '') AND role = 'member' AND expires_at > v_now_iso
  LIMIT 1;

  IF v_member_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'error', 'Authentication required.');
  END IF;

  SELECT COALESCE(phone, '') INTO v_phone FROM public.members WHERE id = v_member_id LIMIT 1;

  IF COALESCE(p_notif_id, 0) <= 0 THEN
    UPDATE public.client_notifications
    SET is_read = 1
    WHERE member_id = v_member_id OR (member_id IS NULL AND v_phone <> '' AND member_phone = v_phone);
  ELSE
    UPDATE public.client_notifications
    SET is_read = 1
    WHERE id = p_notif_id
      AND (member_id = v_member_id OR (member_id IS NULL AND v_phone <> '' AND member_phone = v_phone));
  END IF;

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.member_portal_get_support_chat(p_token text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_now_iso text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_member_id bigint;
  v_msgs jsonb := '[]'::jsonb;
  v_unread integer := 0;
BEGIN
  IF COALESCE(TRIM(p_token), '') <> '' THEN
    SELECT user_id INTO v_member_id
    FROM public.auth_sessions
    WHERE token = p_token AND role = 'member' AND expires_at > v_now_iso
    LIMIT 1;
  ELSE
    v_member_id := public.shimogy_member_id();
  END IF;
  IF v_member_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'error', 'Authentication required.');
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY t.id ASC), '[]'::jsonb)
  INTO v_msgs
  FROM (
    SELECT *
    FROM public.client_support_messages
    WHERE member_id = v_member_id
    ORDER BY id ASC
    LIMIT 200
  ) t;

  SELECT COUNT(*)::integer INTO v_unread
  FROM public.client_support_messages
  WHERE member_id = v_member_id AND sender_type = 'admin' AND COALESCE(is_read_by_member, 0) = 0;

  RETURN jsonb_build_object('ok', true, 'messages', v_msgs, 'unreadCount', COALESCE(v_unread, 0));
END;
$$;

CREATE OR REPLACE FUNCTION public.member_portal_send_support_chat(p_token text DEFAULT '', p_message text DEFAULT '', p_client_msg_id text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_now_iso text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_now_ts text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS');
  v_member_id bigint;
  v_mem public.members%ROWTYPE;
  v_msg text := LEFT(TRIM(COALESCE(p_message, '')), 2000);
  v_cid text := LEFT(TRIM(COALESCE(p_client_msg_id, '')), 80);
  v_existing public.client_support_messages%ROWTYPE;
  v_saved public.client_support_messages%ROWTYPE;
  v_code text;
BEGIN
  IF COALESCE(TRIM(p_token), '') <> '' THEN
    SELECT user_id INTO v_member_id
    FROM public.auth_sessions
    WHERE token = p_token AND role = 'member' AND expires_at > v_now_iso
    LIMIT 1;
  ELSE
    v_member_id := public.shimogy_member_id();
  END IF;
  IF v_member_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'error', 'Authentication required.');
  END IF;
  IF v_msg = '' THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Message cannot be empty.');
  END IF;

  SELECT * INTO v_mem FROM public.members WHERE id = v_member_id LIMIT 1;
  IF v_mem.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', 'Client account not found.');
  END IF;

  IF v_cid <> '' THEN
    SELECT * INTO v_existing
    FROM public.client_support_messages
    WHERE member_id = v_mem.id AND sender_type = 'member' AND client_msg_id = v_cid
    LIMIT 1;
    IF v_existing.id IS NOT NULL THEN
      RETURN jsonb_build_object('ok', true, 'duplicate', true, 'message', to_jsonb(v_existing));
    END IF;
  END IF;

  v_code := 'CSM-' || UPPER(encode(gen_random_bytes(5), 'hex'));
  INSERT INTO public.client_support_messages (
    message_code, member_id, member_name, member_phone, sender_type, sender_id, sender_name,
    message, attachment_url, is_read_by_admin, is_read_by_member, client_msg_id,
    is_edited, edited_at, is_deleted, deleted_at, deleted_by_name, created_at
  ) VALUES (
    v_code, v_mem.id, COALESCE(v_mem.name, 'Client'), COALESCE(v_mem.phone, ''), 'member', v_mem.id, COALESCE(v_mem.name, 'Client'),
    v_msg, '', 0, 1, v_cid,
    0, '', 0, '', '', v_now_ts
  ) RETURNING * INTO v_saved;

  RETURN jsonb_build_object('ok', true, 'message', to_jsonb(v_saved));
END;
$$;

CREATE OR REPLACE FUNCTION public.member_portal_edit_support_chat(p_token text DEFAULT '', p_message_id bigint DEFAULT 0, p_message text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_now_iso text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_now_ts text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS');
  v_member_id bigint;
  v_msg text := LEFT(TRIM(COALESCE(p_message, '')), 2000);
  v_row public.client_support_messages%ROWTYPE;
  v_saved public.client_support_messages%ROWTYPE;
BEGIN
  IF COALESCE(TRIM(p_token), '') <> '' THEN
    SELECT user_id INTO v_member_id
    FROM public.auth_sessions
    WHERE token = p_token AND role = 'member' AND expires_at > v_now_iso
    LIMIT 1;
  ELSE
    v_member_id := public.shimogy_member_id();
  END IF;
  IF v_member_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'error', 'Authentication required.');
  END IF;
  IF v_msg = '' THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Message cannot be empty.');
  END IF;

  SELECT * INTO v_row FROM public.client_support_messages WHERE id = COALESCE(p_message_id, 0) LIMIT 1;
  IF v_row.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', 'Message not found.');
  END IF;
  IF v_row.member_id <> v_member_id OR LOWER(COALESCE(v_row.sender_type, '')) <> 'member' THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'You can only edit your own sent messages.');
  END IF;
  IF COALESCE(v_row.is_deleted, 0) = 1 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Deleted messages cannot be edited.');
  END IF;

  UPDATE public.client_support_messages
  SET message = v_msg, is_edited = 1, edited_at = v_now_ts
  WHERE id = v_row.id
  RETURNING * INTO v_saved;

  RETURN jsonb_build_object('ok', true, 'message', to_jsonb(v_saved));
END;
$$;

CREATE OR REPLACE FUNCTION public.member_portal_delete_support_chat(p_token text DEFAULT '', p_message_id bigint DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_now_iso text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_now_ts text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS');
  v_member_id bigint;
  v_mem_name text := 'Client';
  v_row public.client_support_messages%ROWTYPE;
  v_saved public.client_support_messages%ROWTYPE;
BEGIN
  IF COALESCE(TRIM(p_token), '') <> '' THEN
    SELECT user_id INTO v_member_id
    FROM public.auth_sessions
    WHERE token = p_token AND role = 'member' AND expires_at > v_now_iso
    LIMIT 1;
  ELSE
    v_member_id := public.shimogy_member_id();
  END IF;
  IF v_member_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'error', 'Authentication required.');
  END IF;

  SELECT COALESCE(NULLIF(name, ''), 'Client') INTO v_mem_name FROM public.members WHERE id = v_member_id LIMIT 1;
  SELECT * INTO v_row FROM public.client_support_messages WHERE id = COALESCE(p_message_id, 0) LIMIT 1;
  IF v_row.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', 'Message not found.');
  END IF;
  IF v_row.member_id <> v_member_id OR LOWER(COALESCE(v_row.sender_type, '')) <> 'member' THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'You can only delete your own sent messages.');
  END IF;

  UPDATE public.client_support_messages
  SET message = 'This message was deleted', attachment_url = '', is_deleted = 1, deleted_at = v_now_ts, deleted_by_name = v_mem_name
  WHERE id = v_row.id
  RETURNING * INTO v_saved;

  RETURN jsonb_build_object('ok', true, 'message', to_jsonb(v_saved));
END;
$$;

CREATE OR REPLACE FUNCTION public.member_portal_mark_support_chat_read(p_token text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_now_iso text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_member_id bigint;
BEGIN
  IF COALESCE(TRIM(p_token), '') <> '' THEN
    SELECT user_id INTO v_member_id
    FROM public.auth_sessions
    WHERE token = p_token AND role = 'member' AND expires_at > v_now_iso
    LIMIT 1;
  ELSE
    v_member_id := public.shimogy_member_id();
  END IF;
  IF v_member_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'error', 'Authentication required.');
  END IF;

  UPDATE public.client_support_messages
  SET is_read_by_member = 1
  WHERE member_id = v_member_id AND sender_type = 'admin' AND COALESCE(is_read_by_member, 0) = 0;

  RETURN jsonb_build_object('ok', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.public_submit_client_signup(
  p_full_name text,
  p_phone text,
  p_email text,
  p_location text,
  p_product_type text,
  p_password text DEFAULT '',
  p_national_id text DEFAULT '',
  p_occupation text DEFAULT '',
  p_auth_provider text DEFAULT 'password',
  p_age_confirmed boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_name text := LEFT(TRIM(COALESCE(p_full_name, '')), 120);
  v_raw_phone text := TRIM(COALESCE(p_phone, ''));
  v_digits text;
  v_phone text;
  v_email text := LEFT(LOWER(TRIM(COALESCE(p_email, ''))), 160);
  v_loc text := LEFT(TRIM(COALESCE(p_location, '')), 180);
  v_prod text := LEFT(TRIM(COALESCE(p_product_type, 'Secure Savings')), 80);
  v_prov text := CASE WHEN LOWER(COALESCE(p_auth_provider, 'password')) = 'google' THEN 'google' ELSE 'password' END;
  v_raw_pass text := COALESCE(p_password, '');
  v_hash text := '';
  v_code text;
  v_now text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS');
  v_existing_id bigint;
  v_team text := CASE
    WHEN LOWER(v_prod) LIKE '%loan%' THEN 'smart_loans'
    WHEN LOWER(v_prod) LIKE '%cycle%' THEN 'smart_cycles'
    WHEN LOWER(v_prod) LIKE '%invest%' THEN 'investments'
    ELSE 'savings'
  END;
BEGIN
  IF length(v_name) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Full legal name is required.');
  END IF;
  IF NOT COALESCE(p_age_confirmed, true) THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'You must confirm age 18+ or guardian consent.');
  END IF;

  v_digits := regexp_replace(v_raw_phone, '[^0-9]', '', 'g');
  IF v_digits LIKE '256%' AND length(v_digits) >= 12 THEN
    v_phone := '0' || substr(v_digits, 4);
  ELSE
    v_phone := v_digits;
  END IF;
  IF length(v_phone) < 9 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Valid contact phone number is required.');
  END IF;
  IF v_email = '' OR position('@' in v_email) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Valid email address is required.');
  END IF;
  IF v_loc = '' THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Residential location/address is required.');
  END IF;
  IF v_prov = 'password' AND length(v_raw_pass) < 6 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Password must be at least 6 characters.');
  END IF;
  IF v_raw_pass LIKE 'sha256:%:%' OR v_raw_pass LIKE '$2%' THEN
    v_hash := v_raw_pass;
  ELSIF v_raw_pass <> '' THEN
    v_hash := crypt(v_raw_pass, gen_salt('bf', 10));
  ELSE
    v_hash := crypt(encode(gen_random_bytes(16), 'hex'), gen_salt('bf', 10));
  END IF;

  SELECT id INTO v_existing_id
  FROM public.members
  WHERE phone = v_phone OR (email <> '' AND LOWER(TRIM(email)) = v_email)
  LIMIT 1;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'An active client account with that phone or email already exists. Please sign in.');
  END IF;

  SELECT id INTO v_existing_id
  FROM public.account_applications
  WHERE (primary_phone = v_phone OR (email <> '' AND LOWER(TRIM(email)) = v_email))
    AND UPPER(COALESCE(status, '')) IN ('PENDING_MANAGER', 'PENDING_MANAGER_APPROVAL', 'DRAFT')
  LIMIT 1;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'A signup application with that phone or email is already awaiting Admin approval.');
  END IF;

  v_code := 'APP-' || to_char(now() AT TIME ZONE 'utc', 'YYYY') || '-' || UPPER(encode(gen_random_bytes(3), 'hex'));
  INSERT INTO public.account_applications (
    application_code, full_legal_name, primary_phone, email, address_location,
    national_id, occupation, product_type, service_team, kyc_id_captured, kyc_details_checked, terms_accepted,
    comm_pref_recorded, sms_opt_in, preferred_channel,
    status, created_by_id, created_by_name, password_hash, pg_pass_hash,
    auth_provider, signup_source, created_at, updated_at
  ) VALUES (
    v_code, v_name, v_phone, v_email, v_loc,
    LEFT(TRIM(COALESCE(p_national_id, '')), 60), LEFT(TRIM(COALESCE(p_occupation, '')), 80), v_prod, v_team,
    1, 1, 1, 1, 1, 'SMS',
    'PENDING_MANAGER', 0, v_name, v_hash, v_hash, v_prov, 'self_signup', v_now, v_now
  );

  RETURN jsonb_build_object(
    'ok', true,
    'application_code', v_code,
    'status', 'PENDING_MANAGER',
    'message', 'Signup submitted successfully. Awaiting SHIMOGY Admin verification.'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.public_check_signup_status(p_identifier text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_raw text := TRIM(COALESCE(p_identifier, ''));
  v_digits text;
  v_phone text;
  rec record;
BEGIN
  IF v_raw = '' THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Enter your application code, phone number, or email.');
  END IF;
  v_digits := regexp_replace(v_raw, '[^0-9]', '', 'g');
  IF v_digits LIKE '256%' AND length(v_digits) >= 12 THEN
    v_phone := '0' || substr(v_digits, 4);
  ELSE
    v_phone := v_digits;
  END IF;

  SELECT application_code, full_legal_name, product_type, status, review_feedback, review_reason, generated_account_number, created_at, updated_at
  INTO rec
  FROM public.account_applications
  WHERE UPPER(application_code) = UPPER(v_raw)
     OR LOWER(TRIM(email)) = LOWER(v_raw)
     OR (v_phone <> '' AND (primary_phone = v_phone OR primary_phone = v_raw))
  ORDER BY id DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'found', false, 'error', 'No signup application found matching that reference.');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'found', true,
    'application', jsonb_build_object(
      'application_code', rec.application_code,
      'full_legal_name', rec.full_legal_name,
      'product_type', rec.product_type,
      'status', rec.status,
      'feedback', COALESCE(NULLIF(rec.review_feedback, ''), rec.review_reason, ''),
      'generated_account_number', rec.generated_account_number,
      'created_at', rec.created_at,
      'updated_at', rec.updated_at
    )
  );
END;
$$;

DROP FUNCTION IF EXISTS public.member_portal_request_deposit(text, text, bigint, text, text, text);
CREATE OR REPLACE FUNCTION public.member_portal_request_deposit(
  p_token text DEFAULT '',
  p_account_number text DEFAULT '',
  p_amount bigint DEFAULT 0,
  p_channel text DEFAULT 'MOMO',
  p_reference text DEFAULT '',
  p_notes text DEFAULT '',
  p_account_id bigint DEFAULT NULL,
  p_payment_source text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_now_iso text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_now_ts text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS');
  v_member_id bigint;
  v_mem public.members%ROWTYPE;
  v_amt bigint := GREATEST(0, COALESCE(p_amount, 0));
  v_ch text := UPPER(TRIM(COALESCE(p_channel, 'MOMO')));
  v_code text;
  v_acc_id bigint;
  v_acc_num text := TRIM(COALESCE(p_account_number, ''));
  v_src text := LEFT(TRIM(COALESCE(p_payment_source, '')), 80);
  v_ref text := LEFT(TRIM(COALESCE(p_reference, '')), 120);
  v_note text := COALESCE(NULLIF(LEFT(TRIM(COALESCE(p_notes, '')), 300), ''), 'Client Portal Deposit Request');
  v_combined_ref text;
  v_combined_purpose text;
BEGIN
  IF COALESCE(TRIM(p_token), '') <> '' THEN
    SELECT user_id INTO v_member_id
    FROM public.auth_sessions
    WHERE token = p_token AND role = 'member' AND expires_at > v_now_iso
    LIMIT 1;
  ELSE
    v_member_id := public.shimogy_member_id();
  END IF;
  IF v_member_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'error', 'Authentication required.');
  END IF;
  IF v_amt < 1000 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Minimum deposit request is UGX 1,000.');
  END IF;
  IF v_ch NOT IN ('MOMO', 'BANK', 'CASH') THEN
    v_ch := 'MOMO';
  END IF;

  SELECT * INTO v_mem FROM public.members WHERE id = v_member_id LIMIT 1;
  IF v_mem.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', 'Client account not found.');
  END IF;

  IF COALESCE(p_account_id, 0) > 0 THEN
    SELECT id, account_number INTO v_acc_id, v_acc_num FROM public.accounts WHERE member_id = v_mem.id AND id = p_account_id LIMIT 1;
  END IF;
  IF v_acc_id IS NULL AND v_acc_num <> '' THEN
    SELECT id, account_number INTO v_acc_id, v_acc_num FROM public.accounts WHERE member_id = v_mem.id AND UPPER(account_number) = UPPER(v_acc_num) LIMIT 1;
  END IF;
  IF v_acc_id IS NULL THEN
    SELECT id, account_number INTO v_acc_id, v_acc_num FROM public.accounts WHERE member_id = v_mem.id ORDER BY id ASC LIMIT 1;
  END IF;

  IF v_ch = 'MOMO' AND v_src <> '' THEN
    v_combined_ref := CASE WHEN v_ref <> '' THEN 'MoMo: ' || v_src || ' | Ref: ' || v_ref ELSE 'MoMo: ' || v_src END;
    v_combined_purpose := v_note || ' (MoMo No: ' || v_src || ')';
  ELSIF v_ch = 'BANK' AND v_src <> '' THEN
    v_combined_ref := CASE WHEN v_ref <> '' THEN 'Bank Acc: ' || v_src || ' | Ref: ' || v_ref ELSE 'Bank Acc: ' || v_src END;
    v_combined_purpose := v_note || ' (Bank Acc No: ' || v_src || ')';
  ELSE
    v_combined_ref := v_ref;
    v_combined_purpose := v_note;
  END IF;

  v_code := 'SG-DEP-' || UPPER(encode(gen_random_bytes(3), 'hex'));
  INSERT INTO public.transaction_requests (
    request_code, member_id, member_name, member_phone, account_id, account_number,
    service_code, service_team, routing_tier, transaction_type, amount, purpose, proposed_beneficiary, proposed_channel,
    intake_reference, status, created_by_id, created_by_name, created_by_role, created_at, updated_at
  ) VALUES (
    v_code, v_mem.id, v_mem.name, v_mem.phone, v_acc_id, COALESCE(v_acc_num, ''),
    'secure_savings', 'savings', 'MANAGER_APPROVAL_REQUIRED', 'deposit', v_amt, LEFT(v_combined_purpose, 400),
    v_mem.name, v_ch, LEFT(v_combined_ref, 120), 'PENDING', v_mem.id, v_mem.name || ' (Portal)', 'client', v_now_ts, v_now_ts
  );

  INSERT INTO public.client_notifications (member_id, member_phone, notif_type, cycle_name, title, message, is_read)
  VALUES (
    v_mem.id, v_mem.phone, 'deposit_request', v_code, 'Deposit Request Submitted',
    'Deposit notification (' || v_code || ') for UGX ' || v_amt::text || ' via ' || v_ch || ' awaiting verification & Finance posting.',
    0
  );

  RETURN jsonb_build_object('ok', true, 'request_code', v_code, 'status', 'PENDING', 'message', 'Deposit request submitted to SHIMOGY Operations & Finance.');
END;
$$;

CREATE OR REPLACE FUNCTION public.member_portal_open_account(
  p_token text DEFAULT '',
  p_product_type text DEFAULT 'Secure Savings',
  p_notes text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_now_iso text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"');
  v_now_ts text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS');
  v_member_id bigint;
  v_mem public.members%ROWTYPE;
  v_prod text := COALESCE(NULLIF(LEFT(TRIM(COALESCE(p_product_type, '')), 80), ''), 'Secure Savings');
  v_team text := CASE
    WHEN LOWER(v_prod) LIKE '%loan%' THEN 'smart_loans'
    WHEN LOWER(v_prod) LIKE '%cycle%' THEN 'smart_cycles'
    WHEN LOWER(v_prod) LIKE '%invest%' THEN 'investments'
    ELSE 'savings'
  END;
  v_code text;
BEGIN
  IF COALESCE(TRIM(p_token), '') <> '' THEN
    SELECT user_id INTO v_member_id
    FROM public.auth_sessions
    WHERE token = p_token AND role = 'member' AND expires_at > v_now_iso
    LIMIT 1;
  ELSE
    v_member_id := public.shimogy_member_id();
  END IF;
  IF v_member_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'error', 'Authentication required.');
  END IF;

  SELECT * INTO v_mem FROM public.members WHERE id = v_member_id LIMIT 1;
  IF v_mem.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', 'Client account not found.');
  END IF;

  v_code := 'APP-' || to_char(now() AT TIME ZONE 'utc', 'YYYY') || '-' || UPPER(encode(gen_random_bytes(3), 'hex'));
  INSERT INTO public.account_applications (
    application_code, member_id, duplicate_match_id, full_legal_name, primary_phone, email,
    address_location, national_id, occupation, product_type, service_team,
    kyc_id_captured, kyc_details_checked, terms_accepted, comm_pref_recorded,
    sms_opt_in, whatsapp_opt_in, preferred_channel,
    status, created_by_id, created_by_name, auth_provider, signup_source, opening_balance, created_at, updated_at
  ) VALUES (
    v_code, v_mem.id, v_mem.id, v_mem.name, v_mem.phone, COALESCE(v_mem.email, ''),
    COALESCE(v_mem.group_name, 'Kampala'), COALESCE(v_mem.national_id, ''), LEFT(TRIM(COALESCE(p_notes, '')), 80), v_prod, v_team,
    1, 1, 1, 1,
    1, 0, 'SMS',
    'PENDING_MANAGER', v_mem.id, v_mem.name || ' (Portal)', 'portal', 'client_portal', 0, v_now_ts, v_now_ts
  );

  RETURN jsonb_build_object(
    'ok', true,
    'application_code', v_code,
    'status', 'PENDING_MANAGER',
    'message', 'New ' || v_prod || ' account request (' || v_code || ') submitted for Manager approval and SIG account number activation.'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_provision_staff_auth(
  p_email text,
  p_password text DEFAULT '',
  p_name text DEFAULT '',
  p_role text DEFAULT 'operations',
  p_staff_code text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_email text := LOWER(TRIM(COALESCE(p_email, '')));
  v_pass text := COALESCE(p_password, '');
  v_name text := COALESCE(NULLIF(TRIM(COALESCE(p_name, '')), ''), 'SHIMOGY Staff');
  v_role text := LOWER(TRIM(COALESCE(p_role, 'operations')));
  v_dept text;
  v_app_role text;
  v_uid uuid;
  v_instance_id uuid;
  v_caller_email text := LOWER(TRIM(COALESCE(auth.jwt() ->> 'email', '')));
  v_caller_role text := '';
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF current_user <> 'authenticated' OR NOT public.is_shimogy_admin() THEN
      RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'Only an active Administrator can provision staff credentials.');
    END IF;
    SELECT LOWER(COALESCE(role, '')) INTO v_caller_role
    FROM public.admin_users
    WHERE LOWER(TRIM(COALESCE(email, ''))) = v_caller_email AND COALESCE(is_active, 1) = 1
    LIMIT 1;
    IF v_caller_role NOT IN ('admin', 'md_board') THEN
      RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'Only MD & Board / Admin can provision staff accounts.');
    END IF;
  END IF;

  IF v_email = '' OR position('@' IN v_email) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Valid staff email address is required.');
  END IF;

  IF v_role NOT IN ('admin', 'md_board', 'operations', 'manager', 'finance', 'tech_market') THEN
    v_role := 'operations';
  END IF;
  v_dept := CASE WHEN v_role = 'md_board' THEN 'admin' ELSE v_role END;
  v_app_role := CASE WHEN v_role IN ('admin', 'md_board') THEN 'admin' ELSE v_dept END;

  BEGIN
    SELECT id INTO v_uid
    FROM auth.users
    WHERE LOWER(TRIM(COALESCE(email, ''))) = v_email
    ORDER BY created_at ASC
    LIMIT 1;

    IF v_uid IS NOT NULL THEN
      UPDATE auth.users
      SET email_confirmed_at = COALESCE(email_confirmed_at, now()),
          encrypted_password = CASE
            WHEN v_pass <> '' THEN crypt(v_pass, gen_salt('bf', 10))
            ELSE encrypted_password
          END,
          raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object(
            'provider', 'email',
            'providers', COALESCE(raw_app_meta_data -> 'providers', '["email"]'::jsonb),
            'role', v_app_role,
            'department', v_dept
          ),
          raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object(
            'full_name', v_name,
            'name', v_name,
            'role', v_role,
            'department', v_dept,
            'staff_code', COALESCE(p_staff_code, ''),
            'account_type', 'staff',
            'email_verified', true
          ),
          updated_at = now()
      WHERE id = v_uid;

      IF NOT EXISTS (
        SELECT 1 FROM auth.identities WHERE user_id = v_uid AND provider = 'email'
      ) THEN
        INSERT INTO auth.identities (
          id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
        ) VALUES (
          gen_random_uuid(),
          v_uid,
          jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true, 'phone_verified', false),
          'email',
          v_uid::text,
          now(),
          now(),
          now()
        )
        ON CONFLICT DO NOTHING;
      END IF;
    ELSIF v_pass <> '' THEN
      v_uid := gen_random_uuid();
      SELECT id INTO v_instance_id FROM auth.instances LIMIT 1;
      v_instance_id := COALESCE(v_instance_id, '00000000-0000-0000-0000-000000000000'::uuid);

      INSERT INTO auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
        confirmation_token, email_change, email_change_token_new, recovery_token
      ) VALUES (
        v_instance_id,
        v_uid,
        'authenticated',
        'authenticated',
        v_email,
        crypt(v_pass, gen_salt('bf', 10)),
        now(),
        jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'role', v_app_role, 'department', v_dept),
        jsonb_build_object('full_name', v_name, 'name', v_name, 'role', v_role, 'department', v_dept, 'staff_code', COALESCE(p_staff_code, ''), 'account_type', 'staff', 'email_verified', true),
        now(),
        now(),
        '', '', '', ''
      );

      INSERT INTO auth.identities (
        id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
      ) VALUES (
        gen_random_uuid(),
        v_uid,
        jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true, 'phone_verified', false),
        'email',
        v_uid::text,
        now(),
        now(),
        now()
      )
      ON CONFLICT DO NOTHING;
    ELSE
      RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Password is required to create new staff credentials.');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('ok', false, 'status', 500, 'error', SQLERRM);
  END;

  RETURN jsonb_build_object('ok', true, 'emailConfirmed', true, 'user_id', v_uid::text);
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_portal_confirm_and_verify(
  p_email text,
  p_password text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_email text := LOWER(TRIM(COALESCE(p_email, '')));
  v_pass text := COALESCE(p_password, '');
  v_adm public.admin_users%ROWTYPE;
  v_uid uuid;
  v_instance_id uuid;
  v_role text;
  v_dept text;
  v_app_role text;
  v_name text;
  v_enc text;
  v_conf timestamptz;
  v_auth_match boolean := false;
  v_db_match boolean := false;
BEGIN
  IF v_email = '' OR v_pass = '' THEN
    RETURN jsonb_build_object('ok', false, 'confirmed', false);
  END IF;

  SELECT * INTO v_adm
  FROM public.admin_users
  WHERE LOWER(TRIM(COALESCE(email, ''))) = v_email
    AND COALESCE(is_active, 1) = 1
  ORDER BY id ASC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'confirmed', false);
  END IF;

  v_db_match := public.shimogy_verify_pg_pass(v_pass, '', COALESCE(v_adm.password_hash, ''));
  v_role := LOWER(TRIM(COALESCE(v_adm.role, 'operations')));
  IF v_role NOT IN ('admin', 'md_board', 'operations', 'manager', 'finance', 'tech_market') THEN
    v_role := 'operations';
  END IF;
  v_dept := CASE WHEN v_role = 'md_board' THEN 'admin' ELSE v_role END;
  v_app_role := CASE WHEN v_role IN ('admin', 'md_board') THEN 'admin' ELSE v_dept END;
  v_name := COALESCE(NULLIF(TRIM(COALESCE(v_adm.name, '')), ''), 'SHIMOGY Staff');

  BEGIN
    SELECT id, encrypted_password, email_confirmed_at
    INTO v_uid, v_enc, v_conf
    FROM auth.users
    WHERE LOWER(TRIM(COALESCE(email, ''))) = v_email
    ORDER BY created_at ASC
    LIMIT 1;

    IF v_uid IS NOT NULL AND COALESCE(v_enc, '') <> '' THEN
      v_auth_match := (crypt(v_pass, v_enc) = v_enc);
    END IF;

    IF v_auth_match OR v_db_match THEN
      IF v_uid IS NOT NULL THEN
        UPDATE auth.users
        SET email_confirmed_at = COALESCE(email_confirmed_at, now()),
            encrypted_password = CASE
              WHEN COALESCE(v_enc, '') = '' OR (v_db_match AND NOT v_auth_match) THEN crypt(v_pass, gen_salt('bf', 10))
              ELSE encrypted_password
            END,
            updated_at = now()
        WHERE id = v_uid;

        IF NOT EXISTS (
          SELECT 1 FROM auth.identities WHERE user_id = v_uid AND provider = 'email'
        ) THEN
          INSERT INTO auth.identities (
            id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
          ) VALUES (
            gen_random_uuid(),
            v_uid,
            jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true, 'phone_verified', false),
            'email',
            v_uid::text,
            now(),
            now(),
            now()
          )
          ON CONFLICT DO NOTHING;
        END IF;

        RETURN jsonb_build_object('ok', true, 'confirmed', true);
      ELSIF v_db_match THEN
        v_uid := gen_random_uuid();
        SELECT id INTO v_instance_id FROM auth.instances LIMIT 1;
        v_instance_id := COALESCE(v_instance_id, '00000000-0000-0000-0000-000000000000'::uuid);

        INSERT INTO auth.users (
          instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
          confirmation_token, email_change, email_change_token_new, recovery_token
        ) VALUES (
          v_instance_id,
          v_uid,
          'authenticated',
          'authenticated',
          v_email,
          crypt(v_pass, gen_salt('bf', 10)),
          now(),
          jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'role', v_app_role, 'department', v_dept),
          jsonb_build_object('full_name', v_name, 'name', v_name, 'role', v_role, 'department', v_dept, 'staff_code', COALESCE(v_adm.staff_code, ''), 'account_type', 'staff', 'email_verified', true),
          now(),
          now(),
          '', '', '', ''
        );

        INSERT INTO auth.identities (
          id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
        ) VALUES (
          gen_random_uuid(),
          v_uid,
          jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true, 'phone_verified', false),
          'email',
          v_uid::text,
          now(),
          now(),
          now()
        )
        ON CONFLICT DO NOTHING;

        RETURN jsonb_build_object('ok', true, 'confirmed', true);
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('ok', false, 'confirmed', false);
  END;

  RETURN jsonb_build_object('ok', false, 'confirmed', false);
END;
$$;

DO $$
BEGIN
  UPDATE auth.users
  SET email_confirmed_at = COALESCE(email_confirmed_at, now()),
      updated_at = now()
  WHERE email_confirmed_at IS NULL
    AND LOWER(TRIM(COALESCE(email, ''))) IN (
      SELECT LOWER(TRIM(COALESCE(email, '')))
      FROM public.admin_users
      WHERE COALESCE(email, '') <> ''
    );
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

REVOKE ALL ON FUNCTION public.shimogy_verify_pg_pass(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.verify_member_portal_login(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.member_portal_get_profile(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.member_portal_change_password(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.member_portal_cycle_action(text, bigint, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.member_portal_mark_notif_read(text, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.member_portal_get_support_chat(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.member_portal_send_support_chat(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.member_portal_edit_support_chat(text, bigint, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.member_portal_delete_support_chat(text, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.member_portal_mark_support_chat_read(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.public_submit_client_signup(text, text, text, text, text, text, text, text, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.public_check_signup_status(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.member_portal_request_deposit(text, text, bigint, text, text, text, bigint, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.member_portal_open_account(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_provision_staff_auth(text, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.staff_portal_confirm_and_verify(text, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.verify_member_portal_login(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.member_portal_get_profile(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.member_portal_change_password(text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.member_portal_cycle_action(text, bigint, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.member_portal_mark_notif_read(text, bigint) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.member_portal_get_support_chat(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.member_portal_send_support_chat(text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.member_portal_edit_support_chat(text, bigint, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.member_portal_delete_support_chat(text, bigint) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.member_portal_mark_support_chat_read(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.public_submit_client_signup(text, text, text, text, text, text, text, text, text, boolean) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.public_check_signup_status(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.member_portal_request_deposit(text, text, bigint, text, text, text, bigint, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.member_portal_open_account(text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_provision_staff_auth(text, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.staff_portal_confirm_and_verify(text, text) TO anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.staff_group_messages;
    EXCEPTION WHEN duplicate_object THEN NULL; WHEN OTHERS THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.client_support_messages;
    EXCEPTION WHEN duplicate_object THEN NULL; WHEN OTHERS THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.board_room_messages;
    EXCEPTION WHEN duplicate_object THEN NULL; WHEN OTHERS THEN NULL;
    END;
  END IF;
END $$;
`;

export class DatabaseManager {
  public mode: 'postgres' | 'sqlite' = 'sqlite';
  private sqliteDb: Database.Database;
  private pgPool: Pool | null = null;
  private rootRunner: DbRunner;

  constructor() {
    const dbPath = path.resolve(ROOT_DIR, 'shimogy.db');
    this.sqliteDb = new Database(dbPath);
    this.sqliteDb.pragma('journal_mode = WAL');
    this.sqliteDb.pragma('foreign_keys = ON');
    this.rootRunner = new SqliteRunner(this.sqliteDb);
  }

  private ensureSqliteColumn(table: string, col: string, definition: string) {
    const cols = this.sqliteDb.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === col)) {
      this.sqliteDb.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${definition}`);
    }
  }

  private initSqliteSchemaAndBackfill() {
    this.sqliteDb.exec(`
      CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS admin_users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS auth_sessions (token TEXT PRIMARY KEY, role TEXT NOT NULL, user_id INTEGER NOT NULL, identifier TEXT NOT NULL, expires_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS hero_slides (id INTEGER PRIMARY KEY AUTOINCREMENT, badge_text TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, subtitle TEXT NOT NULL, cta_text TEXT NOT NULL DEFAULT 'Explore Investments', cta_link TEXT NOT NULL DEFAULT 'investments.html', image_url TEXT NOT NULL, image_alt TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS testimonials (id INTEGER PRIMARY KEY AUTOINCREMENT, client_name TEXT NOT NULL, role TEXT NOT NULL, location TEXT NOT NULL DEFAULT 'Kampala, Uganda', quote TEXT NOT NULL, photo_url TEXT NOT NULL, photo_alt TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS investment_plans (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, price INTEGER NOT NULL, expected_return INTEGER NOT NULL, duration TEXT NOT NULL, risk TEXT NOT NULL DEFAULT 'Low', risk_level INTEGER NOT NULL DEFAULT 1, description TEXT NOT NULL DEFAULT '', image_url TEXT NOT NULL, image_alt TEXT NOT NULL DEFAULT '', slots_left INTEGER NOT NULL DEFAULT 5, status TEXT NOT NULL DEFAULT 'available', badge TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS public_cycles (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, contribution INTEGER NOT NULL, payout_duration TEXT NOT NULL DEFAULT 'Monthly', description TEXT NOT NULL DEFAULT '', image_url TEXT NOT NULL, image_alt TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'Active', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS updates (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'news', excerpt TEXT NOT NULL, detail TEXT NOT NULL, image_url TEXT NOT NULL, image_alt TEXT NOT NULL DEFAULT '', published_date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'published');
      CREATE TABLE IF NOT EXISTS members (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT UNIQUE NOT NULL, email TEXT NOT NULL DEFAULT '', national_id TEXT NOT NULL DEFAULT '', group_name TEXT NOT NULL DEFAULT '', balance INTEGER NOT NULL DEFAULT 0, total_invested INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', password_hash TEXT NOT NULL, pg_pass_hash TEXT NOT NULL DEFAULT '', password_updated_at TEXT NOT NULL DEFAULT '', password_changed_by TEXT NOT NULL DEFAULT '', age_verified INTEGER NOT NULL DEFAULT 1, guardian_name TEXT NOT NULL DEFAULT '', joined_date TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS investments (id INTEGER PRIMARY KEY AUTOINCREMENT, member_id INTEGER, member_phone TEXT NOT NULL, member_name TEXT NOT NULL, plan_name TEXT NOT NULL, amount INTEGER NOT NULL, expected_return INTEGER NOT NULL, duration TEXT NOT NULL DEFAULT '30 Days', returns_date TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS savings (id INTEGER PRIMARY KEY AUTOINCREMENT, member_id INTEGER, member_phone TEXT NOT NULL, member_name TEXT NOT NULL, account_type TEXT NOT NULL, balance INTEGER NOT NULL DEFAULT 0, open_date TEXT DEFAULT (date('now')), status TEXT NOT NULL DEFAULT 'Available', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS loans (id INTEGER PRIMARY KEY AUTOINCREMENT, member_id INTEGER, member_phone TEXT NOT NULL, member_name TEXT NOT NULL, amount INTEGER NOT NULL, purpose TEXT NOT NULL DEFAULT '', duration TEXT NOT NULL DEFAULT '30 days', interest_rate TEXT NOT NULL DEFAULT '10%', status TEXT NOT NULL DEFAULT 'active', request_date TEXT DEFAULT (date('now')), return_date TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS member_cycles (id INTEGER PRIMARY KEY AUTOINCREMENT, member_id INTEGER, member_phone TEXT NOT NULL, member_name TEXT NOT NULL, cycle_name TEXT NOT NULL, contribution INTEGER NOT NULL DEFAULT 0, payout_duration TEXT NOT NULL DEFAULT 'Monthly', number_of_members INTEGER NOT NULL DEFAULT 10, cycle_number INTEGER NOT NULL DEFAULT 1, cycle_type TEXT NOT NULL DEFAULT 'public', join_date TEXT DEFAULT (date('now')), status TEXT NOT NULL DEFAULT 'active', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS service_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, request_type TEXT NOT NULL, applicant_name TEXT NOT NULL, applicant_phone TEXT NOT NULL, details_json TEXT NOT NULL, age_confirmed INTEGER NOT NULL DEFAULT 1, guardian_name TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS deletion_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, full_name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', requested_at TEXT DEFAULT (datetime('now')), processed_at TEXT DEFAULT '');
      CREATE TABLE IF NOT EXISTS media_files (id INTEGER PRIMARY KEY AUTOINCREMENT, filename TEXT NOT NULL, mime_type TEXT NOT NULL, data BLOB NOT NULL, created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS cycle_exit_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, member_cycle_id INTEGER NOT NULL, member_id INTEGER, member_phone TEXT NOT NULL, member_name TEXT NOT NULL, cycle_name TEXT NOT NULL, cycle_type TEXT NOT NULL DEFAULT 'public', action_type TEXT NOT NULL DEFAULT 'exit', reason TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', created_at TEXT DEFAULT (datetime('now')), processed_at TEXT DEFAULT '');
      CREATE TABLE IF NOT EXISTS client_notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, member_id INTEGER, member_phone TEXT NOT NULL, notif_type TEXT NOT NULL DEFAULT 'cycle_exit', cycle_name TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, message TEXT NOT NULL, is_read INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS client_password_changes (id INTEGER PRIMARY KEY AUTOINCREMENT, member_id INTEGER, member_name TEXT NOT NULL, member_phone TEXT NOT NULL, member_email TEXT NOT NULL DEFAULT '', changed_by TEXT NOT NULL DEFAULT 'Client', change_source TEXT NOT NULL DEFAULT 'client_portal', change_note TEXT NOT NULL DEFAULT '', changed_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS pwa_config (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '', updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS push_subscriptions (id INTEGER PRIMARY KEY AUTOINCREMENT, endpoint TEXT UNIQUE NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, scope TEXT NOT NULL DEFAULT 'public', member_id INTEGER, member_phone TEXT NOT NULL DEFAULT '', user_agent TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS services_catalogue (code TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'financial', description TEXT NOT NULL DEFAULT '', reporting_category TEXT NOT NULL DEFAULT 'Core Financial', changes_balance INTEGER NOT NULL DEFAULT 1, is_active INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0, updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS transaction_routing_rules (transaction_type TEXT PRIMARY KEY, service_code TEXT NOT NULL, requires_manager_approval INTEGER NOT NULL DEFAULT 1, requires_finance_execution INTEGER NOT NULL DEFAULT 1, allow_teller_intake_ref INTEGER NOT NULL DEFAULT 0, updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, account_number TEXT UNIQUE NOT NULL, member_id INTEGER NOT NULL, member_phone TEXT NOT NULL, member_name TEXT NOT NULL, product_type TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ACTIVE', balance INTEGER NOT NULL DEFAULT 0, opened_by TEXT NOT NULL DEFAULT '', approved_by TEXT NOT NULL DEFAULT '', activated_at TEXT DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS account_applications (id INTEGER PRIMARY KEY AUTOINCREMENT, application_code TEXT UNIQUE NOT NULL, member_id INTEGER, duplicate_match_id INTEGER, full_legal_name TEXT NOT NULL, primary_phone TEXT NOT NULL, alternative_contact TEXT NOT NULL DEFAULT '', address_location TEXT NOT NULL DEFAULT '', national_id TEXT NOT NULL DEFAULT '', occupation TEXT NOT NULL DEFAULT '', product_type TEXT NOT NULL, kyc_id_captured INTEGER NOT NULL DEFAULT 0, kyc_details_checked INTEGER NOT NULL DEFAULT 0, kyc_doc_url TEXT NOT NULL DEFAULT '', kyc_verified_by TEXT NOT NULL DEFAULT '', kyc_verified_at TEXT NOT NULL DEFAULT '', terms_accepted INTEGER NOT NULL DEFAULT 0, comm_pref_recorded INTEGER NOT NULL DEFAULT 0, sms_opt_in INTEGER NOT NULL DEFAULT 1, whatsapp_opt_in INTEGER NOT NULL DEFAULT 0, preferred_channel TEXT NOT NULL DEFAULT 'SMS', status TEXT NOT NULL DEFAULT 'DRAFT', created_by_id INTEGER NOT NULL DEFAULT 0, created_by_name TEXT NOT NULL DEFAULT '', reviewed_by_id INTEGER, reviewed_by_name TEXT NOT NULL DEFAULT '', review_reason TEXT NOT NULL DEFAULT '', review_feedback TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', password_hash TEXT NOT NULL DEFAULT '', pg_pass_hash TEXT NOT NULL DEFAULT '', auth_provider TEXT NOT NULL DEFAULT 'staff', signup_source TEXT NOT NULL DEFAULT 'staff_desk', generated_account_number TEXT NOT NULL DEFAULT '', opening_balance INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS transaction_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, request_code TEXT UNIQUE NOT NULL, member_id INTEGER NOT NULL, member_name TEXT NOT NULL, member_phone TEXT NOT NULL, account_id INTEGER, account_number TEXT NOT NULL DEFAULT '', service_code TEXT NOT NULL, transaction_type TEXT NOT NULL, amount INTEGER NOT NULL, purpose TEXT NOT NULL DEFAULT '', proposed_beneficiary TEXT NOT NULL DEFAULT '', proposed_channel TEXT NOT NULL DEFAULT 'Mobile Money', intake_reference TEXT NOT NULL DEFAULT '', supporting_docs_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'DRAFT', created_by_id INTEGER NOT NULL DEFAULT 0, created_by_name TEXT NOT NULL DEFAULT '', created_by_role TEXT NOT NULL DEFAULT 'operations', manager_id INTEGER, manager_name TEXT NOT NULL DEFAULT '', manager_decision_at TEXT NOT NULL DEFAULT '', decision_reason TEXT NOT NULL DEFAULT '', requires_reapproval INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS finance_executions (id INTEGER PRIMARY KEY AUTOINCREMENT, request_id INTEGER UNIQUE NOT NULL, request_code TEXT NOT NULL, finance_user_id INTEGER NOT NULL DEFAULT 0, finance_user_name TEXT NOT NULL DEFAULT '', actual_channel TEXT NOT NULL, provider TEXT NOT NULL DEFAULT '', provider_tx_id TEXT NOT NULL DEFAULT '', actual_amount INTEGER NOT NULL, actual_beneficiary TEXT NOT NULL DEFAULT '', execution_timestamp TEXT NOT NULL, evidence_key TEXT NOT NULL DEFAULT '', evidence_url TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', idempotency_key TEXT UNIQUE NOT NULL, status TEXT NOT NULL DEFAULT 'EXECUTED_POSTED', failure_reason TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS ledger_entries (id INTEGER PRIMARY KEY AUTOINCREMENT, entry_code TEXT UNIQUE NOT NULL, request_id INTEGER, execution_id INTEGER, member_id INTEGER NOT NULL, account_id INTEGER, account_number TEXT NOT NULL DEFAULT '', ledger_bucket TEXT NOT NULL, transaction_type TEXT NOT NULL, direction TEXT NOT NULL, amount INTEGER NOT NULL, principal_part INTEGER NOT NULL DEFAULT 0, interest_part INTEGER NOT NULL DEFAULT 0, fee_part INTEGER NOT NULL DEFAULT 0, penalty_part INTEGER NOT NULL DEFAULT 0, balance_before INTEGER NOT NULL DEFAULT 0, balance_after INTEGER NOT NULL DEFAULT 0, is_reversal INTEGER NOT NULL DEFAULT 0, reversed_entry_id INTEGER, posted_by_id INTEGER NOT NULL DEFAULT 0, posted_by_name TEXT NOT NULL DEFAULT '', posted_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS receipts (id INTEGER PRIMARY KEY AUTOINCREMENT, receipt_number TEXT UNIQUE NOT NULL, request_id INTEGER UNIQUE NOT NULL, execution_id INTEGER, ledger_entry_id INTEGER, member_id INTEGER NOT NULL, member_name TEXT NOT NULL, member_phone TEXT NOT NULL, account_number TEXT NOT NULL DEFAULT '', service_name TEXT NOT NULL, transaction_type TEXT NOT NULL, amount INTEGER NOT NULL, payment_reference TEXT NOT NULL DEFAULT '', channel TEXT NOT NULL DEFAULT '', provider TEXT NOT NULL DEFAULT '', issued_at TEXT DEFAULT (datetime('now')), issued_by_name TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'EXECUTED_POSTED');
      CREATE TABLE IF NOT EXISTS reversals (id INTEGER PRIMARY KEY AUTOINCREMENT, reversal_code TEXT UNIQUE NOT NULL, original_request_id INTEGER NOT NULL, original_receipt_number TEXT NOT NULL DEFAULT '', original_ledger_entry_id INTEGER NOT NULL, counter_ledger_entry_id INTEGER NOT NULL, amount INTEGER NOT NULL, reason TEXT NOT NULL, requested_by_id INTEGER NOT NULL DEFAULT 0, requested_by_name TEXT NOT NULL DEFAULT '', approved_by_id INTEGER NOT NULL DEFAULT 0, approved_by_name TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'POSTED', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS advisory_enquiries (id INTEGER PRIMARY KEY AUTOINCREMENT, enquiry_code TEXT UNIQUE NOT NULL, service_type TEXT NOT NULL, reporting_category TEXT NOT NULL DEFAULT 'Advisory', applicant_name TEXT NOT NULL, applicant_phone TEXT NOT NULL, applicant_email TEXT NOT NULL DEFAULT '', organization_name TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '', details_json TEXT NOT NULL DEFAULT '{}', assigned_staff_id INTEGER, assigned_staff_name TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'NEW', fee_request_id INTEGER, notes TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS communications_consent (id INTEGER PRIMARY KEY AUTOINCREMENT, phone TEXT UNIQUE NOT NULL, member_id INTEGER, member_name TEXT NOT NULL DEFAULT '', sms_opt_in INTEGER NOT NULL DEFAULT 1, whatsapp_opt_in INTEGER NOT NULL DEFAULT 0, promotional_opt_in INTEGER NOT NULL DEFAULT 1, preferred_channel TEXT NOT NULL DEFAULT 'SMS', opted_out INTEGER NOT NULL DEFAULT 0, updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS message_templates (id INTEGER PRIMARY KEY AUTOINCREMENT, template_code TEXT UNIQUE NOT NULL, version INTEGER NOT NULL DEFAULT 1, title TEXT NOT NULL, category TEXT NOT NULL, channel TEXT NOT NULL DEFAULT 'SMS', body TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS message_campaigns (id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_code TEXT UNIQUE NOT NULL, title TEXT NOT NULL, category TEXT NOT NULL, channel TEXT NOT NULL DEFAULT 'SMS', template_id INTEGER, body TEXT NOT NULL, segment_filter_json TEXT NOT NULL DEFAULT '{}', recipient_count INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'DRAFT', created_by_id INTEGER NOT NULL DEFAULT 0, created_by_name TEXT NOT NULL DEFAULT '', approved_by_id INTEGER, approved_by_name TEXT NOT NULL DEFAULT '', scheduled_at TEXT NOT NULL DEFAULT '', executed_at TEXT NOT NULL DEFAULT '', rate_limit_per_min INTEGER NOT NULL DEFAULT 60, test_sent_at TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS message_deliveries (id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id INTEGER, category TEXT NOT NULL, channel TEXT NOT NULL, recipient_phone TEXT NOT NULL, recipient_name TEXT NOT NULL DEFAULT '', template_version TEXT NOT NULL DEFAULT 'v1', message_body TEXT NOT NULL, sender_name TEXT NOT NULL DEFAULT '', approver_name TEXT NOT NULL DEFAULT '', provider_message_id TEXT NOT NULL DEFAULT '', delivery_status TEXT NOT NULL DEFAULT 'QUEUED', failure_reason TEXT NOT NULL DEFAULT '', related_receipt_number TEXT NOT NULL DEFAULT '', sent_at TEXT DEFAULT (datetime('now')), delivered_at TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS audit_events (id INTEGER PRIMARY KEY AUTOINCREMENT, event_code TEXT NOT NULL, actor_id INTEGER NOT NULL DEFAULT 0, actor_name TEXT NOT NULL DEFAULT 'System', actor_role TEXT NOT NULL DEFAULT 'system', action TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '', metadata_json TEXT NOT NULL DEFAULT '{}', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS board_room_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_code TEXT UNIQUE NOT NULL, parent_id INTEGER, sender_id INTEGER NOT NULL DEFAULT 0, sender_name TEXT NOT NULL DEFAULT '', sender_role TEXT NOT NULL DEFAULT 'operations', target_department TEXT NOT NULL DEFAULT 'all', priority TEXT NOT NULL DEFAULT 'normal', subject TEXT NOT NULL, message TEXT NOT NULL, reference_code TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'OPEN', resolved_by_name TEXT NOT NULL DEFAULT '', resolved_at TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS staff_group_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, message_code TEXT UNIQUE NOT NULL, channel TEXT NOT NULL DEFAULT 'general', sender_id INTEGER NOT NULL DEFAULT 0, sender_name TEXT NOT NULL DEFAULT '', sender_role TEXT NOT NULL DEFAULT 'operations', message TEXT NOT NULL DEFAULT '', reply_to_id INTEGER, reference_code TEXT NOT NULL DEFAULT '', attachment_url TEXT NOT NULL DEFAULT '', client_msg_id TEXT NOT NULL DEFAULT '', is_edited INTEGER NOT NULL DEFAULT 0, edited_at TEXT NOT NULL DEFAULT '', is_deleted INTEGER NOT NULL DEFAULT 0, deleted_at TEXT NOT NULL DEFAULT '', deleted_by_name TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS client_support_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, message_code TEXT UNIQUE NOT NULL, member_id INTEGER NOT NULL, member_name TEXT NOT NULL DEFAULT '', member_phone TEXT NOT NULL DEFAULT '', sender_type TEXT NOT NULL DEFAULT 'member', sender_id INTEGER NOT NULL DEFAULT 0, sender_name TEXT NOT NULL DEFAULT '', message TEXT NOT NULL DEFAULT '', attachment_url TEXT NOT NULL DEFAULT '', is_read_by_admin INTEGER NOT NULL DEFAULT 0, is_read_by_member INTEGER NOT NULL DEFAULT 0, client_msg_id TEXT NOT NULL DEFAULT '', is_edited INTEGER NOT NULL DEFAULT 0, edited_at TEXT NOT NULL DEFAULT '', is_deleted INTEGER NOT NULL DEFAULT 0, deleted_at TEXT NOT NULL DEFAULT '', deleted_by_name TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS password_reset_tokens (id INTEGER PRIMARY KEY AUTOINCREMENT, account_type TEXT NOT NULL, user_id INTEGER NOT NULL, identifier TEXT NOT NULL DEFAULT '', code_hash TEXT NOT NULL, reset_token_hash TEXT NOT NULL DEFAULT '', delivery_channel TEXT NOT NULL DEFAULT 'code', issued_by TEXT NOT NULL DEFAULT 'self', attempts INTEGER NOT NULL DEFAULT 0, expires_at TEXT NOT NULL, used_at TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS scheduled_appointments (id INTEGER PRIMARY KEY AUTOINCREMENT, appointment_code TEXT UNIQUE NOT NULL, enquiry_id INTEGER, member_id INTEGER, client_name TEXT NOT NULL, client_phone TEXT NOT NULL, service_team TEXT NOT NULL DEFAULT 'advisory', topic TEXT NOT NULL DEFAULT 'Advisory Consultation', scheduled_for TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'SCHEDULED', ops_notes TEXT NOT NULL DEFAULT '', manager_notes TEXT NOT NULL DEFAULT '', created_by_id INTEGER NOT NULL DEFAULT 0, created_by_name TEXT NOT NULL DEFAULT '', confirmed_by_id INTEGER, confirmed_by_name TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS internal_expenses (id INTEGER PRIMARY KEY AUTOINCREMENT, expense_code TEXT UNIQUE NOT NULL, category TEXT NOT NULL, department TEXT NOT NULL DEFAULT 'operations', staff_id INTEGER, staff_code TEXT NOT NULL DEFAULT '', staff_name TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'UGX', expense_date TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'PENDING_MANAGER', created_by_id INTEGER NOT NULL DEFAULT 0, created_by_name TEXT NOT NULL DEFAULT '', manager_approver_id INTEGER, manager_approver_name TEXT NOT NULL DEFAULT '', md_approver_id INTEGER, md_approver_name TEXT NOT NULL DEFAULT '', approval_notes TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS staff_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, task_code TEXT UNIQUE NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', department TEXT NOT NULL DEFAULT 'operations', service_team TEXT NOT NULL DEFAULT '', assigned_staff_id INTEGER, assigned_staff_name TEXT NOT NULL DEFAULT '', assigned_by_id INTEGER NOT NULL DEFAULT 0, assigned_by_name TEXT NOT NULL DEFAULT '', due_date TEXT NOT NULL DEFAULT '', priority TEXT NOT NULL DEFAULT 'normal', status TEXT NOT NULL DEFAULT 'OPEN', follow_up_notes TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS system_alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, alert_code TEXT UNIQUE NOT NULL, alert_type TEXT NOT NULL, severity TEXT NOT NULL DEFAULT 'HIGH', scope TEXT NOT NULL DEFAULT 'staff', actor_type TEXT NOT NULL DEFAULT 'system', actor_id INTEGER, actor_name TEXT NOT NULL DEFAULT '', actor_identifier TEXT NOT NULL DEFAULT '', actor_role TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, details TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'OPEN', acknowledged_by TEXT NOT NULL DEFAULT '', acknowledged_at TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS partnership_projects (id INTEGER PRIMARY KEY AUTOINCREMENT, project_code TEXT UNIQUE NOT NULL, project_name TEXT NOT NULL, partner_name TEXT NOT NULL DEFAULT '', project_type TEXT NOT NULL DEFAULT 'Equity Share', total_invested INTEGER NOT NULL DEFAULT 0, return_funds INTEGER NOT NULL DEFAULT 0, remaining_balance INTEGER NOT NULL DEFAULT 0, duration TEXT NOT NULL DEFAULT '', start_date TEXT NOT NULL DEFAULT '', end_date TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'ACTIVE', notes TEXT NOT NULL DEFAULT '', created_by_name TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS company_financial_records (id INTEGER PRIMARY KEY AUTOINCREMENT, record_code TEXT UNIQUE NOT NULL, category TEXT NOT NULL, direction TEXT NOT NULL DEFAULT 'IN', amount INTEGER NOT NULL DEFAULT 0, description TEXT NOT NULL DEFAULT '', counterparty TEXT NOT NULL DEFAULT '', record_date TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'POSTED', recorded_by_name TEXT NOT NULL DEFAULT '', created_at TEXT DEFAULT (datetime('now')));
      CREATE TABLE IF NOT EXISTS otp_verifications (id INTEGER PRIMARY KEY AUTOINCREMENT, target TEXT NOT NULL, channel TEXT NOT NULL DEFAULT 'sms', purpose TEXT NOT NULL DEFAULT 'signup', code_hash TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, expires_at TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')));
    `);

    this.ensureSqliteColumn('admin_users', 'role', "TEXT NOT NULL DEFAULT 'admin'");
    this.ensureSqliteColumn('admin_users', 'approval_limit', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('admin_users', 'is_active', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureSqliteColumn('admin_users', 'phone', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('admin_users', 'staff_code', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('admin_users', 'service_team', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('members', 'pg_pass_hash', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('members', 'password_updated_at', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('members', 'password_changed_by', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('members', 'national_id', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('members', 'joined_date', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('members', 'notes', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('service_requests', 'service_team', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('account_applications', 'service_team', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('account_applications', 'review_feedback', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('account_applications', 'email', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('account_applications', 'password_hash', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('account_applications', 'pg_pass_hash', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('account_applications', 'auth_provider', "TEXT NOT NULL DEFAULT 'staff'");
    this.ensureSqliteColumn('account_applications', 'signup_source', "TEXT NOT NULL DEFAULT 'staff_desk'");
    this.ensureSqliteColumn('transaction_requests', 'service_team', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('transaction_requests', 'routing_tier', "TEXT NOT NULL DEFAULT 'MANAGER_APPROVAL_REQUIRED'");
    this.ensureSqliteColumn('receipts', 'service_code', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('receipts', 'client_national_id', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('receipts', 'balance_after', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('receipts', 'approved_by_name', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('receipts', 'provider_tx_id', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('password_reset_tokens', 'reset_token_hash', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('investments', 'returns_date', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('loans', 'return_date', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('member_cycles', 'cycle_number', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureSqliteColumn('member_cycles', 'cycle_type', "TEXT NOT NULL DEFAULT 'public'");
    this.ensureSqliteColumn('staff_group_messages', 'is_edited', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('staff_group_messages', 'edited_at', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('staff_group_messages', 'is_deleted', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('staff_group_messages', 'deleted_at', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('staff_group_messages', 'deleted_by_name', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('client_support_messages', 'is_edited', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('client_support_messages', 'edited_at', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('client_support_messages', 'is_deleted', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('client_support_messages', 'deleted_at', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('client_support_messages', 'deleted_by_name', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('scheduled_appointments', 'consultation_type', "TEXT NOT NULL DEFAULT 'Advisory Consultation'");
    this.ensureSqliteColumn('scheduled_appointments', 'confirmed_at', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('scheduled_appointments', 'manager_edited_by', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('scheduled_appointments', 'manager_edited_at', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('internal_expenses', 'accounting_scope', "TEXT NOT NULL DEFAULT 'DEPARTMENT'");
    this.ensureSqliteColumn('internal_expenses', 'department_name', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('internal_expenses', 'requires_md_approval', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('internal_expenses', 'creator_id', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('internal_expenses', 'creator_name', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('internal_expenses', 'approver_id', 'INTEGER');
    this.ensureSqliteColumn('internal_expenses', 'approver_name', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('internal_expenses', 'approver_role', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('internal_expenses', 'decision_reason', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('internal_expenses', 'approved_at', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('internal_expenses', 'posted_at', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('staff_tasks', 'details', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('staff_tasks', 'assigned_department', "TEXT NOT NULL DEFAULT 'operations'");
    this.ensureSqliteColumn('staff_tasks', 'assigned_to_id', 'INTEGER');
    this.ensureSqliteColumn('staff_tasks', 'assigned_to_name', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('staff_tasks', 'created_by_id', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('staff_tasks', 'created_by_name', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('admin_users', 'failed_login_attempts', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('admin_users', 'is_locked', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('admin_users', 'locked_at', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('admin_users', 'unauth_attempts', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('members', 'failed_login_attempts', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('members', 'is_locked', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('members', 'locked_at', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('members', 'photo_url', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('members', 'location', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('members', 'comm_pref', "TEXT NOT NULL DEFAULT 'SMS'");
    this.ensureSqliteColumn('members', 'is_restricted', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('receipts', 'balance_before', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('investment_plans', 'min_return', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('investment_plans', 'max_return', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('investments', 'min_return', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('investments', 'max_return', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('loans', 'installment_number', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureSqliteColumn('loans', 'total_installments', 'INTEGER NOT NULL DEFAULT 1');
    this.ensureSqliteColumn('loans', 'installment_amount', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('loans', 'penalty_amount', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('loans', 'amount_repaid', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureSqliteColumn('loans', 'last_installment_due', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('loans', 'defaulted_at', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('loans', 'account_number', "TEXT NOT NULL DEFAULT ''");
    this.ensureSqliteColumn('member_cycles', 'status', "TEXT NOT NULL DEFAULT 'active'");

    // Seed defaults into SQLite
    this.seedSqliteDefaults();

    // Backfill returns_date, return_date, savings Locked/Available, and client wording on defaults
    const invs = this.sqliteDb.prepare("SELECT id, duration, created_at, returns_date FROM investments").all() as any[];
    for (const inv of invs) {
      if (!inv.returns_date) {
        const rd = computeReturnsDate(String(inv.created_at || todayISO()), String(inv.duration || '60 Days'));
        this.sqliteDb.prepare('UPDATE investments SET returns_date = ? WHERE id = ?').run(rd, inv.id);
      }
    }
    const lns = this.sqliteDb.prepare("SELECT id, duration, request_date, return_date FROM loans").all() as any[];
    for (const ln of lns) {
      if (!ln.return_date) {
        const rd = computeLoanReturnDate(String(ln.request_date || todayISO()), String(ln.duration || '30 days'));
        this.sqliteDb.prepare('UPDATE loans SET return_date = ? WHERE id = ?').run(rd, ln.id);
      }
    }
    const savs = this.sqliteDb.prepare("SELECT id, account_type, status FROM savings").all() as any[];
    for (const sv of savs) {
      const normalized = normalizeSavingsStatus(sv.account_type, sv.status);
      if (sv.status !== normalized && String(sv.status).toLowerCase() === 'active') {
        this.sqliteDb.prepare('UPDATE savings SET status = ? WHERE id = ?').run(normalized, sv.id);
      }
    }

    // Migrate legacy folder paths & heavy PNG extension in existing SQLite rows
    const legacyAssetDir = ['assets', ['ai', 'studio'].join('')].join('/');
    const legacySlash = `/${legacyAssetDir}/`;
    const legacyBare = `${legacyAssetDir}/`;
    const legacyLike = `%${legacyBare}%`;
    this.sqliteDb.prepare('UPDATE site_settings SET value = REPLACE(REPLACE(value, ?, ?), ?, ?) WHERE value LIKE ?').run(legacySlash, '/assets/shimogy/', legacyBare, 'assets/shimogy/', legacyLike);
    this.sqliteDb.prepare('UPDATE hero_slides SET image_url = REPLACE(REPLACE(image_url, ?, ?), ?, ?) WHERE image_url LIKE ?').run(legacySlash, '/assets/shimogy/', legacyBare, 'assets/shimogy/', legacyLike);
    this.sqliteDb.prepare('UPDATE testimonials SET photo_url = REPLACE(REPLACE(photo_url, ?, ?), ?, ?) WHERE photo_url LIKE ?').run(legacySlash, '/assets/shimogy/', legacyBare, 'assets/shimogy/', legacyLike);
    this.sqliteDb.prepare("UPDATE investment_plans SET image_url = REPLACE(REPLACE(REPLACE(image_url, ?, '/assets/shimogy/'), ?, 'assets/shimogy/'), 'grocery_3e5981e4.PNG', 'grocery_3e5981e4.jpg') WHERE image_url LIKE ? OR image_url LIKE '%grocery_3e5981e4.PNG%'").run(legacySlash, legacyBare, legacyLike);
    this.sqliteDb.prepare("UPDATE public_cycles SET image_url = REPLACE(REPLACE(REPLACE(image_url, ?, '/assets/shimogy/'), ?, 'assets/shimogy/'), 'grocery_3e5981e4.PNG', 'grocery_3e5981e4.jpg') WHERE image_url LIKE ? OR image_url LIKE '%grocery_3e5981e4.PNG%'").run(legacySlash, legacyBare, legacyLike);
    this.sqliteDb.prepare('UPDATE updates SET image_url = REPLACE(REPLACE(image_url, ?, ?), ?, ?) WHERE image_url LIKE ?').run(legacySlash, '/assets/shimogy/', legacyBare, 'assets/shimogy/', legacyLike);

    // Migrate any non-SIG account numbers in SQLite to SIG-XXXX-XXXX-XXXX
    const legacySqliteAccs = this.sqliteDb
      .prepare('SELECT id, member_id, product_type, account_number FROM accounts ORDER BY id ASC')
      .all() as Array<{ id: number; member_id: number; product_type: string; account_number: string }>;
    const usedSqliteSig = new Set<string>(
      legacySqliteAccs
        .map((a) => String(a.account_number || '').toUpperCase())
        .filter((n) => /^SIG-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(n))
    );
    for (const acc of legacySqliteAccs) {
      const oldNo = String(acc.account_number || '').trim();
      if (/^SIG-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(oldNo)) continue;
      const pt = String(acc.product_type || '').toLowerCase();
      const svc4 = pt.includes('invest') ? '0201' : pt.includes('loan') ? '0203' : pt.includes('cycle') ? '0204' : '0202';
      const mid4 = String(Math.abs(Number(acc.member_id || acc.id || 1)) % 10000).padStart(4, '0');
      let seq = Math.max(1, Number(acc.id || 1));
      let nextNo = `SIG-${svc4}-${mid4}-${String(seq % 10000).padStart(4, '0')}`;
      while (usedSqliteSig.has(nextNo)) {
        seq += 1;
        nextNo = `SIG-${svc4}-${mid4}-${String(seq % 10000).padStart(4, '0')}`;
      }
      usedSqliteSig.add(nextNo);
      this.sqliteDb.prepare('UPDATE accounts SET account_number = ? WHERE id = ?').run(nextNo, acc.id);
      if (oldNo) {
        this.sqliteDb.prepare('UPDATE account_applications SET generated_account_number = ? WHERE generated_account_number = ?').run(nextNo, oldNo);
        this.sqliteDb.prepare('UPDATE transaction_requests SET account_number = ? WHERE account_number = ?').run(nextNo, oldNo);
        this.sqliteDb.prepare('UPDATE ledger_entries SET account_number = ? WHERE account_number = ?').run(nextNo, oldNo);
        this.sqliteDb.prepare('UPDATE receipts SET account_number = ? WHERE account_number = ?').run(nextNo, oldNo);
      }
    }
  }

  private seedSqliteDefaults() {
    const defaultSettings: Record<string, string> = {
      company_name: 'SHIMOGY Investment Group Ltd',
      short_name: 'SHIMOGY',
      slogan: 'Partners for Life',
      registration_info: 'Registered Investment & Community Savings Group | Kawempe Tula, Kampala, Uganda',
      phone_primary: '+256 752 259 416',
      phone_secondary: '+256 746 788 042',
      whatsapp_number: '256752259416',
      email: 'shimogygroup@gmail.com',
      address: 'Kawempe Tula, Kampala, Uganda · P.O. Box 103280, Kawempe',
      working_hours: 'Monday - Saturday: 8:00 AM - 6:00 PM EAT (Sunday: Closed)',
      social_facebook: 'https://www.facebook.com/share/r/1CR2Q4xdwC/',
      social_tiktok: 'https://tiktok.com/@shimogygroup.com',
      social_youtube: 'https://youtube.com/@shimogygroup',
      social_instagram: 'https://www.instagram.com/shimogygroup',
      logo_url: '/assets/shimogy/shimogy_app_logo.jpg',
      about_mission: 'To offer smart and profitable investment opportunities with simplified financial solutions to all our local and international clients.',
      about_vision: 'To lead a positive financial transformation through smart investments and simplified financial solutions across the globe.',
      about_story: 'SHIMOGY Investment Group Ltd is a Kampala-based investment and community savings organization operating from Kawempe Tula. Founded in 2025, we structure local business ventures, savings accounts, rotating community cycles, and client financing with transparent reporting.',
      stats_members: '200+',
      stats_capital: 'UGX 50M+',
      stats_years: 'Since 2025',
      stats_hours: 'Mon - Sat, 8AM - 6PM',
      risk_disclosure: 'All investments carry operational and market risk. Projected returns are estimates based on business cycle performance and are not unconditionally guaranteed.',
      age_consent_policy: 'Account holders must be at least 18 years old. Savings accounts for minors under 18 require verified parent or legal guardian consent and supervision.',
      quick_updates_ticker: 'Welcome to SHIMOGY Investment Group Ltd — Explore active community savings cycles, structured investment plans, and client accounts in Kawempe Tula, Kampala. Contact Operations via WhatsApp for daily guidance.',
      finance_simple_tx_limit: '1000000',
      manager_expense_limit: '1000000',
      withdrawal_charge_pct: '5'
    };
    const upsertSetting = this.sqliteDb.prepare('INSERT OR IGNORE INTO site_settings (key, value) VALUES (?, ?)');
    for (const [k, v] of Object.entries(defaultSettings)) {
      upsertSetting.run(k, v);
    }
    this.sqliteDb.prepare("UPDATE site_settings SET value = '/assets/shimogy/shimogy_app_logo.jpg' WHERE key = 'logo_url' AND (value LIKE '%logo2_be71428a%' OR value LIKE '%logobg_263a028d%' OR value LIKE '%logo_0d5f0bde%' OR value LIKE '%logobg_e003f953%' OR value = '')").run();
    this.sqliteDb.prepare("UPDATE site_settings SET value = 'https://www.facebook.com/share/r/1CR2Q4xdwC/' WHERE key = 'social_facebook' AND (value = '' OR value = 'https://www.facebook.com')").run();
    this.sqliteDb.prepare("UPDATE site_settings SET value = 'https://tiktok.com/@shimogygroup.com' WHERE key = 'social_tiktok' AND (value = '' OR value = 'https://www.tiktok.com')").run();
    this.sqliteDb.prepare("UPDATE site_settings SET value = 'https://youtube.com/@shimogygroup' WHERE key = 'social_youtube' AND (value = '' OR value = 'https://www.youtube.com')").run();
    this.sqliteDb.prepare("UPDATE site_settings SET value = 'https://www.instagram.com/shimogygroup' WHERE key = 'social_instagram' AND (value = '' OR value = 'https://www.instagram.com')").run();

    const envPass = String(process.env.ADMIN_PASSWORD || '').trim();
    const hasConfiguredEnvPass = Boolean(envPass && envPass !== 'CHANGE_ME_ON_DEPLOY');
    const seededAdminHash = hasConfiguredEnvPass
      ? hashPassword(envPass)
      : `unclaimed:${crypto.randomBytes(32).toString('hex')}`;
    const insertAdminIgnore = this.sqliteDb.prepare('INSERT OR IGNORE INTO admin_users (email, name, password_hash, role, approval_limit, is_active, staff_code) VALUES (?, ?, ?, ?, ?, 1, ?)');
    for (const em of [process.env.ADMIN_EMAIL || 'admin@shimogy.com', 'maleham06@gmail.com', 'mal77ham@gmail.com']) {
      insertAdminIgnore.run(em.toLowerCase(), 'SHIMOGY Managing Director', seededAdminHash, 'admin', 0, 'STF-MD-001');
    }
    const deptStaffSeeds: [string, string, string, number, string][] = [
      ['operations@shimogy.com', 'Operations & Teller Officer', 'operations', 0, 'STF-OPE-001'],
      ['manager@shimogy.com', 'Credit & Operations Manager', 'manager', 5000000, 'STF-MGR-001'],
      ['finance@shimogy.com', 'Finance Execution Officer', 'finance', 0, 'STF-FIN-001'],
      ['tech@shimogy.com', 'Tech & Marketing Lead', 'tech_market', 0, 'STF-MKT-001']
    ];
    for (const [dEmail, dName, dRole, dLimit, dCode] of deptStaffSeeds) {
      insertAdminIgnore.run(dEmail, dName, seededAdminHash, dRole, dLimit, dCode);
    }

    this.sqliteDb.prepare("UPDATE site_settings SET value = REPLACE(value, '2023', '2025') WHERE value LIKE '%2023%'").run();
    this.sqliteDb.prepare("UPDATE site_settings SET value = 'Kawempe Tula, Kampala, Uganda · P.O. Box 103280, Kawempe' WHERE key = 'address' AND value NOT LIKE '%103280%'").run();
    this.sqliteDb.prepare("UPDATE hero_slides SET badge_text = REPLACE(badge_text, '2023', '2025'), title = REPLACE(title, '2023', '2025'), subtitle = REPLACE(subtitle, '2023', '2025') WHERE badge_text LIKE '%2023%' OR title LIKE '%2023%' OR subtitle LIKE '%2023%'").run();
    this.sqliteDb.prepare("UPDATE receipts SET receipt_number = SUBSTR(receipt_number, 5) WHERE receipt_number LIKE 'SIG-0%'").run();
    this.sqliteDb.prepare("UPDATE receipts SET status = 'Success' WHERE status = 'EXECUTED_POSTED'").run();

    const heroCount = this.sqliteDb.prepare('SELECT COUNT(*) as c FROM hero_slides').get() as { c: number };
    if (heroCount.c === 0) {
      const stmt = this.sqliteDb.prepare('INSERT INTO hero_slides (badge_text, title, subtitle, cta_text, cta_link, image_url, image_alt, sort_order, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)');
      stmt.run('Kawempe Tula, Kampala · Established 2025', 'Structured Investments for Steady Financial Growth', 'Participate in vetted local business ventures, transparent savings accounts, and community saving cycles managed by our Kampala operations team.', 'Explore Investment Plans', 'investments.html', '/assets/shimogy/partnership_65dac3a6.jpg', 'Business partners shaking hands over a structured investment partnership agreement', 1);
      stmt.run('Transparent Portfolio Tracking', 'Real-Time Visibility Into Every Shilling You Invest', 'Monitor your active plans, fixed savings accounts, cycle schedules, and loan balances from your secure client portal at any time.', 'Open Client Portal', 'dashboard.html', '/assets/shimogy/graph_ddbd7244.jpg', 'Financial growth chart and portfolio analytics presentation', 2);
      stmt.run('Community & Enterprise Financing', 'Savings Accounts and Rotating Cycles Built on Trust', 'Choose a flexible Current Account, earn 7% annual interest on a Fixed Account, or join a structured community savings cycle.', 'View Savings Options', 'savings.html', '/assets/shimogy/restaurant_ad866c9e.jpg', 'Active Ugandan hospitality venture supported by SHIMOGY Investment Group', 3);
    }

    const testCount = this.sqliteDb.prepare('SELECT COUNT(*) as c FROM testimonials').get() as { c: number };
    if (testCount.c === 0) {
      const stmt = this.sqliteDb.prepare('INSERT INTO testimonials (client_name, role, location, quote, photo_url, photo_alt, sort_order, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, 1)');
      stmt.run('Nansikombi Josephine', 'Verified Client', 'Kampala, Uganda', 'Shimogy Investment Group has helped me work toward my financial goals through structured investment opportunities and fair lending terms.', '/assets/shimogy/josephine_a1a0850e.jpg', 'Portrait of SHIMOGY client Nansikombi Josephine outdoors in Kampala', 1);
      stmt.run('Namala Florence', 'Verified Client', 'Mbarara, Uganda', 'I save with Shimogy Investment Group from Mbarara. The structured savings cycles helped me build consistent saving habits.', '/assets/shimogy/Namala_406c7774.jpg', 'Portrait of SHIMOGY client Namala Florence at a local retail outlet', 2);
      stmt.run('Mbabali Patrick', 'Verified Investor', 'Kawempe, Kampala', 'Transparency is what sets SHIMOGY apart. My client dashboard reflects every contribution clearly, and I have reinvested across multiple cycles.', '/assets/shimogy/patrick_ebf0c1be.jpg', 'Portrait of SHIMOGY investor Mbabali Patrick', 3);
    }

    const planCount = this.sqliteDb.prepare('SELECT COUNT(*) as c FROM investment_plans').get() as { c: number };
    if (planCount.c === 0) {
      const stmt = this.sqliteDb.prepare('INSERT INTO investment_plans (name, price, expected_return, duration, risk, risk_level, description, image_url, image_alt, slots_left, status, badge) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      stmt.run("Men's Hair Salon", 200000, 250000, '30 Days', 'Low', 1, 'Participate in an active Kampala grooming and barbershop enterprise with consistent daily customer flow.', '/assets/shimogy/saloon_90076cb0.jpg', "Modern men's hair salon interior with barber stations and mirrors", 5, 'available', 'New');
      stmt.run('Poultry Farm', 500000, 700000, '60 Days', 'Low', 1, 'Structured agricultural cycle supporting managed poultry production and regional supply.', '/assets/shimogy/poultry_4e5861c3.jpg', 'Managed poultry farm housing healthy laying hens in Uganda', 3, 'available', 'Popular');
      stmt.run('Restaurant Enterprise', 500000, 700000, '45 Days', 'Medium', 2, 'Working capital allocation for established catering and dining operations in Kampala.', '/assets/shimogy/restaurant_ad866c9e.jpg', 'Prepared dining tables at an outdoor restaurant venue', 4, 'available', 'Trending');
      stmt.run('Grocery Store', 800000, 1200000, '60 Days', 'Medium', 2, 'Inventory expansion for high-turnover fresh produce and household grocery retail.', '/assets/shimogy/grocery_3e5981e4.jpg', 'Fresh produce and grocery retail store display shelves', 2, 'available', 'Featured');
      stmt.run('Transport Business', 1000000, 1500000, '90 Days', 'High', 3, 'Commercial passenger and logistics vehicle operations along high-demand Kampala corridors.', '/assets/shimogy/transport_459a1a5e.jpg', 'Commercial passenger transport vehicles operating in Kampala', 1, 'available', 'Trending');
      stmt.run('Modern Construction', 2500000, 3500000, '120 Days', 'Low', 1, 'Materials supply and project financing for vetted residential and commercial construction contracts.', '/assets/shimogy/partnership_65dac3a6.jpg', 'Project partnership agreement for commercial development', 2, 'available', '');
    }

    const cycleCount = this.sqliteDb.prepare('SELECT COUNT(*) as c FROM public_cycles').get() as { c: number };
    if (cycleCount.c === 0) {
      const stmt = this.sqliteDb.prepare('INSERT INTO public_cycles (name, contribution, payout_duration, description, image_url, image_alt, status) VALUES (?, ?, ?, ?, ?, ?, ?)');
      stmt.run('Group 1 - Kawempe Savers', 3000, 'Weekly', 'Accessible entry-level weekly contribution cycle designed for steady community saving.', '/assets/shimogy/partnership_65dac3a6.jpg', 'Kawempe Savers community savings cycle partnership', 'Active');
      stmt.run('Group 2 - Weekly Builders', 5000, 'Weekly', 'Weekly group savings cycle helping clients accumulate capital for personal projects.', '/assets/shimogy/graph_ddbd7244.jpg', 'Weekly Builders financial planning and savings progress chart', 'Active');
      stmt.run('Group 3 - Bwaise United', 10000, 'Weekly', 'Mid-tier rotational savings circle tailored for small business owners and traders.', '/assets/shimogy/grocery_3e5981e4.jpg', 'Bwaise United small business traders savings group', 'Active');
      stmt.run('Group 4 - Kampala Trust', 50000, 'Monthly', 'Monthly structured contribution cycle for larger target payouts and business expansion.', '/assets/shimogy/restaurant_ad866c9e.jpg', 'Kampala Trust monthly savings circle', 'Active');
    }

    const updCount = this.sqliteDb.prepare('SELECT COUNT(*) as c FROM updates').get() as { c: number };
    if (updCount.c === 0) {
      const stmt = this.sqliteDb.prepare("INSERT INTO updates (title, category, excerpt, detail, image_url, image_alt, published_date, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'published')");
      stmt.run('New Client Portal & Transparent Portfolio Tracking', 'news', 'Clients can now view active investments, fixed accounts, loans, and cycle schedules in real time.', 'Our upgraded portal connects directly to our central operations database, ensuring every newly recorded investment plan, Fixed Account deposit, loan approval, and cycle payout schedule appears promptly in your client dashboard.', '/assets/shimogy/graph_ddbd7244.jpg', 'Portfolio growth and digital client tracking dashboard overview', '2026-11-10');
      stmt.run('Fixed Account Annual Interest & Loan Equivalency', 'tip', 'Earn 7% annual interest on Fixed Accounts and qualify for up to 85% fixed equivalency loans.', 'Clients holding an active Fixed Account benefit from 7% annual interest paid at the end of the fixed duration with zero monthly fees, plus eligibility for a client loan up to 85% of their fixed deposit balance.', '/assets/shimogy/partnership_65dac3a6.jpg', 'Fixed account savings and client financing partnership', '2026-11-02');
      stmt.run('Poultry & Hospitality Cycles Open for Q4', 'event', 'Operations Team has verified new slots across Poultry Farm and Restaurant Enterprise cycles.', 'Our Kawempe operations team conducts physical site checks before opening new investment slots. Interested clients can submit a slot request online and finalize verification directly with our office.', '/assets/shimogy/poultry_4e5861c3.jpg', 'Poultry farm operation monitored by SHIMOGY operations team', '2026-10-24');
      stmt.run('Youth & Guardian-Supervised Savings Guidance', 'story', 'How families in Kampala are using structured savings to prepare for school fees and household goals.', 'With verified parent or legal guardian consent, families can build disciplined savings habits for education and long-term milestones while maintaining full transparency through our Kawempe office.', '/assets/shimogy/Namala_406c7774.jpg', 'SHIMOGY client Namala Florence sharing her savings journey', '2026-10-12');
    }

    const memCount = this.sqliteDb.prepare('SELECT COUNT(*) as c FROM members').get() as { c: number };
    if (memCount.c === 0) {
      const info = this.sqliteDb.prepare('INSERT INTO members (name, phone, email, group_name, balance, total_invested, status, password_hash, pg_pass_hash, age_verified) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)').run(
        'Nansikombi Josephine', '0752259416', 'josephine@example.com', 'Group 1 - Kawempe Savers', 750000, 500000, 'active', hashPassword('9416'), hashPgPassword('9416')
      );
      const mid = Number(info.lastInsertRowid);
      const retDate = computeReturnsDate(todayISO(), '60 Days');
      const loanRetDate = computeLoanReturnDate(todayISO(), '30 days');
      this.sqliteDb.prepare('INSERT INTO investments (member_id, member_phone, member_name, plan_name, amount, expected_return, duration, returns_date, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        mid, '0752259416', 'Nansikombi Josephine', 'Poultry Farm', 500000, 700000, '60 Days', retDate, 'active'
      );
      this.sqliteDb.prepare('INSERT INTO savings (member_id, member_phone, member_name, account_type, balance, status) VALUES (?, ?, ?, ?, ?, ?)').run(
        mid, '0752259416', 'Nansikombi Josephine', 'Fixed Account', 250000, 'Locked'
      );
      this.sqliteDb.prepare('INSERT INTO loans (member_id, member_phone, member_name, amount, purpose, duration, interest_rate, status, return_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        mid, '0752259416', 'Nansikombi Josephine', 150000, 'Stock replenishment', '30 days', '10%', 'active', loanRetDate
      );
      this.sqliteDb.prepare('INSERT INTO member_cycles (member_id, member_phone, member_name, cycle_name, contribution, payout_duration, number_of_members, cycle_number, cycle_type, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        mid, '0752259416', 'Nansikombi Josephine', 'Group 1 - Kawempe Savers', 3000, 'Weekly', 8, 3, 'public', 'active'
      );
      this.sqliteDb.prepare('INSERT OR IGNORE INTO accounts (account_number, member_id, member_phone, member_name, product_type, status, balance, opened_by, approved_by, activated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        'SIG-0202-0001-0001', mid, '0752259416', 'Nansikombi Josephine', 'Secure Savings', 'ACTIVE', 250000, 'Operations Team', 'Manager Review', nowTimestampISO()
      );
      this.sqliteDb.prepare('INSERT OR IGNORE INTO communications_consent (phone, member_id, member_name, sms_opt_in, whatsapp_opt_in, promotional_opt_in, preferred_channel, opted_out) VALUES (?, ?, ?, 1, 1, 1, ?, 0)').run(
        '0752259416', mid, 'Nansikombi Josephine', 'SMS'
      );
    }

    // Seed 6 distinct SHIMOGY services in services_catalogue
    const defaultServices: [string, string, string, string, string, number, number][] = [
      ['secure_savings', 'Secure Savings', 'financial', 'Flexible Current Accounts and 7% annual-return Fixed Deposit Accounts in UGX.', 'Savings Ledger', 1, 1],
      ['smart_loans', 'Smart Loans', 'financial', 'Collateral and equivalency-backed client loans from UGX 50,000 to UGX 2,000,000.', 'Loan Portfolio', 1, 2],
      ['smart_investments', 'Smart Investment Opportunities', 'financial', 'Vetted local business ventures in agriculture, retail, hospitality, transport, and construction.', 'Investment Ledger', 1, 3],
      ['saving_cycles', 'Saving Cycles', 'financial', 'Structured rotating community and private savings circles with verified turn schedules.', 'Saving Cycles', 1, 4],
      ['business_consultation', 'Business Consultation', 'advisory', 'One-on-one enterprise structuring, financial diagnostic, bookkeeping readiness, and SME growth advisory.', 'Business Consultation', 0, 5],
      ['business_partnership', 'Business Partnership', 'advisory', 'Joint-venture structuring, capital co-investment evaluations, supplier alliances, and strategic expansion partnerships.', 'Business Partnership', 0, 6]
    ];
    const insertService = this.sqliteDb.prepare(
      'INSERT OR IGNORE INTO services_catalogue (code, name, category, description, reporting_category, changes_balance, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const row of defaultServices) {
      insertService.run(...row);
    }

    // Seed configurable transaction routing rules
    const defaultRouting: [string, string, number, number, number][] = [
      ['deposit', 'secure_savings', 1, 1, 1],
      ['withdrawal', 'secure_savings', 1, 1, 0],
      ['loan_disbursement', 'smart_loans', 1, 1, 0],
      ['loan_repayment', 'smart_loans', 1, 1, 1],
      ['investment_contribution', 'smart_investments', 1, 1, 1],
      ['investment_return', 'smart_investments', 1, 1, 0],
      ['cycle_contribution', 'saving_cycles', 1, 1, 1],
      ['cycle_payout', 'saving_cycles', 1, 1, 0],
      ['fee', 'business_consultation', 1, 1, 1],
      ['refund', 'secure_savings', 1, 1, 0],
      ['transfer', 'secure_savings', 1, 1, 0],
      ['adjustment', 'secure_savings', 1, 1, 0]
    ];
    const insertRouting = this.sqliteDb.prepare(
      'INSERT OR IGNORE INTO transaction_routing_rules (transaction_type, service_code, requires_manager_approval, requires_finance_execution, allow_teller_intake_ref) VALUES (?, ?, ?, ?, ?)'
    );
    for (const row of defaultRouting) {
      insertRouting.run(...row);
    }

    // Seed central SMS/WhatsApp templates
    const defaultTemplates: [string, number, string, string, string, string][] = [
      ['TX_RECEIPT_NOTICE', 1, 'Official Posted Transaction Notice', 'transaction_notice', 'SMS', 'SHIMOGY: Dear {name}, your {service} ({type}) of UGX {amount} has been processed. Receipt: {receipt}. Thank you.'],
      ['ACCOUNT_WELCOME', 1, 'Activated Account Welcome Notice', 'account_welcome', 'SMS', 'SHIMOGY: Welcome {name}. Your {product} account {account_number} is now active. Visit Kawempe Tula or our Client Portal to view updates.'],
      ['LOAN_REMINDER', 1, 'Loan Payment Due Reminder', 'payment_demand', 'SMS', 'SHIMOGY Reminder: Dear {name}, please review your upcoming scheduled repayment on our Client Portal or contact Kawempe Tula office on +256 752 259 416.'],
      ['INVESTMENT_UPDATE', 1, 'Investment Progress & Maturity Update', 'investment_update', 'SMS', 'SHIMOGY: Dear {name}, an update regarding your {service} cycle is now posted. Open the Client Portal for details.'],
      ['ADVISORY_UPDATE', 1, 'Business Consultation & Partnership Notice', 'advisory_notice', 'SMS', 'SHIMOGY Advisory: Dear {name}, our advisory desk has updated your {service} enquiry ({code}). Reply or call +256 752 259 416.'],
      ['COMPANY_ANNOUNCEMENT', 1, 'General Company Announcement', 'company_announcement', 'SMS', 'SHIMOGY Group Notice: {message} Enquiries: +256 752 259 416.']
    ];
    const insertTpl = this.sqliteDb.prepare(
      'INSERT OR IGNORE INTO message_templates (template_code, version, title, category, channel, body) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const row of defaultTemplates) {
      insertTpl.run(...row);
    }

    // Ensure at least one default active account row exists for every active member missing an accounts row
    const missingAccMembers = this.sqliteDb.prepare(
      "SELECT id, name, phone, balance FROM members WHERE id NOT IN (SELECT member_id FROM accounts)"
    ).all() as any[];
    for (const m of missingAccMembers) {
      const m4 = String(Math.abs(Number(m.id || 1)) % 10000).padStart(4, '0');
      const accNum = `SIG-0202-${m4}-${m4}`;
      this.sqliteDb.prepare(
        'INSERT OR IGNORE INTO accounts (account_number, member_id, member_phone, member_name, product_type, status, balance, opened_by, approved_by, activated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(accNum, m.id, m.phone, m.name, 'Secure Savings', 'ACTIVE', Number(m.balance || 0), 'System', 'System', nowTimestampISO());
      this.sqliteDb.prepare(
        'INSERT OR IGNORE INTO communications_consent (phone, member_id, member_name, sms_opt_in, whatsapp_opt_in, promotional_opt_in, preferred_channel, opted_out) VALUES (?, ?, ?, 1, 0, 1, ?, 0)'
      ).run(m.phone, m.id, m.name, 'SMS');
    }
  }

  public async initialize(): Promise<void> {
    this.initSqliteSchemaAndBackfill();
    const pgUrl = resolvePostgresConnectionString();
    if (!pgUrl) {
      this.mode = 'sqlite';
      this.rootRunner = new SqliteRunner(this.sqliteDb);
      return;
    }

    try {
      const pool = new Pool({
        connectionString: pgUrl,
        ssl: { rejectUnauthorized: false },
        max: 10,
        idleTimeoutMillis: 20000,
        connectionTimeoutMillis: 12000,
        keepAlive: true,
        keepAliveInitialDelayMillis: 10000
      });
      pool.on('error', (err) => {
        console.warn('PostgreSQL idle pool client error:', err?.message || err);
      });
      await pool.query('SELECT 1');
      let schemaUpToDate = false;
      try {
        const verRes = await pool.query("SELECT value FROM site_settings WHERE key = 'shimogy_schema_version' LIMIT 1");
        if (String(verRes.rows?.[0]?.value || '') === '2026_5') {
          schemaUpToDate = true;
        }
      } catch (_verErr) {
        schemaUpToDate = false;
      }

      if (!schemaUpToDate) {
        try {
          await pool.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
        } catch (_extErr) {}
        await pool.query(PG_SCHEMA_SQL);
        // Idempotent column migrations on existing Postgres deployments
        await pool.query("ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'admin'");
        await pool.query('ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS approval_limit BIGINT NOT NULL DEFAULT 0');
        await pool.query('ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS is_active INTEGER NOT NULL DEFAULT 1');
        await pool.query("ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS staff_code TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS service_team TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS pg_pass_hash TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS password_updated_at TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS password_changed_by TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS national_id TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS joined_date TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS service_team TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS service_team TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS review_feedback TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS password_hash TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS pg_pass_hash TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS auth_provider TEXT NOT NULL DEFAULT 'staff'");
        await pool.query("ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS signup_source TEXT NOT NULL DEFAULT 'staff_desk'");
        await pool.query("ALTER TABLE transaction_requests ADD COLUMN IF NOT EXISTS service_team TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE transaction_requests ADD COLUMN IF NOT EXISTS routing_tier TEXT NOT NULL DEFAULT 'MANAGER_APPROVAL_REQUIRED'");
        await pool.query("ALTER TABLE receipts ADD COLUMN IF NOT EXISTS service_code TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE receipts ADD COLUMN IF NOT EXISTS client_national_id TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE receipts ADD COLUMN IF NOT EXISTS balance_after BIGINT NOT NULL DEFAULT 0");
        await pool.query("ALTER TABLE receipts ADD COLUMN IF NOT EXISTS approved_by_name TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE receipts ADD COLUMN IF NOT EXISTS provider_tx_id TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE password_reset_tokens ADD COLUMN IF NOT EXISTS reset_token_hash TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE investments ADD COLUMN IF NOT EXISTS returns_date TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE loans ADD COLUMN IF NOT EXISTS return_date TEXT NOT NULL DEFAULT ''");
        await pool.query('ALTER TABLE member_cycles ADD COLUMN IF NOT EXISTS cycle_number INTEGER NOT NULL DEFAULT 1');
        await pool.query("ALTER TABLE member_cycles ADD COLUMN IF NOT EXISTS cycle_type TEXT NOT NULL DEFAULT 'public'");
        await pool.query('ALTER TABLE staff_group_messages ADD COLUMN IF NOT EXISTS is_edited INTEGER NOT NULL DEFAULT 0');
        await pool.query("ALTER TABLE staff_group_messages ADD COLUMN IF NOT EXISTS edited_at TEXT NOT NULL DEFAULT ''");
        await pool.query('ALTER TABLE staff_group_messages ADD COLUMN IF NOT EXISTS is_deleted INTEGER NOT NULL DEFAULT 0');
        await pool.query("ALTER TABLE staff_group_messages ADD COLUMN IF NOT EXISTS deleted_at TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE staff_group_messages ADD COLUMN IF NOT EXISTS deleted_by_name TEXT NOT NULL DEFAULT ''");
        await pool.query('ALTER TABLE client_support_messages ADD COLUMN IF NOT EXISTS is_edited INTEGER NOT NULL DEFAULT 0');
        await pool.query("ALTER TABLE client_support_messages ADD COLUMN IF NOT EXISTS edited_at TEXT NOT NULL DEFAULT ''");
        await pool.query('ALTER TABLE client_support_messages ADD COLUMN IF NOT EXISTS is_deleted INTEGER NOT NULL DEFAULT 0');
        await pool.query("ALTER TABLE client_support_messages ADD COLUMN IF NOT EXISTS deleted_at TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE client_support_messages ADD COLUMN IF NOT EXISTS deleted_by_name TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE scheduled_appointments ADD COLUMN IF NOT EXISTS consultation_type TEXT NOT NULL DEFAULT 'Advisory Consultation'");
        await pool.query("ALTER TABLE scheduled_appointments ADD COLUMN IF NOT EXISTS confirmed_at TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE scheduled_appointments ADD COLUMN IF NOT EXISTS manager_edited_by TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE scheduled_appointments ADD COLUMN IF NOT EXISTS manager_edited_at TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE internal_expenses ADD COLUMN IF NOT EXISTS accounting_scope TEXT NOT NULL DEFAULT 'DEPARTMENT'");
        await pool.query("ALTER TABLE internal_expenses ADD COLUMN IF NOT EXISTS department_name TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE internal_expenses ADD COLUMN IF NOT EXISTS requires_md_approval INTEGER NOT NULL DEFAULT 0");
        await pool.query("ALTER TABLE internal_expenses ADD COLUMN IF NOT EXISTS creator_id BIGINT NOT NULL DEFAULT 0");
        await pool.query("ALTER TABLE internal_expenses ADD COLUMN IF NOT EXISTS creator_name TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE internal_expenses ADD COLUMN IF NOT EXISTS approver_id BIGINT");
        await pool.query("ALTER TABLE internal_expenses ADD COLUMN IF NOT EXISTS approver_name TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE internal_expenses ADD COLUMN IF NOT EXISTS approver_role TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE internal_expenses ADD COLUMN IF NOT EXISTS decision_reason TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE internal_expenses ADD COLUMN IF NOT EXISTS approved_at TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE internal_expenses ADD COLUMN IF NOT EXISTS posted_at TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE staff_tasks ADD COLUMN IF NOT EXISTS details TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE staff_tasks ADD COLUMN IF NOT EXISTS assigned_department TEXT NOT NULL DEFAULT 'operations'");
        await pool.query("ALTER TABLE staff_tasks ADD COLUMN IF NOT EXISTS assigned_to_id BIGINT");
        await pool.query("ALTER TABLE staff_tasks ADD COLUMN IF NOT EXISTS assigned_to_name TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE staff_tasks ADD COLUMN IF NOT EXISTS created_by_id BIGINT NOT NULL DEFAULT 0");
        await pool.query("ALTER TABLE staff_tasks ADD COLUMN IF NOT EXISTS created_by_name TEXT NOT NULL DEFAULT ''");
        await pool.query('ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER NOT NULL DEFAULT 0');
        await pool.query('ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS is_locked INTEGER NOT NULL DEFAULT 0');
        await pool.query("ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS locked_at TEXT NOT NULL DEFAULT ''");
        await pool.query('ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS unauth_attempts INTEGER NOT NULL DEFAULT 0');
        await pool.query('ALTER TABLE members ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER NOT NULL DEFAULT 0');
        await pool.query('ALTER TABLE members ADD COLUMN IF NOT EXISTS is_locked INTEGER NOT NULL DEFAULT 0');
        await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS locked_at TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS photo_url TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS location TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE members ADD COLUMN IF NOT EXISTS comm_pref TEXT NOT NULL DEFAULT 'SMS'");
        await pool.query('ALTER TABLE members ADD COLUMN IF NOT EXISTS is_restricted INTEGER NOT NULL DEFAULT 0');
        await pool.query('ALTER TABLE receipts ADD COLUMN IF NOT EXISTS balance_before BIGINT NOT NULL DEFAULT 0');
        await pool.query('ALTER TABLE investment_plans ADD COLUMN IF NOT EXISTS min_return BIGINT NOT NULL DEFAULT 0');
        await pool.query('ALTER TABLE investment_plans ADD COLUMN IF NOT EXISTS max_return BIGINT NOT NULL DEFAULT 0');
        await pool.query('ALTER TABLE investments ADD COLUMN IF NOT EXISTS min_return BIGINT NOT NULL DEFAULT 0');
        await pool.query('ALTER TABLE investments ADD COLUMN IF NOT EXISTS max_return BIGINT NOT NULL DEFAULT 0');
        await pool.query('ALTER TABLE loans ADD COLUMN IF NOT EXISTS installment_number INTEGER NOT NULL DEFAULT 1');
        await pool.query('ALTER TABLE loans ADD COLUMN IF NOT EXISTS total_installments INTEGER NOT NULL DEFAULT 1');
        await pool.query('ALTER TABLE loans ADD COLUMN IF NOT EXISTS installment_amount BIGINT NOT NULL DEFAULT 0');
        await pool.query('ALTER TABLE loans ADD COLUMN IF NOT EXISTS penalty_amount BIGINT NOT NULL DEFAULT 0');
        await pool.query('ALTER TABLE loans ADD COLUMN IF NOT EXISTS amount_repaid BIGINT NOT NULL DEFAULT 0');
        await pool.query("ALTER TABLE loans ADD COLUMN IF NOT EXISTS last_installment_due TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE loans ADD COLUMN IF NOT EXISTS defaulted_at TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE loans ADD COLUMN IF NOT EXISTS account_number TEXT NOT NULL DEFAULT ''");
        await pool.query("ALTER TABLE member_cycles ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'");
        await pool.query(PG_RLS_SQL);
        await pool.query("INSERT INTO site_settings (key, value) VALUES ('finance_simple_tx_limit', '1000000'), ('manager_expense_limit', '1000000'), ('withdrawal_charge_pct', '5') ON CONFLICT (key) DO NOTHING");
        // Remove all 2023 references in live DB rows (URA compliance)
        await pool.query("UPDATE site_settings SET value = REPLACE(value, '2023', '2025') WHERE value LIKE '%2023%'");
        await pool.query("UPDATE site_settings SET value = 'Kawempe Tula, Kampala, Uganda · P.O. Box 103280, Kawempe' WHERE key = 'address' AND value NOT LIKE '%103280%'");
        await pool.query("UPDATE hero_slides SET badge_text = REPLACE(badge_text, '2023', '2025'), title = REPLACE(title, '2023', '2025'), subtitle = REPLACE(subtitle, '2023', '2025') WHERE badge_text LIKE '%2023%' OR title LIKE '%2023%' OR subtitle LIKE '%2023%'");
        // Strip SIG- prefix from legacy receipt numbers so receipts start with 0 (e.g. 0202-1226-0003)
        await pool.query("UPDATE receipts SET receipt_number = SUBSTRING(receipt_number FROM 5) WHERE receipt_number LIKE 'SIG-0%'");
        await pool.query("UPDATE receipts SET status = 'Success' WHERE status = 'EXECUTED_POSTED'");

        const existingSettings = await pool.query('SELECT COUNT(*) AS c FROM site_settings');
        if (Number(existingSettings.rows[0]?.c || 0) === 0) {
          await this.migrateSqliteToPostgres(pool);
        }

        // Seed V2.0 reference tables into Postgres idempotently
        const svcCount = await pool.query('SELECT COUNT(*) AS c FROM services_catalogue');
        if (Number(svcCount.rows[0]?.c || 0) === 0) {
          const localServices = this.sqliteDb.prepare('SELECT code, name, category, description, reporting_category, changes_balance, is_active, sort_order FROM services_catalogue').all() as any[];
          for (const s of localServices) {
            await pool.query(
              'INSERT INTO services_catalogue (code, name, category, description, reporting_category, changes_balance, is_active, sort_order) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING',
              [s.code, s.name, s.category, s.description, s.reporting_category, s.changes_balance, s.is_active, s.sort_order]
            );
          }
        }
        const rtCount = await pool.query('SELECT COUNT(*) AS c FROM transaction_routing_rules');
        if (Number(rtCount.rows[0]?.c || 0) === 0) {
          const localRoutes = this.sqliteDb.prepare('SELECT transaction_type, service_code, requires_manager_approval, requires_finance_execution, allow_teller_intake_ref FROM transaction_routing_rules').all() as any[];
          for (const r of localRoutes) {
            await pool.query(
              'INSERT INTO transaction_routing_rules (transaction_type, service_code, requires_manager_approval, requires_finance_execution, allow_teller_intake_ref) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
              [r.transaction_type, r.service_code, r.requires_manager_approval, r.requires_finance_execution, r.allow_teller_intake_ref]
            );
          }
        }
        const tplCount = await pool.query('SELECT COUNT(*) AS c FROM message_templates');
        if (Number(tplCount.rows[0]?.c || 0) === 0) {
          const localTpls = this.sqliteDb.prepare('SELECT template_code, version, title, category, channel, body, is_active FROM message_templates').all() as any[];
          for (const t of localTpls) {
            await pool.query(
              'INSERT INTO message_templates (template_code, version, title, category, channel, body, is_active) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING',
              [t.template_code, t.version, t.title, t.category, t.channel, t.body, t.is_active]
            );
          }
        }
        const accCount = await pool.query('SELECT COUNT(*) AS c FROM accounts');
        if (Number(accCount.rows[0]?.c || 0) === 0) {
          await pool.query(`
            INSERT INTO accounts (account_number, member_id, member_phone, member_name, product_type, status, balance, opened_by, approved_by, activated_at)
            SELECT 'SIG-0202-' || LPAD((id % 10000)::text, 4, '0') || '-' || LPAD((id % 10000)::text, 4, '0'), id, phone, name, 'Secure Savings', 'ACTIVE', COALESCE(balance, 0), 'System', 'System', created_at
            FROM members
            ON CONFLICT DO NOTHING
          `);
        }

        // Convert all non-SIG-XXXX-XXXX-XXXX accounts (e.g. legacy SHM-...) to SIG-XXXX-XXXX-XXXX
        await pool.query(`
          DO $$
          DECLARE
            rec record;
            v_svc text;
            v_mid text;
            v_seq integer;
            v_new text;
            v_old text;
          BEGIN
            FOR rec IN
              SELECT id, member_id, product_type, account_number
              FROM public.accounts
              WHERE COALESCE(account_number, '') !~ '^SIG-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$'
              ORDER BY id ASC
            LOOP
              v_old := COALESCE(rec.account_number, '');
              v_svc := CASE
                WHEN LOWER(COALESCE(rec.product_type, '')) LIKE '%invest%' THEN '0201'
                WHEN LOWER(COALESCE(rec.product_type, '')) LIKE '%loan%' THEN '0203'
                WHEN LOWER(COALESCE(rec.product_type, '')) LIKE '%cycle%' THEN '0204'
                ELSE '0202'
              END;
              v_mid := LPAD((ABS(COALESCE(rec.member_id, rec.id)) % 10000)::text, 4, '0');
              v_seq := GREATEST(1, rec.id::integer);
              LOOP
                v_new := 'SIG-' || v_svc || '-' || v_mid || '-' || LPAD((v_seq % 10000)::text, 4, '0');
                EXIT WHEN NOT EXISTS (SELECT 1 FROM public.accounts WHERE account_number = v_new);
                v_seq := v_seq + 1;
              END LOOP;
              UPDATE public.accounts SET account_number = v_new WHERE id = rec.id;
              IF v_old <> '' THEN
                UPDATE public.account_applications SET generated_account_number = v_new WHERE generated_account_number = v_old;
                UPDATE public.transaction_requests SET account_number = v_new WHERE account_number = v_old;
                UPDATE public.ledger_entries SET account_number = v_new WHERE account_number = v_old;
                UPDATE public.receipts SET account_number = v_new WHERE account_number = v_old;
              END IF;
            END LOOP;
          END $$;
        `);

        // Idempotently replace generic placeholder social links in live Postgres site_settings
        const officialSocials: [string, string, string][] = [
          ['social_facebook', 'https://www.facebook.com/share/r/1CR2Q4xdwC/', 'https://www.facebook.com'],
          ['social_tiktok', 'https://tiktok.com/@shimogygroup.com', 'https://www.tiktok.com'],
          ['social_youtube', 'https://youtube.com/@shimogygroup', 'https://www.youtube.com'],
          ['social_instagram', 'https://www.instagram.com/shimogygroup', 'https://www.instagram.com']
        ];
        for (const [k, nextVal, legacyVal] of officialSocials) {
          await pool.query(
            `INSERT INTO site_settings (key, value) VALUES ($1, $2)
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value
             WHERE site_settings.value = '' OR site_settings.value = $3`,
            [k, nextVal, legacyVal]
          );
        }

        // Migrate legacy folder paths, old logo paths & heavy PNG extension in live PostgreSQL rows
        const pgLegacyDir = ['assets', ['ai', 'studio'].join('')].join('/');
        const pgLegacySlash = `/${pgLegacyDir}/`;
        const pgLegacyBare = `${pgLegacyDir}/`;
        const pgLegacyLike = `%${pgLegacyBare}%`;
        await pool.query("UPDATE site_settings SET value = '/assets/shimogy/shimogy_app_logo.jpg' WHERE key = 'logo_url' AND (value LIKE '%logo2_be71428a%' OR value LIKE '%logobg_263a028d%' OR value LIKE '%logo_0d5f0bde%' OR value LIKE '%logobg_e003f953%' OR value = '')");
        await pool.query('UPDATE site_settings SET value = REPLACE(REPLACE(value, $1, $2), $3, $4) WHERE value LIKE $5', [pgLegacySlash, '/assets/shimogy/', pgLegacyBare, 'assets/shimogy/', pgLegacyLike]);
        await pool.query('UPDATE hero_slides SET image_url = REPLACE(REPLACE(image_url, $1, $2), $3, $4) WHERE image_url LIKE $5', [pgLegacySlash, '/assets/shimogy/', pgLegacyBare, 'assets/shimogy/', pgLegacyLike]);
        await pool.query('UPDATE testimonials SET photo_url = REPLACE(REPLACE(photo_url, $1, $2), $3, $4) WHERE photo_url LIKE $5', [pgLegacySlash, '/assets/shimogy/', pgLegacyBare, 'assets/shimogy/', pgLegacyLike]);
        await pool.query("UPDATE investment_plans SET image_url = REPLACE(REPLACE(REPLACE(image_url, $1, '/assets/shimogy/'), $2, 'assets/shimogy/'), 'grocery_3e5981e4.PNG', 'grocery_3e5981e4.jpg') WHERE image_url LIKE $3 OR image_url LIKE '%grocery_3e5981e4.PNG%'", [pgLegacySlash, pgLegacyBare, pgLegacyLike]);
        await pool.query("UPDATE public_cycles SET image_url = REPLACE(REPLACE(REPLACE(image_url, $1, '/assets/shimogy/'), $2, 'assets/shimogy/'), 'grocery_3e5981e4.PNG', 'grocery_3e5981e4.jpg') WHERE image_url LIKE $3 OR image_url LIKE '%grocery_3e5981e4.PNG%'", [pgLegacySlash, pgLegacyBare, pgLegacyLike]);
        await pool.query('UPDATE updates SET image_url = REPLACE(REPLACE(image_url, $1, $2), $3, $4) WHERE image_url LIKE $5', [pgLegacySlash, '/assets/shimogy/', pgLegacyBare, 'assets/shimogy/', pgLegacyLike]);

        await pool.query(
          "INSERT INTO site_settings (key, value) VALUES ('shimogy_schema_version', '2026_5') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value"
        );
        try {
          await pool.query("NOTIFY pgrst, 'reload schema'");
        } catch (_notifyErr) {}
      }

      this.pgPool = pool;
      this.mode = 'postgres';
      this.rootRunner = new PgRunner(pool, true);
      console.log('Connected to Supabase PostgreSQL database.');
    } catch (err) {
      console.warn('Supabase PostgreSQL connection unavailable; falling back to local SQLite:', err instanceof Error ? err.message : err);
      this.mode = 'sqlite';
      this.rootRunner = new SqliteRunner(this.sqliteDb);
    }
  }

  private async migrateSqliteToPostgres(pool: Pool): Promise<void> {
    const tables: { name: string; cols: string[]; hasId: boolean }[] = [
      { name: 'site_settings', cols: ['key', 'value'], hasId: false },
      { name: 'admin_users', cols: ['id', 'email', 'name', 'password_hash', 'role', 'approval_limit', 'is_active', 'phone', 'staff_code', 'created_at'], hasId: true },
      { name: 'hero_slides', cols: ['id', 'badge_text', 'title', 'subtitle', 'cta_text', 'cta_link', 'image_url', 'image_alt', 'sort_order', 'is_active'], hasId: true },
      { name: 'testimonials', cols: ['id', 'client_name', 'role', 'location', 'quote', 'photo_url', 'photo_alt', 'sort_order', 'is_active'], hasId: true },
      { name: 'investment_plans', cols: ['id', 'name', 'price', 'expected_return', 'duration', 'risk', 'risk_level', 'description', 'image_url', 'image_alt', 'slots_left', 'status', 'badge', 'created_at'], hasId: true },
      { name: 'public_cycles', cols: ['id', 'name', 'contribution', 'payout_duration', 'description', 'image_url', 'image_alt', 'status', 'created_at'], hasId: true },
      { name: 'updates', cols: ['id', 'title', 'category', 'excerpt', 'detail', 'image_url', 'image_alt', 'published_date', 'status'], hasId: true },
      { name: 'services_catalogue', cols: ['code', 'name', 'category', 'description', 'reporting_category', 'changes_balance', 'is_active', 'sort_order'], hasId: false },
      { name: 'transaction_routing_rules', cols: ['transaction_type', 'service_code', 'requires_manager_approval', 'requires_finance_execution', 'allow_teller_intake_ref'], hasId: false },
      { name: 'message_templates', cols: ['id', 'template_code', 'version', 'title', 'category', 'channel', 'body', 'is_active', 'created_at'], hasId: true },
      { name: 'members', cols: ['id', 'name', 'phone', 'email', 'group_name', 'balance', 'total_invested', 'status', 'password_hash', 'pg_pass_hash', 'password_updated_at', 'password_changed_by', 'age_verified', 'guardian_name', 'created_at'], hasId: true },
      { name: 'accounts', cols: ['id', 'account_number', 'member_id', 'member_phone', 'member_name', 'product_type', 'status', 'balance', 'opened_by', 'approved_by', 'activated_at', 'created_at'], hasId: true },
      { name: 'investments', cols: ['id', 'member_id', 'member_phone', 'member_name', 'plan_name', 'amount', 'expected_return', 'duration', 'returns_date', 'status', 'created_at'], hasId: true },
      { name: 'savings', cols: ['id', 'member_id', 'member_phone', 'member_name', 'account_type', 'balance', 'open_date', 'status', 'created_at'], hasId: true },
      { name: 'loans', cols: ['id', 'member_id', 'member_phone', 'member_name', 'amount', 'purpose', 'duration', 'interest_rate', 'status', 'request_date', 'return_date', 'created_at'], hasId: true },
      { name: 'member_cycles', cols: ['id', 'member_id', 'member_phone', 'member_name', 'cycle_name', 'contribution', 'payout_duration', 'number_of_members', 'cycle_number', 'cycle_type', 'join_date', 'status', 'created_at'], hasId: true },
      { name: 'service_requests', cols: ['id', 'request_type', 'applicant_name', 'applicant_phone', 'details_json', 'age_confirmed', 'guardian_name', 'status', 'created_at'], hasId: true },
      { name: 'deletion_requests', cols: ['id', 'full_name', 'phone', 'email', 'reason', 'status', 'requested_at', 'processed_at'], hasId: true },
      { name: 'cycle_exit_requests', cols: ['id', 'member_cycle_id', 'member_id', 'member_phone', 'member_name', 'cycle_name', 'cycle_type', 'action_type', 'reason', 'status', 'created_at', 'processed_at'], hasId: true },
      { name: 'client_notifications', cols: ['id', 'member_id', 'member_phone', 'notif_type', 'cycle_name', 'title', 'message', 'is_read', 'created_at'], hasId: true },
      { name: 'client_password_changes', cols: ['id', 'member_id', 'member_name', 'member_phone', 'member_email', 'changed_by', 'change_source', 'change_note', 'changed_at'], hasId: true },
      { name: 'communications_consent', cols: ['id', 'phone', 'member_id', 'member_name', 'sms_opt_in', 'whatsapp_opt_in', 'promotional_opt_in', 'preferred_channel', 'opted_out', 'updated_at'], hasId: true },
      { name: 'staff_group_messages', cols: ['id', 'message_code', 'channel', 'sender_id', 'sender_name', 'sender_role', 'message', 'reply_to_id', 'reference_code', 'attachment_url', 'client_msg_id', 'is_edited', 'edited_at', 'is_deleted', 'deleted_at', 'deleted_by_name', 'created_at'], hasId: true },
      { name: 'client_support_messages', cols: ['id', 'message_code', 'member_id', 'member_name', 'member_phone', 'sender_type', 'sender_id', 'sender_name', 'message', 'attachment_url', 'is_read_by_admin', 'is_read_by_member', 'client_msg_id', 'is_edited', 'edited_at', 'is_deleted', 'deleted_at', 'deleted_by_name', 'created_at'], hasId: true }
    ];

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const t of tables) {
        const rows = this.sqliteDb.prepare(`SELECT ${t.cols.join(', ')} FROM ${t.name}`).all() as Record<string, unknown>[];
        if (!rows.length) continue;
        const placeholders = t.cols.map((_, idx) => `$${idx + 1}`).join(', ');
        const sql = `INSERT INTO ${t.name} (${t.cols.join(', ')}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`;
        for (const r of rows) {
          await client.query(sql, t.cols.map((c) => r[c] ?? null));
        }
        if (t.hasId) {
          await client.query(`SELECT setval(pg_get_serial_sequence('${t.name}', 'id'), COALESCE((SELECT MAX(id) FROM ${t.name}), 1))`);
        }
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  public all<T = Record<string, any>>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.rootRunner.all<T>(sql, params);
  }

  public get<T = Record<string, any>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return this.rootRunner.get<T>(sql, params);
  }

  public run(sql: string, params: unknown[] = []): Promise<{ lastInsertRowid: number; changes: number }> {
    return this.rootRunner.run(sql, params);
  }

  public async transaction<T>(fn: (runner: DbRunner) => Promise<T>): Promise<T> {
    if (this.mode === 'postgres' && this.pgPool) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const client = await this.pgPool.connect();
        let broken = false;
        try {
          await client.query('BEGIN');
          const result = await fn(new PgRunner(client, false));
          await client.query('COMMIT');
          return result;
        } catch (err) {
          broken = isTransientPgError(err);
          try {
            await client.query('ROLLBACK');
          } catch {
            broken = true;
          }
          if (attempt === 0 && broken) {
            continue;
          }
          throw err;
        } finally {
          client.release(broken);
        }
      }
    }

    // SQLite async wrapper (better-sqlite3 handles synchronous transactions, but for clean async safety use BEGIN/COMMIT)
    this.sqliteDb.exec('BEGIN IMMEDIATE');
    try {
      const result = await fn(new SqliteRunner(this.sqliteDb));
      this.sqliteDb.exec('COMMIT');
      return result;
    } catch (err) {
      try { this.sqliteDb.exec('ROLLBACK'); } catch {}
      throw err;
    }
  }

  public async generateSupabaseExportSql(includeAuthHashes = false, includePrivateData = false): Promise<string> {
    const sqlEsc = (val: unknown): string => {
      if (val === null || val === undefined) return 'NULL';
      if (typeof val === 'number') return Number.isFinite(val) ? String(val) : '0';
      return "'" + String(val).replace(/'/g, "''") + "'";
    };

    const chunks: string[] = [
      '-- ============================================================================',
      '-- SHIMOGY Investment Group Ltd - Managed PostgreSQL Schema & Data Export',
      `-- Generated: ${new Date().toISOString()}`,
      '-- Instructions: Paste and run this file in your PostgreSQL SQL Editor.',
      '-- ============================================================================',
      '',
      'CREATE EXTENSION IF NOT EXISTS pgcrypto;',
      '',
      PG_SCHEMA_SQL.trim(),
      '',
      "ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS service_team TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE members ADD COLUMN IF NOT EXISTS pg_pass_hash TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE members ADD COLUMN IF NOT EXISTS password_updated_at TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE members ADD COLUMN IF NOT EXISTS password_changed_by TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE members ADD COLUMN IF NOT EXISTS national_id TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE members ADD COLUMN IF NOT EXISTS joined_date TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE members ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS service_team TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS service_team TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS review_feedback TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS password_hash TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS pg_pass_hash TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS auth_provider TEXT NOT NULL DEFAULT 'staff';",
      "ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS signup_source TEXT NOT NULL DEFAULT 'staff_desk';",
      "ALTER TABLE transaction_requests ADD COLUMN IF NOT EXISTS service_team TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE transaction_requests ADD COLUMN IF NOT EXISTS routing_tier TEXT NOT NULL DEFAULT 'MANAGER_APPROVAL_REQUIRED';",
      "ALTER TABLE receipts ADD COLUMN IF NOT EXISTS service_code TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE receipts ADD COLUMN IF NOT EXISTS client_national_id TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE receipts ADD COLUMN IF NOT EXISTS balance_after BIGINT NOT NULL DEFAULT 0;",
      "ALTER TABLE receipts ADD COLUMN IF NOT EXISTS approved_by_name TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE receipts ADD COLUMN IF NOT EXISTS provider_tx_id TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE password_reset_tokens ADD COLUMN IF NOT EXISTS reset_token_hash TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE investments ADD COLUMN IF NOT EXISTS returns_date TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE loans ADD COLUMN IF NOT EXISTS return_date TEXT NOT NULL DEFAULT '';",
      'ALTER TABLE member_cycles ADD COLUMN IF NOT EXISTS cycle_number INTEGER NOT NULL DEFAULT 1;',
      "ALTER TABLE member_cycles ADD COLUMN IF NOT EXISTS cycle_type TEXT NOT NULL DEFAULT 'public';",
      'ALTER TABLE staff_group_messages ADD COLUMN IF NOT EXISTS is_edited INTEGER NOT NULL DEFAULT 0;',
      "ALTER TABLE staff_group_messages ADD COLUMN IF NOT EXISTS edited_at TEXT NOT NULL DEFAULT '';",
      'ALTER TABLE staff_group_messages ADD COLUMN IF NOT EXISTS is_deleted INTEGER NOT NULL DEFAULT 0;',
      "ALTER TABLE staff_group_messages ADD COLUMN IF NOT EXISTS deleted_at TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE staff_group_messages ADD COLUMN IF NOT EXISTS deleted_by_name TEXT NOT NULL DEFAULT '';",
      'ALTER TABLE client_support_messages ADD COLUMN IF NOT EXISTS is_edited INTEGER NOT NULL DEFAULT 0;',
      "ALTER TABLE client_support_messages ADD COLUMN IF NOT EXISTS edited_at TEXT NOT NULL DEFAULT '';",
      'ALTER TABLE client_support_messages ADD COLUMN IF NOT EXISTS is_deleted INTEGER NOT NULL DEFAULT 0;',
      "ALTER TABLE client_support_messages ADD COLUMN IF NOT EXISTS deleted_at TEXT NOT NULL DEFAULT '';",
      "ALTER TABLE client_support_messages ADD COLUMN IF NOT EXISTS deleted_by_name TEXT NOT NULL DEFAULT '';",
      '',
      '-- Exported Table Rows',
      ''
    ];

    const exportTables: { name: string; cols: string[]; hasId: boolean; orderBy?: string }[] = [
      { name: 'site_settings', cols: ['key', 'value'], hasId: false, orderBy: 'key ASC' },
      ...(includeAuthHashes && includePrivateData
        ? [{ name: 'admin_users', cols: ['id', 'email', 'name', 'password_hash', 'role', 'approval_limit', 'is_active', 'phone', 'staff_code', 'service_team', 'created_at'], hasId: true }]
        : []),
      { name: 'hero_slides', cols: ['id', 'badge_text', 'title', 'subtitle', 'cta_text', 'cta_link', 'image_url', 'image_alt', 'sort_order', 'is_active'], hasId: true },
      { name: 'testimonials', cols: ['id', 'client_name', 'role', 'location', 'quote', 'photo_url', 'photo_alt', 'sort_order', 'is_active'], hasId: true },
      { name: 'investment_plans', cols: ['id', 'name', 'price', 'expected_return', 'duration', 'risk', 'risk_level', 'description', 'image_url', 'image_alt', 'slots_left', 'status', 'badge', 'created_at'], hasId: true },
      { name: 'public_cycles', cols: ['id', 'name', 'contribution', 'payout_duration', 'description', 'image_url', 'image_alt', 'status', 'created_at'], hasId: true },
      { name: 'updates', cols: ['id', 'title', 'category', 'excerpt', 'detail', 'image_url', 'image_alt', 'published_date', 'status'], hasId: true },
      { name: 'services_catalogue', cols: ['code', 'name', 'category', 'description', 'reporting_category', 'changes_balance', 'is_active', 'sort_order'], hasId: false, orderBy: 'sort_order ASC' },
      { name: 'transaction_routing_rules', cols: ['transaction_type', 'service_code', 'requires_manager_approval', 'requires_finance_execution', 'allow_teller_intake_ref'], hasId: false, orderBy: 'transaction_type ASC' },
      ...(includePrivateData
        ? [
            {
              name: 'members',
              cols: includeAuthHashes
                ? ['id', 'name', 'phone', 'email', 'national_id', 'group_name', 'balance', 'total_invested', 'status', 'password_hash', 'pg_pass_hash', 'password_updated_at', 'password_changed_by', 'age_verified', 'guardian_name', 'joined_date', 'notes', 'created_at']
                : ['id', 'name', 'phone', 'email', 'national_id', 'group_name', 'balance', 'total_invested', 'status', 'password_updated_at', 'password_changed_by', 'age_verified', 'guardian_name', 'joined_date', 'notes', 'created_at'],
              hasId: true
            },
            { name: 'accounts', cols: ['id', 'account_number', 'member_id', 'member_phone', 'member_name', 'product_type', 'status', 'balance', 'opened_by', 'approved_by', 'activated_at', 'created_at'], hasId: true },
            { name: 'account_applications', cols: ['id', 'application_code', 'member_id', 'duplicate_match_id', 'full_legal_name', 'primary_phone', 'alternative_contact', 'address_location', 'national_id', 'occupation', 'product_type', 'service_team', 'kyc_id_captured', 'kyc_details_checked', 'kyc_doc_url', 'kyc_verified_by', 'kyc_verified_at', 'terms_accepted', 'comm_pref_recorded', 'sms_opt_in', 'whatsapp_opt_in', 'preferred_channel', 'status', 'created_by_id', 'created_by_name', 'reviewed_by_id', 'reviewed_by_name', 'review_reason', 'generated_account_number', 'opening_balance', 'created_at', 'updated_at'], hasId: true },
            { name: 'transaction_requests', cols: ['id', 'request_code', 'member_id', 'member_name', 'member_phone', 'account_id', 'account_number', 'service_code', 'service_team', 'routing_tier', 'transaction_type', 'amount', 'purpose', 'proposed_beneficiary', 'proposed_channel', 'intake_reference', 'supporting_docs_json', 'status', 'created_by_id', 'created_by_name', 'created_by_role', 'manager_id', 'manager_name', 'manager_decision_at', 'decision_reason', 'requires_reapproval', 'created_at', 'updated_at'], hasId: true },
            { name: 'finance_executions', cols: ['id', 'request_id', 'request_code', 'finance_user_id', 'finance_user_name', 'actual_channel', 'provider', 'provider_tx_id', 'actual_amount', 'actual_beneficiary', 'execution_timestamp', 'evidence_key', 'evidence_url', 'notes', 'idempotency_key', 'status', 'failure_reason', 'created_at', 'updated_at'], hasId: true },
            { name: 'ledger_entries', cols: ['id', 'entry_code', 'request_id', 'execution_id', 'member_id', 'account_id', 'account_number', 'ledger_bucket', 'transaction_type', 'direction', 'amount', 'principal_part', 'interest_part', 'fee_part', 'penalty_part', 'balance_before', 'balance_after', 'is_reversal', 'reversed_entry_id', 'posted_by_id', 'posted_by_name', 'posted_at'], hasId: true },
            { name: 'receipts', cols: ['id', 'receipt_number', 'service_code', 'request_id', 'execution_id', 'ledger_entry_id', 'member_id', 'member_name', 'member_phone', 'client_national_id', 'account_number', 'service_name', 'transaction_type', 'amount', 'balance_after', 'payment_reference', 'provider_tx_id', 'channel', 'provider', 'issued_at', 'issued_by_name', 'approved_by_name', 'status'], hasId: true },
            { name: 'reversals', cols: ['id', 'reversal_code', 'original_request_id', 'original_receipt_number', 'original_ledger_entry_id', 'counter_ledger_entry_id', 'amount', 'reason', 'requested_by_id', 'requested_by_name', 'approved_by_id', 'approved_by_name', 'status', 'created_at'], hasId: true },
            { name: 'advisory_enquiries', cols: ['id', 'enquiry_code', 'service_type', 'reporting_category', 'applicant_name', 'applicant_phone', 'applicant_email', 'organization_name', 'summary', 'details_json', 'assigned_staff_id', 'assigned_staff_name', 'status', 'fee_request_id', 'notes', 'created_at', 'updated_at'], hasId: true },
            { name: 'scheduled_appointments', cols: ['id', 'appointment_code', 'enquiry_id', 'member_id', 'client_name', 'client_phone', 'service_team', 'topic', 'scheduled_for', 'status', 'ops_notes', 'manager_notes', 'created_by_id', 'created_by_name', 'confirmed_by_id', 'confirmed_by_name', 'created_at', 'updated_at'], hasId: true },
            { name: 'internal_expenses', cols: ['id', 'expense_code', 'category', 'department', 'staff_id', 'staff_code', 'staff_name', 'amount', 'currency', 'expense_date', 'reason', 'status', 'created_by_id', 'created_by_name', 'manager_approver_id', 'manager_approver_name', 'md_approver_id', 'md_approver_name', 'approval_notes', 'created_at', 'updated_at'], hasId: true },
            { name: 'staff_tasks', cols: ['id', 'task_code', 'title', 'description', 'department', 'service_team', 'assigned_staff_id', 'assigned_staff_name', 'assigned_by_id', 'assigned_by_name', 'due_date', 'priority', 'status', 'follow_up_notes', 'created_at', 'updated_at'], hasId: true },
            { name: 'communications_consent', cols: ['id', 'phone', 'member_id', 'member_name', 'sms_opt_in', 'whatsapp_opt_in', 'promotional_opt_in', 'preferred_channel', 'opted_out', 'updated_at'], hasId: true },
            { name: 'message_templates', cols: ['id', 'template_code', 'version', 'title', 'category', 'channel', 'body', 'is_active', 'created_at'], hasId: true },
            { name: 'message_campaigns', cols: ['id', 'campaign_code', 'title', 'category', 'channel', 'template_id', 'body', 'segment_filter_json', 'recipient_count', 'status', 'created_by_id', 'created_by_name', 'approved_by_id', 'approved_by_name', 'scheduled_at', 'executed_at', 'rate_limit_per_min', 'test_sent_at', 'created_at'], hasId: true },
            { name: 'message_deliveries', cols: ['id', 'campaign_id', 'category', 'channel', 'recipient_phone', 'recipient_name', 'template_version', 'message_body', 'sender_name', 'approver_name', 'provider_message_id', 'delivery_status', 'failure_reason', 'related_receipt_number', 'sent_at', 'delivered_at', 'created_at'], hasId: true },
            { name: 'audit_events', cols: ['id', 'event_code', 'actor_id', 'actor_name', 'actor_role', 'action', 'entity_type', 'entity_id', 'reason', 'metadata_json', 'created_at'], hasId: true },
            { name: 'board_room_messages', cols: ['id', 'thread_code', 'parent_id', 'sender_id', 'sender_name', 'sender_role', 'target_department', 'priority', 'subject', 'message', 'reference_code', 'status', 'resolved_by_name', 'resolved_at', 'created_at', 'updated_at'], hasId: true },
            { name: 'investments', cols: ['id', 'member_id', 'member_phone', 'member_name', 'plan_name', 'amount', 'expected_return', 'duration', 'returns_date', 'status', 'created_at'], hasId: true },
            { name: 'savings', cols: ['id', 'member_id', 'member_phone', 'member_name', 'account_type', 'balance', 'open_date', 'status', 'created_at'], hasId: true },
            { name: 'loans', cols: ['id', 'member_id', 'member_phone', 'member_name', 'amount', 'purpose', 'duration', 'interest_rate', 'status', 'request_date', 'return_date', 'created_at'], hasId: true },
            { name: 'member_cycles', cols: ['id', 'member_id', 'member_phone', 'member_name', 'cycle_name', 'contribution', 'payout_duration', 'number_of_members', 'cycle_number', 'cycle_type', 'join_date', 'status', 'created_at'], hasId: true },
            { name: 'service_requests', cols: ['id', 'request_type', 'service_team', 'applicant_name', 'applicant_phone', 'details_json', 'age_confirmed', 'guardian_name', 'status', 'created_at'], hasId: true },
            { name: 'deletion_requests', cols: ['id', 'full_name', 'phone', 'email', 'reason', 'status', 'requested_at', 'processed_at'], hasId: true },
            { name: 'cycle_exit_requests', cols: ['id', 'member_cycle_id', 'member_id', 'member_phone', 'member_name', 'cycle_name', 'cycle_type', 'action_type', 'reason', 'status', 'created_at', 'processed_at'], hasId: true },
            { name: 'client_notifications', cols: ['id', 'member_id', 'member_phone', 'notif_type', 'cycle_name', 'title', 'message', 'is_read', 'created_at'], hasId: true },
            { name: 'client_password_changes', cols: ['id', 'member_id', 'member_name', 'member_phone', 'member_email', 'changed_by', 'change_source', 'change_note', 'changed_at'], hasId: true },
            { name: 'staff_group_messages', cols: ['id', 'message_code', 'channel', 'sender_id', 'sender_name', 'sender_role', 'message', 'reply_to_id', 'reference_code', 'attachment_url', 'client_msg_id', 'is_edited', 'edited_at', 'is_deleted', 'deleted_at', 'deleted_by_name', 'created_at'], hasId: true },
            { name: 'client_support_messages', cols: ['id', 'message_code', 'member_id', 'member_name', 'member_phone', 'sender_type', 'sender_id', 'sender_name', 'message', 'attachment_url', 'is_read_by_admin', 'is_read_by_member', 'client_msg_id', 'is_edited', 'edited_at', 'is_deleted', 'deleted_at', 'deleted_by_name', 'created_at'], hasId: true }
          ]
        : [])
    ];

    for (const t of exportTables) {
      const orderCol = t.orderBy || (t.hasId ? 'id ASC' : 'key ASC');
      const rows = await this.all<Record<string, unknown>>(`SELECT ${t.cols.join(', ')} FROM ${t.name} ORDER BY ${orderCol}`);
      if (!rows.length) continue;
      chunks.push(`-- ${t.name} (${rows.length} rows)`);
      for (const row of rows) {
        const vals = t.cols.map((c) => sqlEsc(row[c])).join(', ');
        chunks.push(`INSERT INTO ${t.name} (${t.cols.join(', ')}) VALUES (${vals}) ON CONFLICT DO NOTHING;`);
      }
      if (t.hasId) {
        chunks.push(`SELECT setval(pg_get_serial_sequence('${t.name}', 'id'), COALESCE((SELECT MAX(id) FROM ${t.name}), 1));`);
      }
      chunks.push('');
    }

    chunks.push(PG_RLS_SQL.trim());
    chunks.push('');
    return chunks.join('\n');
  }
}

export async function writeStaticSupabaseSchemaFile(db: DatabaseManager) {
  const outDir = path.resolve(ROOT_DIR, 'supabase');
  fs.mkdirSync(outDir, { recursive: true });
  const sqlContent = await db.generateSupabaseExportSql(false, false);
  fs.writeFileSync(path.resolve(outDir, 'schema_and_export.sql'), sqlContent, 'utf8');
}
