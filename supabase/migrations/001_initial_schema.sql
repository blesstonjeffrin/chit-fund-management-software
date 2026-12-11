-- ChitFlow Pro — Production PostgreSQL / Supabase Migration (20 Normalized Tables)
-- All monetary amounts are stored in integer paise (BIGINT) to prevent floating-point drift.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. user_roles
CREATE TABLE IF NOT EXISTS user_roles (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(50) NOT NULL UNIQUE,
  display_name VARCHAR(100) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  permissions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. users
CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  username VARCHAR(80) NOT NULL UNIQUE,
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(180) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role_id BIGINT NOT NULL REFERENCES user_roles(id),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. customers
CREATE TABLE IF NOT EXISTS customers (
  id BIGSERIAL PRIMARY KEY,
  customer_code VARCHAR(40) NOT NULL UNIQUE,
  full_name VARCHAR(160) NOT NULL,
  mobile VARCHAR(20) NOT NULL UNIQUE,
  email VARCHAR(180),
  address TEXT NOT NULL,
  date_of_birth DATE,
  government_id_ref VARCHAR(120),
  registration_date DATE NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE','CLOSED','BLACKLISTED')),
  notes TEXT,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. fixed_series
CREATE TABLE IF NOT EXISTS fixed_series (
  id BIGSERIAL PRIMARY KEY,
  series_code CHAR(1) NOT NULL UNIQUE CHECK (series_code IN ('A','B','C','D')),
  name VARCHAR(80) NOT NULL,
  chit_value_paise BIGINT NOT NULL,
  payout_paise BIGINT NOT NULL,
  company_cut_paise BIGINT NOT NULL,
  duration_months INTEGER NOT NULL DEFAULT 20,
  multiplier_from_a INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. fixed_schedule (80 exact rows: 4 series x 20 months)
CREATE TABLE IF NOT EXISTS fixed_schedule (
  id BIGSERIAL PRIMARY KEY,
  series_code CHAR(1) NOT NULL REFERENCES fixed_series(series_code),
  month_number INTEGER NOT NULL CHECK (month_number BETWEEN 1 AND 20),
  before_amount_paise BIGINT NOT NULL,
  after_amount_paise BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (series_code, month_number)
);

-- 6. fixed_groups
CREATE TABLE IF NOT EXISTS fixed_groups (
  id BIGSERIAL PRIMARY KEY,
  group_code VARCHAR(40) NOT NULL UNIQUE,
  group_name VARCHAR(150) NOT NULL,
  series_code CHAR(1) NOT NULL REFERENCES fixed_series(series_code),
  start_date DATE NOT NULL,
  enforce_unique_withdrawal_month BOOLEAN NOT NULL DEFAULT TRUE,
  status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','COMPLETED','ARCHIVED')),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. fixed_customers
CREATE TABLE IF NOT EXISTS fixed_customers (
  id BIGSERIAL PRIMARY KEY,
  membership_code VARCHAR(50) NOT NULL UNIQUE,
  customer_id BIGINT NOT NULL REFERENCES customers(id),
  group_id BIGINT NOT NULL REFERENCES fixed_groups(id),
  series_code CHAR(1) NOT NULL REFERENCES fixed_series(series_code),
  withdrawal_month INTEGER NOT NULL CHECK (withdrawal_month BETWEEN 2 AND 20),
  registration_date DATE NOT NULL,
  payout_amount_paise BIGINT NOT NULL,
  total_payable_paise BIGINT NOT NULL,
  payout_status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (payout_status IN ('PENDING','PAID')),
  payout_paid_date DATE,
  membership_status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (membership_status IN ('ACTIVE','COMPLETED','CANCELLED')),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. fixed_dues
CREATE TABLE IF NOT EXISTS fixed_dues (
  id BIGSERIAL PRIMARY KEY,
  fixed_customer_id BIGINT NOT NULL REFERENCES fixed_customers(id),
  customer_id BIGINT NOT NULL REFERENCES customers(id),
  series_code CHAR(1) NOT NULL REFERENCES fixed_series(series_code),
  month_number INTEGER NOT NULL CHECK (month_number BETWEEN 1 AND 20),
  due_date DATE NOT NULL,
  installment_type VARCHAR(10) NOT NULL CHECK (installment_type IN ('BEFORE','AFTER')),
  installment_paise BIGINT NOT NULL,
  amount_paid_paise BIGINT NOT NULL DEFAULT 0,
  status VARCHAR(30) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PAID','PENDING','PARTIALLY_PAID','OVERDUE','COMPANY_RESERVED','PAYOUT_COMPLETED')),
  is_withdrawal_month BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (fixed_customer_id, month_number)
);

-- 9. bid_scheme
CREATE TABLE IF NOT EXISTS bid_scheme (
  id BIGSERIAL PRIMARY KEY,
  scheme_code VARCHAR(30) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  chit_value_paise BIGINT NOT NULL,
  duration_months INTEGER NOT NULL,
  base_installment_paise BIGINT NOT NULL,
  bid_method VARCHAR(20) NOT NULL CHECK (bid_method IN ('STANDARDIZED','LIVE_AUCTION')),
  commission_bps INTEGER NOT NULL DEFAULT 300,
  reserved_months_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. bid_group
CREATE TABLE IF NOT EXISTS bid_group (
  id BIGSERIAL PRIMARY KEY,
  group_code VARCHAR(40) NOT NULL UNIQUE,
  group_name VARCHAR(150) NOT NULL,
  scheme_id BIGINT NOT NULL REFERENCES bid_scheme(id),
  member_count INTEGER NOT NULL DEFAULT 20 CHECK (member_count > 0),
  rounding_policy VARCHAR(20) NOT NULL DEFAULT 'FLOOR' CHECK (rounding_policy IN ('FLOOR','ROUND_HALF_UP','CEIL')),
  winner_receives_dividend BOOLEAN NOT NULL DEFAULT TRUE,
  allow_duplicate_winners BOOLEAN NOT NULL DEFAULT FALSE,
  max_bid_bps INTEGER NOT NULL DEFAULT 4500,
  start_date DATE NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','COMPLETED','ARCHIVED')),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. bid_standard_schedule
CREATE TABLE IF NOT EXISTS bid_standard_schedule (
  id BIGSERIAL PRIMARY KEY,
  scheme_id BIGINT NOT NULL REFERENCES bid_scheme(id),
  month_number INTEGER NOT NULL,
  standard_bid_paise BIGINT,
  is_reserved BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (scheme_id, month_number)
);

-- 12. bid_members
CREATE TABLE IF NOT EXISTS bid_members (
  id BIGSERIAL PRIMARY KEY,
  membership_code VARCHAR(50) NOT NULL UNIQUE,
  bid_group_id BIGINT NOT NULL REFERENCES bid_group(id),
  customer_id BIGINT NOT NULL REFERENCES customers(id),
  slot_number INTEGER NOT NULL,
  has_won BOOLEAN NOT NULL DEFAULT FALSE,
  won_month INTEGER,
  joined_date DATE NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','COMPLETED','REMOVED')),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (bid_group_id, slot_number)
);

-- 13. bid_month
CREATE TABLE IF NOT EXISTS bid_month (
  id BIGSERIAL PRIMARY KEY,
  bid_group_id BIGINT NOT NULL REFERENCES bid_group(id),
  month_number INTEGER NOT NULL,
  due_date DATE NOT NULL,
  auction_date DATE,
  is_reserved BOOLEAN NOT NULL DEFAULT FALSE,
  winner_member_id BIGINT REFERENCES bid_members(id),
  winner_customer_id BIGINT REFERENCES customers(id),
  applied_bid_paise BIGINT NOT NULL DEFAULT 0,
  payout_paise BIGINT NOT NULL DEFAULT 0,
  commission_paise BIGINT NOT NULL DEFAULT 0,
  dividend_pool_paise BIGINT NOT NULL DEFAULT 0,
  individual_dividend_paise BIGINT NOT NULL DEFAULT 0,
  installment_paise BIGINT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','FINALIZED','REVERSED')),
  snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  finalized_by BIGINT REFERENCES users(id),
  finalized_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (bid_group_id, month_number)
);

-- 14. member_dues (Bid Chit member monthly dues)
CREATE TABLE IF NOT EXISTS member_dues (
  id BIGSERIAL PRIMARY KEY,
  bid_month_id BIGINT NOT NULL REFERENCES bid_month(id),
  bid_group_id BIGINT NOT NULL REFERENCES bid_group(id),
  bid_member_id BIGINT NOT NULL REFERENCES bid_members(id),
  customer_id BIGINT NOT NULL REFERENCES customers(id),
  month_number INTEGER NOT NULL,
  due_date DATE NOT NULL,
  installment_paise BIGINT NOT NULL,
  amount_paid_paise BIGINT NOT NULL DEFAULT 0,
  status VARCHAR(30) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PAID','PENDING','PARTIALLY_PAID','OVERDUE','COMPANY_RESERVED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (bid_month_id, bid_member_id)
);

-- 15. payments
CREATE TABLE IF NOT EXISTS payments (
  id BIGSERIAL PRIMARY KEY,
  payment_code VARCHAR(50) NOT NULL UNIQUE,
  idempotency_key VARCHAR(120) UNIQUE,
  customer_id BIGINT NOT NULL REFERENCES customers(id),
  chit_category VARCHAR(10) NOT NULL CHECK (chit_category IN ('FIXED','BID')),
  fixed_customer_id BIGINT REFERENCES fixed_customers(id),
  fixed_due_id BIGINT REFERENCES fixed_dues(id),
  bid_member_id BIGINT REFERENCES bid_members(id),
  member_due_id BIGINT REFERENCES member_dues(id),
  month_number INTEGER NOT NULL,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  payment_method VARCHAR(30) NOT NULL CHECK (payment_method IN ('CASH','UPI','BANK_TRANSFER','CHEQUE','OTHER')),
  payment_status VARCHAR(30) NOT NULL DEFAULT 'COMPLETED' CHECK (payment_status IN ('COMPLETED','PENDING_VERIFICATION','FAILED','REVERSED')),
  payment_date DATE NOT NULL,
  transaction_ref VARCHAR(120),
  notes TEXT,
  reversed_payment_id BIGINT REFERENCES payments(id),
  reversal_reason TEXT,
  recorded_by BIGINT REFERENCES users(id),
  verified_by BIGINT REFERENCES users(id),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 16. receipts
CREATE TABLE IF NOT EXISTS receipts (
  id BIGSERIAL PRIMARY KEY,
  receipt_number VARCHAR(50) NOT NULL UNIQUE,
  payment_id BIGINT NOT NULL UNIQUE REFERENCES payments(id),
  customer_id BIGINT NOT NULL REFERENCES customers(id),
  chit_category VARCHAR(10) NOT NULL CHECK (chit_category IN ('FIXED','BID')),
  group_name VARCHAR(150) NOT NULL,
  month_number INTEGER NOT NULL,
  amount_paise BIGINT NOT NULL,
  remaining_outstanding_paise BIGINT NOT NULL,
  payment_method VARCHAR(30) NOT NULL,
  transaction_ref VARCHAR(120),
  issued_date DATE NOT NULL,
  issued_by BIGINT REFERENCES users(id),
  snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 17. payouts
CREATE TABLE IF NOT EXISTS payouts (
  id BIGSERIAL PRIMARY KEY,
  payout_code VARCHAR(50) NOT NULL UNIQUE,
  chit_category VARCHAR(10) NOT NULL CHECK (chit_category IN ('FIXED','BID')),
  customer_id BIGINT NOT NULL REFERENCES customers(id),
  fixed_customer_id BIGINT UNIQUE REFERENCES fixed_customers(id),
  bid_month_id BIGINT UNIQUE REFERENCES bid_month(id),
  month_number INTEGER NOT NULL,
  payout_amount_paise BIGINT NOT NULL CHECK (payout_amount_paise > 0),
  payout_date DATE NOT NULL,
  payment_method VARCHAR(30) NOT NULL CHECK (payment_method IN ('CASH','UPI','BANK_TRANSFER','CHEQUE','OTHER')),
  transaction_ref VARCHAR(120),
  status VARCHAR(20) NOT NULL DEFAULT 'PAID' CHECK (status IN ('PAID','REVERSED')),
  notes TEXT,
  recorded_by BIGINT REFERENCES users(id),
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 18. notifications
CREATE TABLE IF NOT EXISTS notifications (
  id BIGSERIAL PRIMARY KEY,
  type VARCHAR(40) NOT NULL CHECK (type IN ('DUE_REMINDER','OVERDUE_ALERT','PAYMENT_CONFIRMATION','AUCTION_REMINDER','PAYOUT_REMINDER','SYSTEM')),
  title VARCHAR(200) NOT NULL,
  message TEXT NOT NULL,
  severity VARCHAR(20) NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO','WARNING','SUCCESS','DANGER')),
  related_entity_type VARCHAR(40),
  related_entity_id BIGINT,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 19. audit_logs
CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES users(id),
  username VARCHAR(80),
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id VARCHAR(60),
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 20. company_settings
CREATE TABLE IF NOT EXISTS company_settings (
  id BIGSERIAL PRIMARY KEY,
  company_name VARCHAR(180) NOT NULL,
  company_logo_url TEXT,
  address TEXT NOT NULL,
  phone VARCHAR(40) NOT NULL,
  email VARCHAR(160) NOT NULL,
  currency_code VARCHAR(10) NOT NULL DEFAULT 'INR',
  date_format VARCHAR(20) NOT NULL DEFAULT 'DD/MM/YYYY',
  receipt_prefix VARCHAR(20) NOT NULL DEFAULT 'RCP',
  receipt_footer_note TEXT NOT NULL DEFAULT '',
  default_member_count INTEGER NOT NULL DEFAULT 20,
  default_rounding_policy VARCHAR(20) NOT NULL DEFAULT 'FLOOR',
  default_commission_bps INTEGER NOT NULL DEFAULT 300,
  default_max_bid_bps INTEGER NOT NULL DEFAULT 4500,
  enforce_unique_fixed_withdrawal_month BOOLEAN NOT NULL DEFAULT TRUE,
  winner_receives_dividend BOOLEAN NOT NULL DEFAULT TRUE,
  allow_duplicate_bid_winners BOOLEAN NOT NULL DEFAULT FALSE,
  allow_withdrawal_month_changes BOOLEAN NOT NULL DEFAULT FALSE,
  gst_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  gst_rate_bps INTEGER NOT NULL DEFAULT 0,
  late_fee_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  late_fee_description TEXT NOT NULL DEFAULT 'Pending client confirmation',
  client_confirmations_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_customers_status ON customers(status);
CREATE INDEX IF NOT EXISTS idx_fixed_dues_status_date ON fixed_dues(status, due_date);
CREATE INDEX IF NOT EXISTS idx_member_dues_status_date ON member_dues(status, due_date);
CREATE INDEX IF NOT EXISTS idx_payments_customer_date ON payments(customer_id, payment_date);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);

-- Enable Row Level Security (Supabase compatibility)
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE fixed_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE fixed_schedule ENABLE ROW LEVEL SECURITY;
ALTER TABLE fixed_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE fixed_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE fixed_dues ENABLE ROW LEVEL SECURITY;
ALTER TABLE bid_scheme ENABLE ROW LEVEL SECURITY;
ALTER TABLE bid_group ENABLE ROW LEVEL SECURITY;
ALTER TABLE bid_standard_schedule ENABLE ROW LEVEL SECURITY;
ALTER TABLE bid_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE bid_month ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_dues ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE payouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_settings ENABLE ROW LEVEL SECURITY;

-- Service-role and authenticated policies for Supabase backend access
CREATE POLICY "authenticated_read_all" ON customers FOR SELECT TO authenticated USING (true);
CREATE POLICY "authenticated_read_payments" ON payments FOR SELECT TO authenticated USING (true);
CREATE POLICY "authenticated_read_receipts" ON receipts FOR SELECT TO authenticated USING (true);
