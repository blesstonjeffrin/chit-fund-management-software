import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/database';
import {
  recordAuditLog,
  requireAuth,
  requirePermission,
  type AuthenticatedRequest,
} from '../security/auth';
import { getCustomerKycSummary } from '../services/kycService';
import { maskAadhaarNumber, maskPanNumber } from '../../shared/kycEngine';

export const customerRouter = Router();

const customerSchema = z.object({
  fullName: z.string().min(2).max(160),
  mobile: z
    .string()
    .trim()
    .regex(/^[0-9+\-\s]{10,15}$/, 'Enter a valid 10-15 digit mobile number'),
  email: z.string().email().optional().or(z.literal('')).nullable(),
  address: z.string().min(3).max(400),
  dateOfBirth: z.string().optional().or(z.literal('')).nullable(),
  governmentIdRef: z.string().max(120).optional().or(z.literal('')).nullable(),
  registrationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(['ACTIVE', 'INACTIVE', 'CLOSED', 'BLACKLISTED']).default('ACTIVE'),
  notes: z.string().max(1000).optional().or(z.literal('')).nullable(),
  kycIdentityMode: z.enum(['AADHAAR_AND_PAN', 'ALTERNATIVE_ID_AND_PAN']).optional(),
  kycAlternativeIdType: z.string().max(40).optional().nullable(),
  kycConsentGiven: z.boolean().optional(),
});

function sanitizeGovIdRef(val: string | null | undefined): string | null {
  if (!val || !val.trim()) return null;
  const trimmed = val.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 12 && /^[\d\s-]+$/.test(trimmed)) {
    return maskAadhaarNumber(digits);
  }
  if (/^[A-Za-z]{5}[0-9]{4}[A-Za-z]$/.test(trimmed)) {
    return maskPanNumber(trimmed);
  }
  return trimmed;
}

function nextCustomerCode(): string {
  const row = db.prepare('SELECT COALESCE(MAX(id), 0) as maxId FROM customers').get() as {
    maxId: number;
  };
  return `CUS-${String(row.maxId + 1).padStart(4, '0')}`;
}

function normalizeMobile(mobile: string): string {
  return mobile.replace(/[\s-]/g, '');
}

customerRouter.get('/', requireAuth, requirePermission('customers.view'), (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const status = String(req.query.status || '').trim().toUpperCase();
  const kycStatus = String(req.query.kycStatus || '').trim().toUpperCase();

  let where = 'WHERE 1=1';
  const params: (string | number)[] = [];

  if (search) {
    where += ` AND (LOWER(c.full_name) LIKE ? OR LOWER(c.customer_code) LIKE ? OR LOWER(c.mobile) LIKE ? OR LOWER(COALESCE(c.email, '')) LIKE ?)`;
    const pattern = `%${search}%`;
    params.push(pattern, pattern, pattern, pattern);
  }
  if (status && status !== 'ALL') {
    where += ` AND c.status = ?`;
    params.push(status);
  }
  if (kycStatus && kycStatus !== 'ALL') {
    where += ` AND c.kyc_status = ?`;
    params.push(kycStatus);
  }

  const rows = db
    .prepare(
      `SELECT c.*,
              (SELECT COUNT(*) FROM fixed_customers fc WHERE fc.customer_id = c.id AND fc.membership_status = 'ACTIVE') +
              (SELECT COUNT(*) FROM bid_members bm WHERE bm.customer_id = c.id AND bm.status = 'ACTIVE') as active_memberships,
              COALESCE((SELECT SUM(p.amount_paise) FROM payments p WHERE p.customer_id = c.id AND p.payment_status = 'COMPLETED'), 0) as total_paid_paise,
              COALESCE((SELECT SUM(fd.installment_paise - fd.amount_paid_paise) FROM fixed_dues fd WHERE fd.customer_id = c.id AND fd.status IN ('PENDING','PARTIALLY_PAID','OVERDUE')), 0) +
              COALESCE((SELECT SUM(md.installment_paise - md.amount_paid_paise) FROM member_dues md WHERE md.customer_id = c.id AND md.status IN ('PENDING','PARTIALLY_PAID','OVERDUE')), 0) as outstanding_paise
       FROM customers c
       ${where}
       ORDER BY c.id DESC`,
    )
    .all(...params);

  res.json({ customers: rows });
});

customerRouter.post(
  '/',
  requireAuth,
  requirePermission('customers.manage'),
  (req: AuthenticatedRequest, res) => {
    const parsed = customerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid customer data', issues: parsed.error.issues });
      return;
    }

    const d = parsed.data;
    const mobile = normalizeMobile(d.mobile);

    const dupMobile = db.prepare('SELECT id, full_name FROM customers WHERE mobile = ?').get(mobile) as
      | { id: number; full_name: string }
      | undefined;
    if (dupMobile) {
      res.status(409).json({
        error: `A customer with mobile number ${mobile} already exists (${dupMobile.full_name}).`,
      });
      return;
    }

    const customerCode = nextCustomerCode();
    const safeGovRef = sanitizeGovIdRef(d.governmentIdRef);
    const result = db
      .prepare(
        `INSERT INTO customers (
          customer_code, full_name, mobile, email, address, date_of_birth,
          government_id_ref, registration_date, status, notes,
          kyc_status, kyc_identity_mode, kyc_alternative_id_type, kyc_consent_given, kyc_consent_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NOT_SUBMITTED', ?, ?, ?, CASE WHEN ? = 1 THEN datetime('now') ELSE NULL END)`,
      )
      .run(
        customerCode,
        d.fullName.trim(),
        mobile,
        d.email ? d.email.trim().toLowerCase() : null,
        d.address.trim(),
        d.dateOfBirth || null,
        safeGovRef,
        d.registrationDate,
        d.status,
        d.notes ? d.notes.trim() : null,
        d.kycIdentityMode || 'AADHAAR_AND_PAN',
        d.kycIdentityMode === 'ALTERNATIVE_ID_AND_PAN' ? d.kycAlternativeIdType || 'PASSPORT' : null,
        d.kycConsentGiven ? 1 : 0,
        d.kycConsentGiven ? 1 : 0,
      );

    const createdId = Number(result.lastInsertRowid);
    const created = db.prepare('SELECT * FROM customers WHERE id = ?').get(createdId);

    recordAuditLog({
      user: req.user,
      action: 'CUSTOMER_CREATED',
      entityType: 'customers',
      entityId: createdId,
      details: { customerCode, fullName: d.fullName.trim(), mobile },
      ipAddress: req.ip,
    });

    res.status(201).json({ customer: created });
  },
);

customerRouter.get('/:id', requireAuth, requirePermission('customers.view'), (req, res) => {
  const id = Number(req.params.id);
  const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  if (!customer) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }

  const fixedMemberships = db
    .prepare(
      `SELECT fc.*, fg.group_name, fg.group_code, fs.chit_value_paise,
              COALESCE((SELECT SUM(fd.amount_paid_paise) FROM fixed_dues fd WHERE fd.fixed_customer_id = fc.id), 0) as total_paid_paise
       FROM fixed_customers fc
       JOIN fixed_groups fg ON fg.id = fc.group_id
       JOIN fixed_series fs ON fs.series_code = fc.series_code
       WHERE fc.customer_id = ?
       ORDER BY fc.id DESC`,
    )
    .all(id);

  const bidMemberships = db
    .prepare(
      `SELECT bm.*, bg.group_name, bg.group_code, bs.name as scheme_name, bs.chit_value_paise,
              COALESCE((SELECT SUM(md.amount_paid_paise) FROM member_dues md WHERE md.bid_member_id = bm.id), 0) as total_paid_paise,
              COALESCE((SELECT SUM(md.installment_paise - md.amount_paid_paise) FROM member_dues md WHERE md.bid_member_id = bm.id AND md.status != 'PAID'), 0) as outstanding_paise
       FROM bid_members bm
       JOIN bid_group bg ON bg.id = bm.bid_group_id
       JOIN bid_scheme bs ON bs.id = bg.scheme_id
       WHERE bm.customer_id = ?
       ORDER BY bm.id DESC`,
    )
    .all(id);

  const payments = db
    .prepare(
      `SELECT p.*, u.full_name as recorded_by_name
       FROM payments p
       LEFT JOIN users u ON u.id = p.recorded_by
       WHERE p.customer_id = ?
       ORDER BY p.payment_date DESC, p.id DESC`,
    )
    .all(id);

  const outstandingDues = db
    .prepare(
      `SELECT 'FIXED' as chit_category, fd.id as due_id, fd.fixed_customer_id as membership_id,
              fg.group_name, fd.month_number, fd.due_date, fd.installment_paise, fd.amount_paid_paise,
              (fd.installment_paise - fd.amount_paid_paise) as balance_paise, fd.status
       FROM fixed_dues fd
       JOIN fixed_customers fc ON fc.id = fd.fixed_customer_id
       JOIN fixed_groups fg ON fg.id = fc.group_id
       WHERE fd.customer_id = ? AND fd.status IN ('PENDING', 'PARTIALLY_PAID', 'OVERDUE')
       UNION ALL
       SELECT 'BID' as chit_category, md.id as due_id, md.bid_member_id as membership_id,
              bg.group_name, md.month_number, md.due_date, md.installment_paise, md.amount_paid_paise,
              (md.installment_paise - md.amount_paid_paise) as balance_paise, md.status
       FROM member_dues md
       JOIN bid_group bg ON bg.id = md.bid_group_id
       WHERE md.customer_id = ? AND md.status IN ('PENDING', 'PARTIALLY_PAID', 'OVERDUE')
       ORDER BY due_date ASC`,
    )
    .all(id, id);

  const receipts = db
    .prepare(
      `SELECT r.*, p.payment_code, p.payment_status
       FROM receipts r
       JOIN payments p ON p.id = r.payment_id
       WHERE r.customer_id = ?
       ORDER BY r.id DESC`,
    )
    .all(id);

  const payouts = db
    .prepare(
      `SELECT * FROM payouts WHERE customer_id = ? ORDER BY payout_date DESC, id DESC`,
    )
    .all(id);

  const activityLogs = db
    .prepare(
      `SELECT * FROM audit_logs
       WHERE (entity_type = 'customers' AND entity_id = ?)
          OR details_json LIKE ?
       ORDER BY id DESC
       LIMIT 50`,
    )
    .all(String(id), `%"customerId":${id}%`);

  const kycSummary = getCustomerKycSummary(id);

  res.json({
    customer,
    fixedMemberships,
    bidMemberships,
    payments,
    outstandingDues,
    receipts,
    payouts,
    activityLogs,
    kycSummary,
  });
});

customerRouter.put(
  '/:id',
  requireAuth,
  requirePermission('customers.manage'),
  (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
    if (!existing) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }

    const parsed = customerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid customer data', issues: parsed.error.issues });
      return;
    }

    const d = parsed.data;
    const mobile = normalizeMobile(d.mobile);

    const dupMobile = db
      .prepare('SELECT id, full_name FROM customers WHERE mobile = ? AND id != ?')
      .get(mobile, id) as { id: number; full_name: string } | undefined;
    if (dupMobile) {
      res.status(409).json({
        error: `Another customer (${dupMobile.full_name}) already uses mobile ${mobile}.`,
      });
      return;
    }

    db.prepare(
      `UPDATE customers
       SET full_name = ?, mobile = ?, email = ?, address = ?, date_of_birth = ?,
           government_id_ref = ?, registration_date = ?, status = ?, notes = ?, updated_at = datetime('now')
       WHERE id = ?`,
    ).run(
      d.fullName.trim(),
      mobile,
      d.email ? d.email.trim().toLowerCase() : null,
      d.address.trim(),
      d.dateOfBirth || null,
      sanitizeGovIdRef(d.governmentIdRef),
      d.registrationDate,
      d.status,
      d.notes ? d.notes.trim() : null,
      id,
    );

    const updated = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);

    recordAuditLog({
      user: req.user,
      action: 'CUSTOMER_UPDATED',
      entityType: 'customers',
      entityId: id,
      details: { fullName: d.fullName.trim(), status: d.status },
      ipAddress: req.ip,
    });

    res.json({ customer: updated });
  },
);
