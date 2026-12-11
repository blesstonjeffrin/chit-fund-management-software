import { Router } from 'express';
import { z } from 'zod';
import { db, runInTransaction } from '../db/database';
import {
  getActorUserId,
  recordAuditLog,
  requireAuth,
  requirePermission,
  type AuthenticatedRequest,
} from '../security/auth';

export const paymentRouter = Router();

paymentRouter.get('/', requireAuth, requirePermission('payments.view'), (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const status = String(req.query.status || '').trim().toUpperCase();
  const method = String(req.query.method || '').trim().toUpperCase();
  const category = String(req.query.category || '').trim().toUpperCase();

  let where = 'WHERE 1=1';
  const params: (string | number)[] = [];

  if (search) {
    where += ` AND (LOWER(p.payment_code) LIKE ? OR LOWER(c.full_name) LIKE ? OR LOWER(c.customer_code) LIKE ? OR LOWER(COALESCE(p.transaction_ref,'')) LIKE ?)`;
    const pat = `%${search}%`;
    params.push(pat, pat, pat, pat);
  }
  if (status && status !== 'ALL') {
    where += ' AND p.payment_status = ?';
    params.push(status);
  }
  if (method && method !== 'ALL') {
    where += ' AND p.payment_method = ?';
    params.push(method);
  }
  if (category && category !== 'ALL') {
    where += ' AND p.chit_category = ?';
    params.push(category);
  }

  const payments = db
    .prepare(
      `SELECT p.*, c.full_name as customer_name, c.customer_code, c.mobile as customer_mobile,
              r.id as receipt_id, r.receipt_number,
              COALESCE(fg.group_name, bg.group_name) as group_name,
              u.full_name as recorded_by_name
       FROM payments p
       JOIN customers c ON c.id = p.customer_id
       LEFT JOIN receipts r ON r.payment_id = p.id
       LEFT JOIN fixed_customers fc ON fc.id = p.fixed_customer_id
       LEFT JOIN fixed_groups fg ON fg.id = fc.group_id
       LEFT JOIN bid_members bm ON bm.id = p.bid_member_id
       LEFT JOIN bid_group bg ON bg.id = bm.bid_group_id
       LEFT JOIN users u ON u.id = p.recorded_by
       ${where}
       ORDER BY p.payment_date DESC, p.id DESC`,
    )
    .all(...params);

  res.json({ payments });
});

paymentRouter.get('/dues/open', requireAuth, requirePermission('payments.view'), (req, res) => {
  const customerId = req.query.customerId ? Number(req.query.customerId) : null;
  const category = String(req.query.category || 'ALL').toUpperCase();

  const fixedRows =
    category === 'BID'
      ? []
      : db
          .prepare(
            `SELECT 'FIXED' as chit_category, fd.id as due_id, fd.fixed_customer_id as membership_id,
                    fc.membership_code, fg.group_name, fc.series_code, fd.month_number, fd.due_date,
                    fd.installment_paise, fd.amount_paid_paise,
                    (fd.installment_paise - fd.amount_paid_paise) as balance_paise, fd.status,
                    c.id as customer_id, c.full_name as customer_name, c.customer_code, c.mobile as customer_mobile
             FROM fixed_dues fd
             JOIN fixed_customers fc ON fc.id = fd.fixed_customer_id
             JOIN fixed_groups fg ON fg.id = fc.group_id
             JOIN customers c ON c.id = fd.customer_id
             WHERE fd.status IN ('PENDING', 'PARTIALLY_PAID', 'OVERDUE')
               ${customerId ? 'AND fd.customer_id = ?' : ''}
             ORDER BY fd.due_date ASC, fd.month_number ASC`,
          )
          .all(...(customerId ? [customerId] : []));

  const bidRows =
    category === 'FIXED'
      ? []
      : db
          .prepare(
            `SELECT 'BID' as chit_category, md.id as due_id, md.bid_member_id as membership_id,
                    bm.membership_code, bg.group_name, bs.scheme_code as series_code, md.month_number, md.due_date,
                    md.installment_paise, md.amount_paid_paise,
                    (md.installment_paise - md.amount_paid_paise) as balance_paise, md.status,
                    c.id as customer_id, c.full_name as customer_name, c.customer_code, c.mobile as customer_mobile
             FROM member_dues md
             JOIN bid_members bm ON bm.id = md.bid_member_id
             JOIN bid_group bg ON bg.id = md.bid_group_id
             JOIN bid_scheme bs ON bs.id = bg.scheme_id
             JOIN customers c ON c.id = md.customer_id
             WHERE md.status IN ('PENDING', 'PARTIALLY_PAID', 'OVERDUE', 'COMPANY_RESERVED')
               AND (md.installment_paise - md.amount_paid_paise) > 0
               ${customerId ? 'AND md.customer_id = ?' : ''}
             ORDER BY md.due_date ASC, md.month_number ASC`,
          )
          .all(...(customerId ? [customerId] : []));

  res.json({ dues: [...fixedRows, ...bidRows] });
});

paymentRouter.post(
  '/',
  requireAuth,
  requirePermission('payments.record'),
  (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      chitCategory: z.enum(['FIXED', 'BID']),
      dueId: z.number().int().positive(),
      amountPaise: z.number().int().positive(),
      paymentMethod: z.enum(['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER']),
      paymentStatus: z.enum(['COMPLETED', 'PENDING_VERIFICATION']).default('COMPLETED'),
      paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      transactionRef: z.string().max(120).optional().nullable(),
      notes: z.string().max(500).optional().nullable(),
      idempotencyKey: z.string().max(120).optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid payment payload', issues: parsed.error.issues });
      return;
    }

    const d = parsed.data;

    // Prevent accidental duplicate payment submission via idempotency key or identical transaction ref
    if (d.idempotencyKey) {
      const existingIdem = db
        .prepare('SELECT id, payment_code FROM payments WHERE idempotency_key = ?')
        .get(d.idempotencyKey) as { id: number; payment_code: string } | undefined;
      if (existingIdem) {
        res.status(409).json({
          error: `Duplicate submission prevented (already recorded as ${existingIdem.payment_code}).`,
        });
        return;
      }
    }

    if (d.transactionRef && d.transactionRef.trim()) {
      const dupRef = db
        .prepare(
          `SELECT payment_code FROM payments WHERE transaction_ref = ? AND payment_status != 'REVERSED'`,
        )
        .get(d.transactionRef.trim()) as { payment_code: string } | undefined;
      if (dupRef) {
        res.status(409).json({
          error: `Transaction reference "${d.transactionRef.trim()}" is already linked to ${dupRef.payment_code}.`,
        });
        return;
      }
    }

    try {
      const outcome = runInTransaction(() => {
        let customerId: number;
        let monthNumber: number;
        let groupName: string;
        let fixedCustomerId: number | null = null;
        let fixedDueId: number | null = null;
        let bidMemberId: number | null = null;
        let memberDueId: number | null = null;
        let remainingAfterPaise = 0;

        if (d.chitCategory === 'FIXED') {
          const due = db
            .prepare(
              `SELECT fd.*, fg.group_name
               FROM fixed_dues fd
               JOIN fixed_customers fc ON fc.id = fd.fixed_customer_id
               JOIN fixed_groups fg ON fg.id = fc.group_id
               WHERE fd.id = ?`,
            )
            .get(d.dueId) as
            | {
                id: number;
                fixed_customer_id: number;
                customer_id: number;
                month_number: number;
                installment_paise: number;
                amount_paid_paise: number;
                status: string;
                group_name: string;
              }
            | undefined;

          if (!due) throw new Error('Fixed Chit due record not found.');
          const openBalance = due.installment_paise - due.amount_paid_paise;
          if (openBalance <= 0) throw new Error('This Fixed Chit month is already fully paid.');
          if (d.amountPaise > openBalance) {
            throw new Error(
              `Payment amount (₹${d.amountPaise / 100}) exceeds open balance (₹${openBalance / 100}).`,
            );
          }

          customerId = due.customer_id;
          monthNumber = due.month_number;
          groupName = due.group_name;
          fixedCustomerId = due.fixed_customer_id;
          fixedDueId = due.id;

          if (d.paymentStatus === 'COMPLETED') {
            const newPaid = due.amount_paid_paise + d.amountPaise;
            const newStatus = newPaid >= due.installment_paise ? 'PAID' : 'PARTIALLY_PAID';
            db.prepare(
              `UPDATE fixed_dues SET amount_paid_paise = ?, status = ?, updated_at = datetime('now') WHERE id = ?`,
            ).run(newPaid, newStatus, due.id);
          }

          const totalRemainingRow = db
            .prepare(
              `SELECT COALESCE(SUM(installment_paise - amount_paid_paise), 0) as rem
               FROM fixed_dues WHERE fixed_customer_id = ?`,
            )
            .get(due.fixed_customer_id) as { rem: number };
          remainingAfterPaise = totalRemainingRow.rem;
        } else {
          const due = db
            .prepare(
              `SELECT md.*, bg.group_name
               FROM member_dues md
               JOIN bid_group bg ON bg.id = md.bid_group_id
               WHERE md.id = ?`,
            )
            .get(d.dueId) as
            | {
                id: number;
                bid_member_id: number;
                customer_id: number;
                month_number: number;
                installment_paise: number;
                amount_paid_paise: number;
                status: string;
                group_name: string;
              }
            | undefined;

          if (!due) throw new Error('Bid Chit due record not found.');
          const openBalance = due.installment_paise - due.amount_paid_paise;
          if (openBalance <= 0) throw new Error('This Bid Chit month is already fully paid.');
          if (d.amountPaise > openBalance) {
            throw new Error(
              `Payment amount (₹${d.amountPaise / 100}) exceeds open balance (₹${openBalance / 100}).`,
            );
          }

          customerId = due.customer_id;
          monthNumber = due.month_number;
          groupName = due.group_name;
          bidMemberId = due.bid_member_id;
          memberDueId = due.id;

          if (d.paymentStatus === 'COMPLETED') {
            const newPaid = due.amount_paid_paise + d.amountPaise;
            const newStatus = newPaid >= due.installment_paise ? 'PAID' : 'PARTIALLY_PAID';
            db.prepare(
              `UPDATE member_dues SET amount_paid_paise = ?, status = ?, updated_at = datetime('now') WHERE id = ?`,
            ).run(newPaid, newStatus, due.id);
          }

          const totalRemainingRow = db
            .prepare(
              `SELECT COALESCE(SUM(installment_paise - amount_paid_paise), 0) as rem
               FROM member_dues WHERE bid_member_id = ?`,
            )
            .get(due.bid_member_id) as { rem: number };
          remainingAfterPaise = totalRemainingRow.rem;
        }

        const maxPayRow = db.prepare('SELECT COALESCE(MAX(id), 0) as maxId FROM payments').get() as {
          maxId: number;
        };
        const paymentCode = `PAY-${String(maxPayRow.maxId + 1).padStart(5, '0')}`;

        const insertPay = db
          .prepare(
            `INSERT INTO payments (
              payment_code, idempotency_key, customer_id, chit_category,
              fixed_customer_id, fixed_due_id, bid_member_id, member_due_id,
              month_number, amount_paise, payment_method, payment_status,
              payment_date, transaction_ref, notes, recorded_by, verified_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            paymentCode,
            d.idempotencyKey || null,
            customerId,
            d.chitCategory,
            fixedCustomerId,
            fixedDueId,
            bidMemberId,
            memberDueId,
            monthNumber,
            d.amountPaise,
            d.paymentMethod,
            d.paymentStatus,
            d.paymentDate,
            d.transactionRef ? d.transactionRef.trim() : null,
            d.notes ? d.notes.trim() : null,
            getActorUserId(req.user),
            d.paymentStatus === 'COMPLETED' ? getActorUserId(req.user) : null,
          );

        const paymentId = Number(insertPay.lastInsertRowid);

        let receipt: unknown = null;
        if (d.paymentStatus === 'COMPLETED') {
          receipt = createReceiptForPayment({
            paymentId,
            customerId,
            chitCategory: d.chitCategory,
            groupName,
            monthNumber,
            amountPaise: d.amountPaise,
            remainingOutstandingPaise: remainingAfterPaise,
            paymentMethod: d.paymentMethod,
            transactionRef: d.transactionRef ? d.transactionRef.trim() : null,
            issuedDate: d.paymentDate,
            issuedBy: getActorUserId(req.user),
          });

          const customerRow = db
            .prepare('SELECT full_name FROM customers WHERE id = ?')
            .get(customerId) as { full_name: string };

          db.prepare(
            `INSERT INTO notifications (type, title, message, severity, related_entity_type, related_entity_id)
             VALUES ('PAYMENT_CONFIRMATION', ?, ?, 'SUCCESS', 'payments', ?)`,
          ).run(
            `Payment Received (${paymentCode})`,
            `${customerRow.full_name} paid ₹${(d.amountPaise / 100).toLocaleString('en-IN')} for ${groupName} (Month ${monthNumber}).`,
            paymentId,
          );
        }

        return { paymentId, receipt };
      });

      const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(outcome.paymentId);
      recordAuditLog({
        user: req.user,
        action: 'PAYMENT_RECORDED',
        entityType: 'payments',
        entityId: outcome.paymentId,
        details: {
          chitCategory: d.chitCategory,
          dueId: d.dueId,
          amountPaise: d.amountPaise,
          paymentMethod: d.paymentMethod,
          paymentStatus: d.paymentStatus,
        },
        ipAddress: req.ip,
      });

      res.status(201).json({ payment, receipt: outcome.receipt });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to record payment' });
    }
  },
);

function createReceiptForPayment(params: {
  paymentId: number;
  customerId: number;
  chitCategory: 'FIXED' | 'BID';
  groupName: string;
  monthNumber: number;
  amountPaise: number;
  remainingOutstandingPaise: number;
  paymentMethod: string;
  transactionRef: string | null;
  issuedDate: string;
  issuedBy: number | null;
}) {
  const settings = db
    .prepare('SELECT receipt_prefix, company_name, address, phone, email, receipt_footer_note FROM company_settings LIMIT 1')
    .get() as {
    receipt_prefix: string;
    company_name: string;
    address: string;
    phone: string;
    email: string;
    receipt_footer_note: string;
  };
  const customer = db
    .prepare('SELECT customer_code, full_name, mobile, address FROM customers WHERE id = ?')
    .get(params.customerId) as {
    customer_code: string;
    full_name: string;
    mobile: string;
    address: string;
  };

  const maxRow = db.prepare('SELECT COALESCE(MAX(id), 0) as maxId FROM receipts').get() as {
    maxId: number;
  };
  const prefix = settings?.receipt_prefix || 'RCP';
  const year = params.issuedDate.slice(0, 4);
  const receiptNumber = `${prefix}-${year}-${String(maxRow.maxId + 1).padStart(5, '0')}`;

  const snapshot = {
    company: settings,
    customer,
    chitCategory: params.chitCategory,
    groupName: params.groupName,
    monthNumber: params.monthNumber,
    amountPaise: params.amountPaise,
    remainingOutstandingPaise: params.remainingOutstandingPaise,
    paymentMethod: params.paymentMethod,
    transactionRef: params.transactionRef,
    issuedDate: params.issuedDate,
  };

  const resInsert = db
    .prepare(
      `INSERT INTO receipts (
        receipt_number, payment_id, customer_id, chit_category, group_name, month_number,
        amount_paise, remaining_outstanding_paise, payment_method, transaction_ref,
        issued_date, issued_by, snapshot_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      receiptNumber,
      params.paymentId,
      params.customerId,
      params.chitCategory,
      params.groupName,
      params.monthNumber,
      params.amountPaise,
      params.remainingOutstandingPaise,
      params.paymentMethod,
      params.transactionRef,
      params.issuedDate,
      params.issuedBy,
      JSON.stringify(snapshot),
    );

  return db.prepare('SELECT * FROM receipts WHERE id = ?').get(Number(resInsert.lastInsertRowid));
}

paymentRouter.patch(
  '/:id/verify',
  requireAuth,
  requirePermission('payments.verify'),
  (req: AuthenticatedRequest, res) => {
    const paymentId = Number(req.params.id);
    const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as
      | {
          id: number;
          customer_id: number;
          chit_category: 'FIXED' | 'BID';
          fixed_customer_id: number | null;
          fixed_due_id: number | null;
          bid_member_id: number | null;
          member_due_id: number | null;
          month_number: number;
          amount_paise: number;
          payment_method: string;
          payment_status: string;
          payment_date: string;
          transaction_ref: string | null;
        }
      | undefined;

    if (!payment) {
      res.status(404).json({ error: 'Payment not found' });
      return;
    }
    if (payment.payment_status !== 'PENDING_VERIFICATION') {
      res.status(400).json({ error: 'Only pending-verification payments can be verified.' });
      return;
    }

    try {
      const receipt = runInTransaction(() => {
        let groupName = '';
        let remainingAfterPaise = 0;

        if (payment.chit_category === 'FIXED' && payment.fixed_due_id) {
          const due = db
            .prepare(
              `SELECT fd.*, fg.group_name FROM fixed_dues fd
               JOIN fixed_customers fc ON fc.id = fd.fixed_customer_id
               JOIN fixed_groups fg ON fg.id = fc.group_id
               WHERE fd.id = ?`,
            )
            .get(payment.fixed_due_id) as {
            id: number;
            fixed_customer_id: number;
            installment_paise: number;
            amount_paid_paise: number;
            group_name: string;
          };
          const openBal = due.installment_paise - due.amount_paid_paise;
          if (payment.amount_paise > openBal) {
            throw new Error('Payment exceeds remaining open balance on this due.');
          }
          const newPaid = due.amount_paid_paise + payment.amount_paise;
          db.prepare(
            `UPDATE fixed_dues SET amount_paid_paise = ?, status = ?, updated_at = datetime('now') WHERE id = ?`,
          ).run(newPaid, newPaid >= due.installment_paise ? 'PAID' : 'PARTIALLY_PAID', due.id);
          groupName = due.group_name;
          remainingAfterPaise = (
            db
              .prepare(
                `SELECT COALESCE(SUM(installment_paise - amount_paid_paise), 0) as rem FROM fixed_dues WHERE fixed_customer_id = ?`,
              )
              .get(due.fixed_customer_id) as { rem: number }
          ).rem;
        } else if (payment.chit_category === 'BID' && payment.member_due_id) {
          const due = db
            .prepare(
              `SELECT md.*, bg.group_name FROM member_dues md
               JOIN bid_group bg ON bg.id = md.bid_group_id
               WHERE md.id = ?`,
            )
            .get(payment.member_due_id) as {
            id: number;
            bid_member_id: number;
            installment_paise: number;
            amount_paid_paise: number;
            group_name: string;
          };
          const openBal = due.installment_paise - due.amount_paid_paise;
          if (payment.amount_paise > openBal) {
            throw new Error('Payment exceeds remaining open balance on this due.');
          }
          const newPaid = due.amount_paid_paise + payment.amount_paise;
          db.prepare(
            `UPDATE member_dues SET amount_paid_paise = ?, status = ?, updated_at = datetime('now') WHERE id = ?`,
          ).run(newPaid, newPaid >= due.installment_paise ? 'PAID' : 'PARTIALLY_PAID', due.id);
          groupName = due.group_name;
          remainingAfterPaise = (
            db
              .prepare(
                `SELECT COALESCE(SUM(installment_paise - amount_paid_paise), 0) as rem FROM member_dues WHERE bid_member_id = ?`,
              )
              .get(due.bid_member_id) as { rem: number }
          ).rem;
        }

        db.prepare(
          `UPDATE payments SET payment_status = 'COMPLETED', verified_by = ?, updated_at = datetime('now') WHERE id = ?`,
        ).run(getActorUserId(req.user), payment.id);

        return createReceiptForPayment({
          paymentId: payment.id,
          customerId: payment.customer_id,
          chitCategory: payment.chit_category,
          groupName,
          monthNumber: payment.month_number,
          amountPaise: payment.amount_paise,
          remainingOutstandingPaise: remainingAfterPaise,
          paymentMethod: payment.payment_method,
          transactionRef: payment.transaction_ref,
          issuedDate: payment.payment_date,
          issuedBy: getActorUserId(req.user),
        });
      });

      recordAuditLog({
        user: req.user,
        action: 'PAYMENT_VERIFIED',
        entityType: 'payments',
        entityId: paymentId,
        ipAddress: req.ip,
      });

      res.json({ ok: true, receipt });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Verification failed' });
    }
  },
);

paymentRouter.post(
  '/:id/reverse',
  requireAuth,
  requirePermission('payments.reverse'),
  (req: AuthenticatedRequest, res) => {
    const paymentId = Number(req.params.id);
    const schema = z.object({ reason: z.string().min(5).max(500) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Reversal reason (minimum 5 characters) is required.' });
      return;
    }

    const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId) as
      | {
          id: number;
          chit_category: 'FIXED' | 'BID';
          fixed_due_id: number | null;
          member_due_id: number | null;
          amount_paise: number;
          payment_status: string;
        }
      | undefined;

    if (!payment) {
      res.status(404).json({ error: 'Payment not found' });
      return;
    }
    if (payment.payment_status === 'REVERSED') {
      res.status(400).json({ error: 'Payment has already been reversed.' });
      return;
    }

    runInTransaction(() => {
      if (payment.payment_status === 'COMPLETED') {
        if (payment.chit_category === 'FIXED' && payment.fixed_due_id) {
          const due = db
            .prepare('SELECT amount_paid_paise FROM fixed_dues WHERE id = ?')
            .get(payment.fixed_due_id) as { amount_paid_paise: number };
          const restoredPaid = Math.max(0, due.amount_paid_paise - payment.amount_paise);
          db.prepare(
            `UPDATE fixed_dues SET amount_paid_paise = ?, status = ?, updated_at = datetime('now') WHERE id = ?`,
          ).run(restoredPaid, restoredPaid > 0 ? 'PARTIALLY_PAID' : 'PENDING', payment.fixed_due_id);
        } else if (payment.chit_category === 'BID' && payment.member_due_id) {
          const due = db
            .prepare('SELECT amount_paid_paise FROM member_dues WHERE id = ?')
            .get(payment.member_due_id) as { amount_paid_paise: number };
          const restoredPaid = Math.max(0, due.amount_paid_paise - payment.amount_paise);
          db.prepare(
            `UPDATE member_dues SET amount_paid_paise = ?, status = ?, updated_at = datetime('now') WHERE id = ?`,
          ).run(restoredPaid, restoredPaid > 0 ? 'PARTIALLY_PAID' : 'PENDING', payment.member_due_id);
        }
      }

      db.prepare(
        `UPDATE payments SET payment_status = 'REVERSED', reversal_reason = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(parsed.data.reason.trim(), payment.id);
    });

    recordAuditLog({
      user: req.user,
      action: 'PAYMENT_REVERSED',
      entityType: 'payments',
      entityId: paymentId,
      details: { reason: parsed.data.reason.trim(), amountPaise: payment.amount_paise },
      ipAddress: req.ip,
    });

    res.json({ ok: true });
  },
);

paymentRouter.get('/receipts', requireAuth, requirePermission('receipts.view'), (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  let where = 'WHERE 1=1';
  const params: string[] = [];

  if (search) {
    where += ` AND (LOWER(r.receipt_number) LIKE ? OR LOWER(c.full_name) LIKE ? OR LOWER(c.customer_code) LIKE ? OR LOWER(r.group_name) LIKE ?)`;
    const pat = `%${search}%`;
    params.push(pat, pat, pat, pat);
  }

  const receipts = db
    .prepare(
      `SELECT r.*, c.full_name as customer_name, c.customer_code, c.mobile as customer_mobile,
              p.payment_code, p.payment_status
       FROM receipts r
       JOIN customers c ON c.id = r.customer_id
       JOIN payments p ON p.id = r.payment_id
       ${where}
       ORDER BY r.id DESC`,
    )
    .all(...params);

  res.json({ receipts });
});

paymentRouter.get('/receipts/:id', requireAuth, requirePermission('receipts.view'), (req, res) => {
  const id = Number(req.params.id);
  const receipt = db
    .prepare(
      `SELECT r.*, c.full_name as customer_name, c.customer_code, c.mobile as customer_mobile, c.address as customer_address,
              p.payment_code, p.payment_status
       FROM receipts r
       JOIN customers c ON c.id = r.customer_id
       JOIN payments p ON p.id = r.payment_id
       WHERE r.id = ?`,
    )
    .get(id);

  if (!receipt) {
    res.status(404).json({ error: 'Receipt not found' });
    return;
  }

  const company = db.prepare('SELECT * FROM company_settings LIMIT 1').get();
  res.json({ receipt, company });
});
