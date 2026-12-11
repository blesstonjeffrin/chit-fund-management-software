import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { FIXED_SCHEDULE_DATA, FIXED_SERIES_DATA } from '../../shared/fixedChitData';
import { BID_1L_STANDARD_SCHEDULE, BID_SCHEMES_DATA } from '../../shared/bidChitData';
import { DEFAULT_KYC_CATEGORIES } from '../../shared/kycEngine';
import type { PermissionKey } from '../../shared/types';

const defaultDbPath = process.env.VERCEL
  ? path.join(os.tmpdir(), 'chitfund.db')
  : path.resolve(process.cwd(), 'data', 'chitfund.db');
const dbPath = process.env.SQLITE_DB_PATH || defaultDbPath;
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new DatabaseSync(dbPath);
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');

export function runInTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export const SUPER_ADMIN_PERMISSIONS: PermissionKey[] = [
  'customers.view',
  'customers.manage',
  'kyc.view',
  'kyc.verify',
  'fixed_chit.view',
  'fixed_chit.manage',
  'bid_chit.view',
  'bid_chit.manage',
  'bid_chit.auction',
  'payments.view',
  'payments.record',
  'payments.verify',
  'payments.reverse',
  'payouts.manage',
  'receipts.view',
  'reports.view',
  'reports.export',
  'notifications.view',
  'notifications.manage',
  'users.manage',
  'audit.view',
  'settings.manage',
];

export const ADMIN_DEFAULT_PERMISSIONS: PermissionKey[] = [
  'customers.view',
  'customers.manage',
  'kyc.view',
  'kyc.verify',
  'fixed_chit.view',
  'fixed_chit.manage',
  'bid_chit.view',
  'bid_chit.auction',
  'payments.view',
  'payments.record',
  'receipts.view',
  'reports.view',
  'reports.export',
  'notifications.view',
  'notifications.manage',
];

export function initializeDatabase(): void {
  db.exec(`
    -- 1. user_roles
    CREATE TABLE IF NOT EXISTS user_roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      permissions_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 2. users
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role_id INTEGER NOT NULL REFERENCES user_roles(id),
      is_active INTEGER NOT NULL DEFAULT 1,
      last_login_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 3. customers
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_code TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      mobile TEXT NOT NULL UNIQUE,
      email TEXT,
      address TEXT NOT NULL,
      date_of_birth TEXT,
      government_id_ref TEXT,
      registration_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE','CLOSED','BLACKLISTED')),
      notes TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 4. fixed_series
    CREATE TABLE IF NOT EXISTS fixed_series (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      series_code TEXT NOT NULL UNIQUE CHECK (series_code IN ('A','B','C','D')),
      name TEXT NOT NULL,
      chit_value_paise INTEGER NOT NULL,
      payout_paise INTEGER NOT NULL,
      company_cut_paise INTEGER NOT NULL,
      duration_months INTEGER NOT NULL DEFAULT 20,
      multiplier_from_a INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 5. fixed_schedule (80 exact rows)
    CREATE TABLE IF NOT EXISTS fixed_schedule (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      series_code TEXT NOT NULL REFERENCES fixed_series(series_code),
      month_number INTEGER NOT NULL CHECK (month_number BETWEEN 1 AND 20),
      before_amount_paise INTEGER NOT NULL,
      after_amount_paise INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (series_code, month_number)
    );

    -- 6. fixed_groups
    CREATE TABLE IF NOT EXISTS fixed_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_code TEXT NOT NULL UNIQUE,
      group_name TEXT NOT NULL,
      series_code TEXT NOT NULL REFERENCES fixed_series(series_code),
      start_date TEXT NOT NULL,
      enforce_unique_withdrawal_month INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','COMPLETED','ARCHIVED')),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 7. fixed_customers
    CREATE TABLE IF NOT EXISTS fixed_customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      membership_code TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      group_id INTEGER NOT NULL REFERENCES fixed_groups(id),
      series_code TEXT NOT NULL REFERENCES fixed_series(series_code),
      withdrawal_month INTEGER NOT NULL CHECK (withdrawal_month BETWEEN 2 AND 20),
      registration_date TEXT NOT NULL,
      payout_amount_paise INTEGER NOT NULL,
      total_payable_paise INTEGER NOT NULL,
      payout_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (payout_status IN ('PENDING','PAID')),
      payout_paid_date TEXT,
      membership_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (membership_status IN ('ACTIVE','COMPLETED','CANCELLED')),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 8. fixed_dues
    CREATE TABLE IF NOT EXISTS fixed_dues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fixed_customer_id INTEGER NOT NULL REFERENCES fixed_customers(id),
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      series_code TEXT NOT NULL REFERENCES fixed_series(series_code),
      month_number INTEGER NOT NULL CHECK (month_number BETWEEN 1 AND 20),
      due_date TEXT NOT NULL,
      installment_type TEXT NOT NULL CHECK (installment_type IN ('BEFORE','AFTER')),
      installment_paise INTEGER NOT NULL,
      amount_paid_paise INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PAID','PENDING','PARTIALLY_PAID','OVERDUE','COMPANY_RESERVED','PAYOUT_COMPLETED')),
      is_withdrawal_month INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (fixed_customer_id, month_number)
    );

    -- 9. bid_scheme
    CREATE TABLE IF NOT EXISTS bid_scheme (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scheme_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      chit_value_paise INTEGER NOT NULL,
      duration_months INTEGER NOT NULL,
      base_installment_paise INTEGER NOT NULL,
      bid_method TEXT NOT NULL CHECK (bid_method IN ('STANDARDIZED','LIVE_AUCTION')),
      commission_bps INTEGER NOT NULL DEFAULT 300,
      reserved_months_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 10. bid_group
    CREATE TABLE IF NOT EXISTS bid_group (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_code TEXT NOT NULL UNIQUE,
      group_name TEXT NOT NULL,
      scheme_id INTEGER NOT NULL REFERENCES bid_scheme(id),
      member_count INTEGER NOT NULL DEFAULT 20 CHECK (member_count > 0),
      rounding_policy TEXT NOT NULL DEFAULT 'FLOOR' CHECK (rounding_policy IN ('FLOOR','ROUND_HALF_UP','CEIL')),
      winner_receives_dividend INTEGER NOT NULL DEFAULT 1,
      allow_duplicate_winners INTEGER NOT NULL DEFAULT 0,
      max_bid_bps INTEGER NOT NULL DEFAULT 4500,
      start_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','COMPLETED','ARCHIVED')),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 11. bid_standard_schedule
    CREATE TABLE IF NOT EXISTS bid_standard_schedule (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scheme_id INTEGER NOT NULL REFERENCES bid_scheme(id),
      month_number INTEGER NOT NULL,
      standard_bid_paise INTEGER,
      is_reserved INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (scheme_id, month_number)
    );

    -- 12. bid_members
    CREATE TABLE IF NOT EXISTS bid_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      membership_code TEXT NOT NULL UNIQUE,
      bid_group_id INTEGER NOT NULL REFERENCES bid_group(id),
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      slot_number INTEGER NOT NULL,
      has_won INTEGER NOT NULL DEFAULT 0,
      won_month INTEGER,
      joined_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','COMPLETED','REMOVED')),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (bid_group_id, slot_number)
    );

    -- 13. bid_month
    CREATE TABLE IF NOT EXISTS bid_month (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bid_group_id INTEGER NOT NULL REFERENCES bid_group(id),
      month_number INTEGER NOT NULL,
      due_date TEXT NOT NULL,
      auction_date TEXT,
      is_reserved INTEGER NOT NULL DEFAULT 0,
      winner_member_id INTEGER REFERENCES bid_members(id),
      winner_customer_id INTEGER REFERENCES customers(id),
      applied_bid_paise INTEGER NOT NULL DEFAULT 0,
      payout_paise INTEGER NOT NULL DEFAULT 0,
      commission_paise INTEGER NOT NULL DEFAULT 0,
      dividend_pool_paise INTEGER NOT NULL DEFAULT 0,
      individual_dividend_paise INTEGER NOT NULL DEFAULT 0,
      installment_paise INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','FINALIZED','REVERSED')),
      snapshot_json TEXT NOT NULL DEFAULT '{}',
      finalized_by INTEGER REFERENCES users(id),
      finalized_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (bid_group_id, month_number)
    );

    -- 14. member_dues
    CREATE TABLE IF NOT EXISTS member_dues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bid_month_id INTEGER NOT NULL REFERENCES bid_month(id),
      bid_group_id INTEGER NOT NULL REFERENCES bid_group(id),
      bid_member_id INTEGER NOT NULL REFERENCES bid_members(id),
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      month_number INTEGER NOT NULL,
      due_date TEXT NOT NULL,
      installment_paise INTEGER NOT NULL,
      amount_paid_paise INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PAID','PENDING','PARTIALLY_PAID','OVERDUE','COMPANY_RESERVED')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (bid_month_id, bid_member_id)
    );

    -- 15. payments
    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payment_code TEXT NOT NULL UNIQUE,
      idempotency_key TEXT UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      chit_category TEXT NOT NULL CHECK (chit_category IN ('FIXED','BID')),
      fixed_customer_id INTEGER REFERENCES fixed_customers(id),
      fixed_due_id INTEGER REFERENCES fixed_dues(id),
      bid_member_id INTEGER REFERENCES bid_members(id),
      member_due_id INTEGER REFERENCES member_dues(id),
      month_number INTEGER NOT NULL,
      amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
      payment_method TEXT NOT NULL CHECK (payment_method IN ('CASH','UPI','BANK_TRANSFER','CHEQUE','OTHER')),
      payment_status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (payment_status IN ('COMPLETED','PENDING_VERIFICATION','FAILED','REVERSED')),
      payment_date TEXT NOT NULL,
      transaction_ref TEXT,
      notes TEXT,
      reversed_payment_id INTEGER REFERENCES payments(id),
      reversal_reason TEXT,
      recorded_by INTEGER REFERENCES users(id),
      verified_by INTEGER REFERENCES users(id),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 16. receipts
    CREATE TABLE IF NOT EXISTS receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_number TEXT NOT NULL UNIQUE,
      payment_id INTEGER NOT NULL UNIQUE REFERENCES payments(id),
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      chit_category TEXT NOT NULL CHECK (chit_category IN ('FIXED','BID')),
      group_name TEXT NOT NULL,
      month_number INTEGER NOT NULL,
      amount_paise INTEGER NOT NULL,
      remaining_outstanding_paise INTEGER NOT NULL,
      payment_method TEXT NOT NULL,
      transaction_ref TEXT,
      issued_date TEXT NOT NULL,
      issued_by INTEGER REFERENCES users(id),
      snapshot_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 17. payouts
    CREATE TABLE IF NOT EXISTS payouts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payout_code TEXT NOT NULL UNIQUE,
      chit_category TEXT NOT NULL CHECK (chit_category IN ('FIXED','BID')),
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      fixed_customer_id INTEGER UNIQUE REFERENCES fixed_customers(id),
      bid_month_id INTEGER UNIQUE REFERENCES bid_month(id),
      month_number INTEGER NOT NULL,
      payout_amount_paise INTEGER NOT NULL CHECK (payout_amount_paise > 0),
      payout_date TEXT NOT NULL,
      payment_method TEXT NOT NULL CHECK (payment_method IN ('CASH','UPI','BANK_TRANSFER','CHEQUE','OTHER')),
      transaction_ref TEXT,
      status TEXT NOT NULL DEFAULT 'PAID' CHECK (status IN ('PAID','REVERSED')),
      notes TEXT,
      recorded_by INTEGER REFERENCES users(id),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 18. notifications
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL CHECK (type IN ('DUE_REMINDER','OVERDUE_ALERT','PAYMENT_CONFIRMATION','AUCTION_REMINDER','PAYOUT_REMINDER','SYSTEM')),
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO','WARNING','SUCCESS','DANGER')),
      related_entity_type TEXT,
      related_entity_id INTEGER,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 19. audit_logs
    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id),
      username TEXT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details_json TEXT NOT NULL DEFAULT '{}',
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 20. company_settings
    CREATE TABLE IF NOT EXISTS company_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_name TEXT NOT NULL,
      company_logo_url TEXT,
      address TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL,
      currency_code TEXT NOT NULL DEFAULT 'INR',
      date_format TEXT NOT NULL DEFAULT 'DD/MM/YYYY',
      receipt_prefix TEXT NOT NULL DEFAULT 'RCP',
      receipt_footer_note TEXT NOT NULL DEFAULT '',
      default_member_count INTEGER NOT NULL DEFAULT 20,
      default_rounding_policy TEXT NOT NULL DEFAULT 'FLOOR',
      default_commission_bps INTEGER NOT NULL DEFAULT 300,
      default_max_bid_bps INTEGER NOT NULL DEFAULT 4500,
      enforce_unique_fixed_withdrawal_month INTEGER NOT NULL DEFAULT 1,
      winner_receives_dividend INTEGER NOT NULL DEFAULT 1,
      allow_duplicate_bid_winners INTEGER NOT NULL DEFAULT 0,
      allow_withdrawal_month_changes INTEGER NOT NULL DEFAULT 0,
      gst_enabled INTEGER NOT NULL DEFAULT 0,
      gst_rate_bps INTEGER NOT NULL DEFAULT 0,
      late_fee_enabled INTEGER NOT NULL DEFAULT 0,
      late_fee_description TEXT NOT NULL DEFAULT 'Awaiting client confirmation',
      client_confirmations_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 21. kyc_document_categories
    CREATE TABLE IF NOT EXISTS kyc_document_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      is_mandatory_by_default INTEGER NOT NULL DEFAULT 0,
      is_alternative_id INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 10,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 22. customer_documents
    CREATE TABLE IF NOT EXISTS customer_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      document_type TEXT NOT NULL,
      storage_path TEXT NOT NULL UNIQUE,
      file_name TEXT NOT NULL,
      file_type TEXT NOT NULL,
      file_size INTEGER NOT NULL CHECK (file_size > 0),
      upload_status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (upload_status IN ('UPLOADED','SUBMITTED','REPLACED','REMOVED')),
      verification_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (verification_status IN ('PENDING','UNDER_REVIEW','APPROVED','REJECTED')),
      rejection_reason TEXT,
      uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
      uploaded_by INTEGER REFERENCES users(id),
      verified_by INTEGER REFERENCES users(id),
      verified_at TEXT,
      version_number INTEGER NOT NULL DEFAULT 1,
      is_current INTEGER NOT NULL DEFAULT 1,
      masked_id_number TEXT,
      consent_recorded INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 23. kyc_audit_logs
    CREATE TABLE IF NOT EXISTS kyc_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      document_id INTEGER REFERENCES customer_documents(id) ON DELETE SET NULL,
      admin_id INTEGER REFERENCES users(id),
      action TEXT NOT NULL,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_customers_status ON customers(status);
    CREATE INDEX IF NOT EXISTS idx_fixed_dues_status_date ON fixed_dues(status, due_date);
    CREATE INDEX IF NOT EXISTS idx_member_dues_status_date ON member_dues(status, due_date);
    CREATE INDEX IF NOT EXISTS idx_payments_customer_date ON payments(customer_id, payment_date);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_customer_documents_cust ON customer_documents(customer_id, is_current);
    CREATE INDEX IF NOT EXISTS idx_customer_documents_status ON customer_documents(verification_status, is_current);
    CREATE INDEX IF NOT EXISTS idx_kyc_audit_cust ON kyc_audit_logs(customer_id, created_at DESC);
  `);

  ensureKycColumns();
  seedReferenceData();
}

function ensureColumn(tableName: string, columnName: string, alterSql: string): void {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === columnName)) {
    db.exec(alterSql);
  }
}

function ensureKycColumns(): void {
  ensureColumn(
    'customers',
    'kyc_status',
    `ALTER TABLE customers ADD COLUMN kyc_status TEXT NOT NULL DEFAULT 'NOT_SUBMITTED' CHECK (kyc_status IN ('NOT_SUBMITTED','INCOMPLETE','PENDING_VERIFICATION','UNDER_REVIEW','VERIFIED','REJECTED'))`,
  );
  ensureColumn(
    'customers',
    'kyc_identity_mode',
    `ALTER TABLE customers ADD COLUMN kyc_identity_mode TEXT NOT NULL DEFAULT 'AADHAAR_AND_PAN' CHECK (kyc_identity_mode IN ('AADHAAR_AND_PAN','ALTERNATIVE_ID_AND_PAN'))`,
  );
  ensureColumn(
    'customers',
    'kyc_alternative_id_type',
    `ALTER TABLE customers ADD COLUMN kyc_alternative_id_type TEXT`,
  );
  ensureColumn(
    'customers',
    'kyc_consent_given',
    `ALTER TABLE customers ADD COLUMN kyc_consent_given INTEGER NOT NULL DEFAULT 0`,
  );
  ensureColumn(
    'customers',
    'kyc_consent_at',
    `ALTER TABLE customers ADD COLUMN kyc_consent_at TEXT`,
  );

  ensureColumn(
    'company_settings',
    'kyc_require_before_chit_enrollment',
    `ALTER TABLE company_settings ADD COLUMN kyc_require_before_chit_enrollment INTEGER NOT NULL DEFAULT 0`,
  );
  ensureColumn(
    'company_settings',
    'kyc_require_before_payout',
    `ALTER TABLE company_settings ADD COLUMN kyc_require_before_payout INTEGER NOT NULL DEFAULT 0`,
  );
  ensureColumn(
    'company_settings',
    'kyc_max_file_size_bytes',
    `ALTER TABLE company_settings ADD COLUMN kyc_max_file_size_bytes INTEGER NOT NULL DEFAULT 5242880`,
  );
}

function seedReferenceData(): void {
  runInTransaction(() => {
    // Seed user_roles
    const insertRole = db.prepare(`
      INSERT OR IGNORE INTO user_roles (name, display_name, description, permissions_json)
      VALUES (?, ?, ?, ?)
    `);
    insertRole.run(
      'SUPER_ADMIN',
      'Super Admin',
      'Full platform access including user management, financial reversals, audit logs, and system configuration.',
      JSON.stringify(SUPER_ADMIN_PERMISSIONS),
    );
    insertRole.run(
      'ADMIN',
      'Admin',
      'Daily operations access: customer management, payment recording, auctions, receipts, and operational reports.',
      JSON.stringify(ADMIN_DEFAULT_PERMISSIONS),
    );

    // Ensure Super Admin and existing roles receive newly added KYC permissions on DB upgrade
    db.prepare(`UPDATE user_roles SET permissions_json = ? WHERE name = 'SUPER_ADMIN'`).run(
      JSON.stringify(SUPER_ADMIN_PERMISSIONS),
    );
    const adminRow = db
      .prepare(`SELECT permissions_json FROM user_roles WHERE name = 'ADMIN'`)
      .get() as { permissions_json: string } | undefined;
    if (adminRow) {
      const perms = new Set(JSON.parse(adminRow.permissions_json) as PermissionKey[]);
      if (!perms.has('kyc.view')) {
        perms.add('kyc.view');
        perms.add('kyc.verify');
        db.prepare(`UPDATE user_roles SET permissions_json = ? WHERE name = 'ADMIN'`).run(
          JSON.stringify(Array.from(perms)),
        );
      }
    }

    // Seed kyc_document_categories
    const insertKycCat = db.prepare(`
      INSERT OR IGNORE INTO kyc_document_categories (code, label, description, is_mandatory_by_default, is_alternative_id, is_active, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const cat of DEFAULT_KYC_CATEGORIES) {
      insertKycCat.run(
        cat.code,
        cat.label,
        cat.description,
        cat.isMandatoryByDefault ? 1 : 0,
        cat.isAlternativeId ? 1 : 0,
        cat.isActive ? 1 : 0,
        cat.sortOrder,
      );
    }

    // Seed fixed_series
    const insertSeries = db.prepare(`
      INSERT OR IGNORE INTO fixed_series (series_code, name, chit_value_paise, payout_paise, company_cut_paise, duration_months, multiplier_from_a)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const s of FIXED_SERIES_DATA) {
      insertSeries.run(
        s.seriesCode,
        s.name,
        s.chitValuePaise,
        s.payoutPaise,
        s.companyCutPaise,
        s.durationMonths,
        s.multiplierFromA,
      );
    }

    // Seed exact 80 fixed_schedule rows
    const insertSchedule = db.prepare(`
      INSERT OR IGNORE INTO fixed_schedule (series_code, month_number, before_amount_paise, after_amount_paise)
      VALUES (?, ?, ?, ?)
    `);
    for (const row of FIXED_SCHEDULE_DATA) {
      insertSchedule.run(row.seriesCode, row.monthNumber, row.beforeAmountPaise, row.afterAmountPaise);
    }

    // Seed bid_scheme
    const insertScheme = db.prepare(`
      INSERT OR IGNORE INTO bid_scheme (scheme_code, name, chit_value_paise, duration_months, base_installment_paise, bid_method, commission_bps, reserved_months_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const scheme of BID_SCHEMES_DATA) {
      insertScheme.run(
        scheme.schemeCode,
        scheme.name,
        scheme.chitValuePaise,
        scheme.durationMonths,
        scheme.baseInstallmentPaise,
        scheme.bidMethod,
        scheme.commissionBps,
        JSON.stringify(scheme.reservedMonths),
      );
    }

    // Seed bid_standard_schedule for BID_1L
    const bid1LRow = db.prepare('SELECT id FROM bid_scheme WHERE scheme_code = ?').get('BID_1L') as
      | { id: number }
      | undefined;
    if (bid1LRow) {
      const insertStd = db.prepare(`
        INSERT OR IGNORE INTO bid_standard_schedule (scheme_id, month_number, standard_bid_paise, is_reserved, notes)
        VALUES (?, ?, ?, ?, ?)
      `);
      for (const row of BID_1L_STANDARD_SCHEDULE) {
        insertStd.run(
          bid1LRow.id,
          row.monthNumber,
          row.standardBidPaise,
          row.isReserved ? 1 : 0,
          row.notes,
        );
      }
    }

    // Seed default company_settings if empty
    const settingsCount = db.prepare('SELECT COUNT(*) as cnt FROM company_settings').get() as {
      cnt: number;
    };
    if (settingsCount.cnt === 0) {
      const defaultConfirmations = {
        memberCountPerScheme: { confirmed: false, note: 'Defaulted to 20 members as supplied in V1.1 examples; configurable per group.' },
        dividendRoundingPolicy: { confirmed: false, note: 'Defaulted to FLOOR to integer paise; configurable.' },
        winnerReceivesDividend: { confirmed: false, note: 'Configurable per group (default enabled).' },
        standardized1LRecipientRule: { confirmed: false, note: 'Manual selection or draw pending client confirmation.' },
        month1PayoutRecipient: { confirmed: false, note: 'Company-reserved Month 1.' },
        companyReservedPayoutRecording: { confirmed: false, note: 'Recorded as company-reserved without customer payout.' },
        gstAndTaxTreatment: { confirmed: false, note: 'GST disabled pending professional tax advice.' },
        bidAndCommissionLimits: { confirmed: false, note: 'Commission 3% as specified; max bid default 45%.' },
        missedAndLatePaymentRules: { confirmed: false, note: 'Manual overdue tracking; penalty rules pending client confirmation.' },
        withdrawalMonthChanges: { confirmed: false, note: 'Locked after registration unless enabled by Super Admin.' },
      };

      db.prepare(`
        INSERT INTO company_settings (
          company_name, address, phone, email, currency_code, date_format,
          receipt_prefix, receipt_footer_note, default_member_count, default_rounding_policy,
          default_commission_bps, default_max_bid_bps, enforce_unique_fixed_withdrawal_month,
          winner_receives_dividend, allow_duplicate_bid_winners, allow_withdrawal_month_changes,
          gst_enabled, gst_rate_bps, late_fee_enabled, late_fee_description, client_confirmations_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        'ChitFlow Financial Services Pvt. Ltd.',
        '142 MG Road, Commercial Complex, Bengaluru - 560001',
        '+91 80 4120 9900',
        'accounts@chitflow.in',
        'INR',
        'DD/MM/YYYY',
        'RCP',
        'Thank you for your timely installment payment. Subject to realization of cheque/UPI reference.',
        20,
        'FLOOR',
        300,
        4500,
        1,
        1,
        0,
        0,
        0,
        0,
        0,
        'Awaiting client confirmation on late payment penalty structure.',
        JSON.stringify(defaultConfirmations),
      );
    }
  });
}
