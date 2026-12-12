-- ============================================================================
-- SHIMOGY Investment Group Ltd - Managed PostgreSQL Schema & Data Export
-- Generated: 2026-12-10T17:01:44.400Z
-- Instructions: Paste and run this file in your PostgreSQL SQL Editor.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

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

ALTER TABLE admin_users ADD COLUMN IF NOT EXISTS service_team TEXT NOT NULL DEFAULT '';
ALTER TABLE members ADD COLUMN IF NOT EXISTS pg_pass_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE members ADD COLUMN IF NOT EXISTS password_updated_at TEXT NOT NULL DEFAULT '';
ALTER TABLE members ADD COLUMN IF NOT EXISTS password_changed_by TEXT NOT NULL DEFAULT '';
ALTER TABLE members ADD COLUMN IF NOT EXISTS national_id TEXT NOT NULL DEFAULT '';
ALTER TABLE members ADD COLUMN IF NOT EXISTS joined_date TEXT NOT NULL DEFAULT '';
ALTER TABLE members ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';
ALTER TABLE service_requests ADD COLUMN IF NOT EXISTS service_team TEXT NOT NULL DEFAULT '';
ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS service_team TEXT NOT NULL DEFAULT '';
ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS review_feedback TEXT NOT NULL DEFAULT '';
ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '';
ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS password_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS pg_pass_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS auth_provider TEXT NOT NULL DEFAULT 'staff';
ALTER TABLE account_applications ADD COLUMN IF NOT EXISTS signup_source TEXT NOT NULL DEFAULT 'staff_desk';
ALTER TABLE transaction_requests ADD COLUMN IF NOT EXISTS service_team TEXT NOT NULL DEFAULT '';
ALTER TABLE transaction_requests ADD COLUMN IF NOT EXISTS routing_tier TEXT NOT NULL DEFAULT 'MANAGER_APPROVAL_REQUIRED';
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS service_code TEXT NOT NULL DEFAULT '';
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS client_national_id TEXT NOT NULL DEFAULT '';
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS balance_after BIGINT NOT NULL DEFAULT 0;
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS approved_by_name TEXT NOT NULL DEFAULT '';
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS provider_tx_id TEXT NOT NULL DEFAULT '';
ALTER TABLE password_reset_tokens ADD COLUMN IF NOT EXISTS reset_token_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE investments ADD COLUMN IF NOT EXISTS returns_date TEXT NOT NULL DEFAULT '';
ALTER TABLE loans ADD COLUMN IF NOT EXISTS return_date TEXT NOT NULL DEFAULT '';
ALTER TABLE member_cycles ADD COLUMN IF NOT EXISTS cycle_number INTEGER NOT NULL DEFAULT 1;
ALTER TABLE member_cycles ADD COLUMN IF NOT EXISTS cycle_type TEXT NOT NULL DEFAULT 'public';
ALTER TABLE staff_group_messages ADD COLUMN IF NOT EXISTS is_edited INTEGER NOT NULL DEFAULT 0;
ALTER TABLE staff_group_messages ADD COLUMN IF NOT EXISTS edited_at TEXT NOT NULL DEFAULT '';
ALTER TABLE staff_group_messages ADD COLUMN IF NOT EXISTS is_deleted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE staff_group_messages ADD COLUMN IF NOT EXISTS deleted_at TEXT NOT NULL DEFAULT '';
ALTER TABLE staff_group_messages ADD COLUMN IF NOT EXISTS deleted_by_name TEXT NOT NULL DEFAULT '';
ALTER TABLE client_support_messages ADD COLUMN IF NOT EXISTS is_edited INTEGER NOT NULL DEFAULT 0;
ALTER TABLE client_support_messages ADD COLUMN IF NOT EXISTS edited_at TEXT NOT NULL DEFAULT '';
ALTER TABLE client_support_messages ADD COLUMN IF NOT EXISTS is_deleted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE client_support_messages ADD COLUMN IF NOT EXISTS deleted_at TEXT NOT NULL DEFAULT '';
ALTER TABLE client_support_messages ADD COLUMN IF NOT EXISTS deleted_by_name TEXT NOT NULL DEFAULT '';

-- Exported Table Rows

-- site_settings (27 rows)
INSERT INTO site_settings (key, value) VALUES ('about_mission', 'To offer smart and profitable investment opportunities with simplified financial solutions to all our local and international clients.') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('about_story', 'SHIMOGY Investment Group Ltd is a Kampala-based investment and community savings organization operating from Kawempe Tula. Founded in 2023, we structure local business ventures, savings accounts, rotating community cycles, and client financing with transparent reporting.') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('about_vision', 'To lead a positive financial transformation through smart investments and simplified financial solutions across the globe.') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('address', 'Kawempe Tula, Kampala, Uganda') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('age_consent_policy', 'Account holders must be at least 18 years old. Savings accounts for minors under 18 require verified parent or legal guardian consent and supervision.') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('company_name', 'SHIMOGY Investment Group Ltd') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('email', 'shimogygroup@gmail.com') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('finance_simple_tx_limit', '1000000') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('logo_url', '/assets/shimogy/shimogy_app_logo.jpg') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('manager_expense_limit', '1000000') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('phone_primary', '+256 752 259 416') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('phone_secondary', '+256 746 788 042') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('quick_updates_ticker', 'Welcome to SHIMOGY Investment Group Ltd — Explore active community savings cycles, structured investment plans, and client accounts in Kawempe Tula, Kampala. Contact Operations via WhatsApp for daily guidance.') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('registration_info', 'Registered Investment & Community Savings Group | Kawempe Tula, Kampala, Uganda') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('risk_disclosure', 'All investments carry operational and market risk. Projected returns are estimates based on business cycle performance and are not unconditionally guaranteed.') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('short_name', 'SHIMOGY') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('slogan', 'Partners for Life') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('social_facebook', 'https://www.facebook.com/share/r/1CR2Q4xdwC/') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('social_instagram', 'https://www.instagram.com/shimogygroup') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('social_tiktok', 'https://tiktok.com/@shimogygroup.com') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('social_youtube', 'https://youtube.com/@shimogygroup') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('stats_capital', 'UGX 50M+') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('stats_hours', 'Mon - Sat, 8AM - 6PM') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('stats_members', '200+') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('stats_years', 'Since 2023') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('whatsapp_number', '256752259416') ON CONFLICT DO NOTHING;
INSERT INTO site_settings (key, value) VALUES ('working_hours', 'Monday - Saturday: 8:00 AM - 6:00 PM EAT (Sunday: Closed)') ON CONFLICT DO NOTHING;

-- hero_slides (3 rows)
INSERT INTO hero_slides (id, badge_text, title, subtitle, cta_text, cta_link, image_url, image_alt, sort_order, is_active) VALUES (1, 'Kawempe Tula, Kampala · Established 2023', 'Structured Investments for Steady Financial Growth', 'Participate in vetted local business ventures, transparent savings accounts, and community saving cycles managed by our Kampala operations team.', 'Explore Investment Plans', 'investments.html', '/assets/shimogy/partnership_65dac3a6.jpg', 'Business partners shaking hands over a structured investment partnership agreement', 1, 1) ON CONFLICT DO NOTHING;
INSERT INTO hero_slides (id, badge_text, title, subtitle, cta_text, cta_link, image_url, image_alt, sort_order, is_active) VALUES (2, 'Transparent Portfolio Tracking', 'Real-Time Visibility Into Every Shilling You Invest', 'Monitor your active plans, fixed savings accounts, cycle schedules, and loan balances from your secure client portal at any time.', 'Open Client Portal', 'dashboard.html', '/assets/shimogy/graph_ddbd7244.jpg', 'Financial growth chart and portfolio analytics presentation', 2, 1) ON CONFLICT DO NOTHING;
INSERT INTO hero_slides (id, badge_text, title, subtitle, cta_text, cta_link, image_url, image_alt, sort_order, is_active) VALUES (3, 'Community & Enterprise Financing', 'Savings Accounts and Rotating Cycles Built on Trust', 'Choose a flexible Current Account, earn 7% annual interest on a Fixed Account, or join a structured community savings cycle.', 'View Savings Options', 'savings.html', '/assets/shimogy/restaurant_ad866c9e.jpg', 'Active Ugandan hospitality venture supported by SHIMOGY Investment Group', 3, 1) ON CONFLICT DO NOTHING;
SELECT setval(pg_get_serial_sequence('hero_slides', 'id'), COALESCE((SELECT MAX(id) FROM hero_slides), 1));

-- testimonials (3 rows)
INSERT INTO testimonials (id, client_name, role, location, quote, photo_url, photo_alt, sort_order, is_active) VALUES (1, 'Nansikombi Josephine', 'Verified Client', 'Kampala, Uganda', 'Shimogy Investment Group has helped me work toward my financial goals through structured investment opportunities and fair lending terms.', '/assets/shimogy/josephine_a1a0850e.jpg', 'Portrait of SHIMOGY client Nansikombi Josephine outdoors in Kampala', 1, 1) ON CONFLICT DO NOTHING;
INSERT INTO testimonials (id, client_name, role, location, quote, photo_url, photo_alt, sort_order, is_active) VALUES (2, 'Namala Florence', 'Verified Client', 'Mbarara, Uganda', 'I save with Shimogy Investment Group from Mbarara. The structured savings cycles helped me build consistent saving habits.', '/assets/shimogy/Namala_406c7774.jpg', 'Portrait of SHIMOGY client Namala Florence at a local retail outlet', 2, 1) ON CONFLICT DO NOTHING;
INSERT INTO testimonials (id, client_name, role, location, quote, photo_url, photo_alt, sort_order, is_active) VALUES (3, 'Mbabali Patrick', 'Verified Investor', 'Kawempe, Kampala', 'Transparency is what sets SHIMOGY apart. My client dashboard reflects every contribution clearly, and I have reinvested across multiple cycles.', '/assets/shimogy/patrick_ebf0c1be.jpg', 'Portrait of SHIMOGY investor Mbabali Patrick', 3, 1) ON CONFLICT DO NOTHING;
SELECT setval(pg_get_serial_sequence('testimonials', 'id'), COALESCE((SELECT MAX(id) FROM testimonials), 1));

-- investment_plans (6 rows)
INSERT INTO investment_plans (id, name, price, expected_return, duration, risk, risk_level, description, image_url, image_alt, slots_left, status, badge, created_at) VALUES (1, 'Men''s Hair Salon', 200000, 250000, '30 Days', 'Low', 1, 'Participate in an active Kampala grooming and barbershop enterprise with consistent daily customer flow.', '/assets/shimogy/saloon_90076cb0.jpg', 'Modern men''s hair salon interior with barber stations and mirrors', 5, 'available', 'New', '2026-12-10 15:37:37') ON CONFLICT DO NOTHING;
INSERT INTO investment_plans (id, name, price, expected_return, duration, risk, risk_level, description, image_url, image_alt, slots_left, status, badge, created_at) VALUES (2, 'Poultry Farm', 500000, 700000, '60 Days', 'Low', 1, 'Structured agricultural cycle supporting managed poultry production and regional supply.', '/assets/shimogy/poultry_4e5861c3.jpg', 'Managed poultry farm housing healthy laying hens in Uganda', 3, 'available', 'Popular', '2026-12-10 15:37:37') ON CONFLICT DO NOTHING;
INSERT INTO investment_plans (id, name, price, expected_return, duration, risk, risk_level, description, image_url, image_alt, slots_left, status, badge, created_at) VALUES (3, 'Restaurant Enterprise', 500000, 700000, '45 Days', 'Medium', 2, 'Working capital allocation for established catering and dining operations in Kampala.', '/assets/shimogy/restaurant_ad866c9e.jpg', 'Prepared dining tables at an outdoor restaurant venue', 4, 'available', 'Trending', '2026-12-10 15:37:37') ON CONFLICT DO NOTHING;
INSERT INTO investment_plans (id, name, price, expected_return, duration, risk, risk_level, description, image_url, image_alt, slots_left, status, badge, created_at) VALUES (4, 'Grocery Store', 800000, 1200000, '60 Days', 'Medium', 2, 'Inventory expansion for high-turnover fresh produce and household grocery retail.', '/assets/shimogy/grocery_3e5981e4.jpg', 'Fresh produce and grocery retail store display shelves', 2, 'available', 'Featured', '2026-12-10 15:37:37') ON CONFLICT DO NOTHING;
INSERT INTO investment_plans (id, name, price, expected_return, duration, risk, risk_level, description, image_url, image_alt, slots_left, status, badge, created_at) VALUES (5, 'Transport Business', 1000000, 1500000, '90 Days', 'High', 3, 'Commercial passenger and logistics vehicle operations along high-demand Kampala corridors.', '/assets/shimogy/transport_459a1a5e.jpg', 'Commercial passenger transport vehicles operating in Kampala', 1, 'available', 'Trending', '2026-12-10 15:37:37') ON CONFLICT DO NOTHING;
INSERT INTO investment_plans (id, name, price, expected_return, duration, risk, risk_level, description, image_url, image_alt, slots_left, status, badge, created_at) VALUES (6, 'Modern Construction', 2500000, 3500000, '120 Days', 'Low', 1, 'Materials supply and project financing for vetted residential and commercial construction contracts.', '/assets/shimogy/partnership_65dac3a6.jpg', 'Project partnership agreement for commercial development', 2, 'available', '', '2026-12-10 15:37:37') ON CONFLICT DO NOTHING;
SELECT setval(pg_get_serial_sequence('investment_plans', 'id'), COALESCE((SELECT MAX(id) FROM investment_plans), 1));

-- public_cycles (4 rows)
INSERT INTO public_cycles (id, name, contribution, payout_duration, description, image_url, image_alt, status, created_at) VALUES (1, 'Group 1 - Kawempe Savers', 3000, 'Weekly', 'Accessible entry-level weekly contribution cycle designed for steady community saving.', '/assets/shimogy/partnership_65dac3a6.jpg', 'Kawempe Savers community savings cycle partnership', 'Active', '2026-12-10 15:37:37') ON CONFLICT DO NOTHING;
INSERT INTO public_cycles (id, name, contribution, payout_duration, description, image_url, image_alt, status, created_at) VALUES (2, 'Group 2 - Weekly Builders', 5000, 'Weekly', 'Weekly group savings cycle helping clients accumulate capital for personal projects.', '/assets/shimogy/graph_ddbd7244.jpg', 'Weekly Builders financial planning and savings progress chart', 'Active', '2026-12-10 15:37:37') ON CONFLICT DO NOTHING;
INSERT INTO public_cycles (id, name, contribution, payout_duration, description, image_url, image_alt, status, created_at) VALUES (3, 'Group 3 - Bwaise United', 10000, 'Weekly', 'Mid-tier rotational savings circle tailored for small business owners and traders.', '/assets/shimogy/grocery_3e5981e4.jpg', 'Bwaise United small business traders savings group', 'Active', '2026-12-10 15:37:37') ON CONFLICT DO NOTHING;
INSERT INTO public_cycles (id, name, contribution, payout_duration, description, image_url, image_alt, status, created_at) VALUES (4, 'Group 4 - Kampala Trust', 50000, 'Monthly', 'Monthly structured contribution cycle for larger target payouts and business expansion.', '/assets/shimogy/restaurant_ad866c9e.jpg', 'Kampala Trust monthly savings circle', 'Active', '2026-12-10 15:37:37') ON CONFLICT DO NOTHING;
SELECT setval(pg_get_serial_sequence('public_cycles', 'id'), COALESCE((SELECT MAX(id) FROM public_cycles), 1));

-- updates (4 rows)
INSERT INTO updates (id, title, category, excerpt, detail, image_url, image_alt, published_date, status) VALUES (1, 'New Client Portal & Transparent Portfolio Tracking', 'news', 'Clients can now view active investments, fixed accounts, loans, and cycle schedules in real time.', 'Our upgraded portal connects directly to our central operations database, ensuring every newly recorded investment plan, Fixed Account deposit, loan approval, and cycle payout schedule appears promptly in your client dashboard.', '/assets/shimogy/graph_ddbd7244.jpg', 'Portfolio growth and digital client tracking dashboard overview', '2026-11-10', 'published') ON CONFLICT DO NOTHING;
INSERT INTO updates (id, title, category, excerpt, detail, image_url, image_alt, published_date, status) VALUES (2, 'Fixed Account Annual Interest & Loan Equivalency', 'tip', 'Earn 7% annual interest on Fixed Accounts and qualify for up to 85% fixed equivalency loans.', 'Clients holding an active Fixed Account benefit from 7% annual interest paid at the end of the fixed duration with zero monthly fees, plus eligibility for a client loan up to 85% of their fixed deposit balance.', '/assets/shimogy/partnership_65dac3a6.jpg', 'Fixed account savings and client financing partnership', '2026-11-02', 'published') ON CONFLICT DO NOTHING;
INSERT INTO updates (id, title, category, excerpt, detail, image_url, image_alt, published_date, status) VALUES (3, 'Poultry & Hospitality Cycles Open for Q4', 'event', 'Operations Team has verified new slots across Poultry Farm and Restaurant Enterprise cycles.', 'Our Kawempe operations team conducts physical site checks before opening new investment slots. Interested clients can submit a slot request online and finalize verification directly with our office.', '/assets/shimogy/poultry_4e5861c3.jpg', 'Poultry farm operation monitored by SHIMOGY operations team', '2026-10-24', 'published') ON CONFLICT DO NOTHING;
INSERT INTO updates (id, title, category, excerpt, detail, image_url, image_alt, published_date, status) VALUES (4, 'Youth & Guardian-Supervised Savings Guidance', 'story', 'How families in Kampala are using structured savings to prepare for school fees and household goals.', 'With verified parent or legal guardian consent, families can build disciplined savings habits for education and long-term milestones while maintaining full transparency through our Kawempe office.', '/assets/shimogy/Namala_406c7774.jpg', 'SHIMOGY client Namala Florence sharing her savings journey', '2026-10-12', 'published') ON CONFLICT DO NOTHING;
SELECT setval(pg_get_serial_sequence('updates', 'id'), COALESCE((SELECT MAX(id) FROM updates), 1));

-- services_catalogue (6 rows)
INSERT INTO services_catalogue (code, name, category, description, reporting_category, changes_balance, is_active, sort_order) VALUES ('secure_savings', 'Secure Savings', 'financial', 'Flexible Current Accounts and 7% annual-return Fixed Deposit Accounts in UGX.', 'Savings Ledger', 1, 1, 1) ON CONFLICT DO NOTHING;
INSERT INTO services_catalogue (code, name, category, description, reporting_category, changes_balance, is_active, sort_order) VALUES ('smart_loans', 'Smart Loans', 'financial', 'Collateral and equivalency-backed client loans from UGX 50,000 to UGX 2,000,000.', 'Loan Portfolio', 1, 1, 2) ON CONFLICT DO NOTHING;
INSERT INTO services_catalogue (code, name, category, description, reporting_category, changes_balance, is_active, sort_order) VALUES ('smart_investments', 'Smart Investment Opportunities', 'financial', 'Vetted local business ventures in agriculture, retail, hospitality, transport, and construction.', 'Investment Ledger', 1, 1, 3) ON CONFLICT DO NOTHING;
INSERT INTO services_catalogue (code, name, category, description, reporting_category, changes_balance, is_active, sort_order) VALUES ('saving_cycles', 'Saving Cycles', 'financial', 'Structured rotating community and private savings circles with verified turn schedules.', 'Saving Cycles', 1, 1, 4) ON CONFLICT DO NOTHING;
INSERT INTO services_catalogue (code, name, category, description, reporting_category, changes_balance, is_active, sort_order) VALUES ('business_consultation', 'Business Consultation', 'advisory', 'One-on-one enterprise structuring, financial diagnostic, bookkeeping readiness, and SME growth advisory.', 'Business Consultation', 0, 1, 5) ON CONFLICT DO NOTHING;
INSERT INTO services_catalogue (code, name, category, description, reporting_category, changes_balance, is_active, sort_order) VALUES ('business_partnership', 'Business Partnership', 'advisory', 'Joint-venture structuring, capital co-investment evaluations, supplier alliances, and strategic expansion partnerships.', 'Business Partnership', 0, 1, 6) ON CONFLICT DO NOTHING;

-- transaction_routing_rules (12 rows)
INSERT INTO transaction_routing_rules (transaction_type, service_code, requires_manager_approval, requires_finance_execution, allow_teller_intake_ref) VALUES ('adjustment', 'secure_savings', 1, 1, 0) ON CONFLICT DO NOTHING;
INSERT INTO transaction_routing_rules (transaction_type, service_code, requires_manager_approval, requires_finance_execution, allow_teller_intake_ref) VALUES ('cycle_contribution', 'saving_cycles', 1, 1, 1) ON CONFLICT DO NOTHING;
INSERT INTO transaction_routing_rules (transaction_type, service_code, requires_manager_approval, requires_finance_execution, allow_teller_intake_ref) VALUES ('cycle_payout', 'saving_cycles', 1, 1, 0) ON CONFLICT DO NOTHING;
INSERT INTO transaction_routing_rules (transaction_type, service_code, requires_manager_approval, requires_finance_execution, allow_teller_intake_ref) VALUES ('deposit', 'secure_savings', 1, 1, 1) ON CONFLICT DO NOTHING;
INSERT INTO transaction_routing_rules (transaction_type, service_code, requires_manager_approval, requires_finance_execution, allow_teller_intake_ref) VALUES ('fee', 'business_consultation', 1, 1, 1) ON CONFLICT DO NOTHING;
INSERT INTO transaction_routing_rules (transaction_type, service_code, requires_manager_approval, requires_finance_execution, allow_teller_intake_ref) VALUES ('investment_contribution', 'smart_investments', 1, 1, 1) ON CONFLICT DO NOTHING;
INSERT INTO transaction_routing_rules (transaction_type, service_code, requires_manager_approval, requires_finance_execution, allow_teller_intake_ref) VALUES ('investment_return', 'smart_investments', 1, 1, 0) ON CONFLICT DO NOTHING;
INSERT INTO transaction_routing_rules (transaction_type, service_code, requires_manager_approval, requires_finance_execution, allow_teller_intake_ref) VALUES ('loan_disbursement', 'smart_loans', 1, 1, 0) ON CONFLICT DO NOTHING;
INSERT INTO transaction_routing_rules (transaction_type, service_code, requires_manager_approval, requires_finance_execution, allow_teller_intake_ref) VALUES ('loan_repayment', 'smart_loans', 1, 1, 1) ON CONFLICT DO NOTHING;
INSERT INTO transaction_routing_rules (transaction_type, service_code, requires_manager_approval, requires_finance_execution, allow_teller_intake_ref) VALUES ('refund', 'secure_savings', 1, 1, 0) ON CONFLICT DO NOTHING;
INSERT INTO transaction_routing_rules (transaction_type, service_code, requires_manager_approval, requires_finance_execution, allow_teller_intake_ref) VALUES ('transfer', 'secure_savings', 1, 1, 0) ON CONFLICT DO NOTHING;
INSERT INTO transaction_routing_rules (transaction_type, service_code, requires_manager_approval, requires_finance_execution, allow_teller_intake_ref) VALUES ('withdrawal', 'secure_savings', 1, 1, 0) ON CONFLICT DO NOTHING;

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
  staff_group_messages, client_support_messages, password_reset_tokens, scheduled_appointments, internal_expenses, staff_tasks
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
        'notifications', v_notifs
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
  v_hash text := '';
  v_code text;
  v_now text := to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD HH24:MI:SS');
  v_existing_id bigint;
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
  IF v_prov = 'password' AND length(COALESCE(p_password, '')) < 6 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Password must be at least 6 characters.');
  END IF;
  IF COALESCE(p_password, '') <> '' THEN
    v_hash := crypt(p_password, gen_salt('bf', 10));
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

  v_code := 'APP-' || UPPER(encode(gen_random_bytes(4), 'hex'));
  INSERT INTO public.account_applications (
    application_code, full_legal_name, primary_phone, email, address_location,
    national_id, occupation, product_type, kyc_details_checked, terms_accepted,
    status, created_by_id, created_by_name, password_hash, pg_pass_hash,
    auth_provider, signup_source, created_at, updated_at
  ) VALUES (
    v_code, v_name, v_phone, v_email, v_loc,
    LEFT(TRIM(COALESCE(p_national_id, '')), 60), LEFT(TRIM(COALESCE(p_occupation, '')), 80), v_prod,
    1, 1, 'PENDING_MANAGER', 0, v_name, v_hash, v_hash, v_prov, 'self_signup', v_now, v_now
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

CREATE OR REPLACE FUNCTION public.member_portal_request_deposit(
  p_token text DEFAULT '',
  p_account_number text DEFAULT '',
  p_amount bigint DEFAULT 0,
  p_channel text DEFAULT 'MOMO',
  p_reference text DEFAULT '',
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
  v_amt bigint := GREATEST(0, COALESCE(p_amount, 0));
  v_ch text := UPPER(TRIM(COALESCE(p_channel, 'MOMO')));
  v_code text;
  v_acc_id bigint;
  v_acc_num text := TRIM(COALESCE(p_account_number, ''));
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

  IF v_acc_num <> '' THEN
    SELECT id INTO v_acc_id FROM public.accounts WHERE member_id = v_mem.id AND account_number = v_acc_num LIMIT 1;
  END IF;
  IF v_acc_id IS NULL THEN
    SELECT id, account_number INTO v_acc_id, v_acc_num FROM public.accounts WHERE member_id = v_mem.id ORDER BY id ASC LIMIT 1;
  END IF;

  v_code := 'DEP-' || UPPER(encode(gen_random_bytes(4), 'hex'));
  INSERT INTO public.transaction_requests (
    request_code, member_id, member_name, member_phone, account_id, account_number,
    service_code, transaction_type, amount, purpose, proposed_beneficiary, proposed_channel,
    intake_reference, status, created_by_id, created_by_name, created_by_role, created_at, updated_at
  ) VALUES (
    v_code, v_mem.id, v_mem.name, v_mem.phone, v_acc_id, COALESCE(v_acc_num, ''),
    'secure_savings', 'deposit', v_amt, COALESCE(NULLIF(LEFT(TRIM(p_notes), 300), ''), 'Client Portal Deposit Request'),
    v_mem.name, v_ch, LEFT(TRIM(COALESCE(p_reference, '')), 120), 'PENDING', v_mem.id, v_mem.name, 'member', v_now_ts, v_now_ts
  );

  RETURN jsonb_build_object('ok', true, 'request_code', v_code, 'status', 'PENDING', 'message', 'Deposit request submitted to Admin & Finance.');
END;
$$;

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
REVOKE ALL ON FUNCTION public.member_portal_request_deposit(text, text, bigint, text, text, text) FROM PUBLIC;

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
GRANT EXECUTE ON FUNCTION public.member_portal_request_deposit(text, text, bigint, text, text, text) TO anon, authenticated;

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
