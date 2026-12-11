import { Router } from 'express';
import { z } from 'zod';
import { db, runInTransaction } from '../db/database';
import {
  addMonthsIsoDate,
  generateFixedRegistrationPreview,
  validateSeriesMultiplierConsistency,
} from '../../shared/fixedChitEngine';
import type { FixedScheduleRow, FixedSeriesCode } from '../../shared/types';
import {
  getActorUserId,
  recordAuditLog,
  requireAuth,
  requirePermission,
  type AuthenticatedRequest,
} from '../security/auth';

export const fixedChitRouter = Router();

function loadScheduleFromDb(): FixedScheduleRow[] {
  const rows = db
    .prepare(
      `SELECT id, series_code, month_number, before_amount_paise, after_amount_paise
       FROM fixed_schedule ORDER BY series_code ASC, month_number ASC`,
    )
    .all() as Array<{
    id: number;
    series_code: FixedSeriesCode;
    month_number: number;
    before_amount_paise: number;
    after_amount_paise: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    seriesCode: r.series_code,
    monthNumber: r.month_number,
    beforeAmountPaise: r.before_amount_paise,
    afterAmountPaise: r.after_amount_paise,
  }));
}

fixedChitRouter.get('/series', requireAuth, requirePermission('fixed_chit.view'), (_req, res) => {
  const series = db.prepare('SELECT * FROM fixed_series ORDER BY multiplier_from_a ASC').all();
  const schedule = loadScheduleFromDb();
  const consistency = validateSeriesMultiplierConsistency(schedule);
  res.json({ series, schedule, consistency });
});

fixedChitRouter.get('/groups', requireAuth, requirePermission('fixed_chit.view'), (_req, res) => {
  const groups = db
    .prepare(
      `SELECT fg.*, fs.name as series_name, fs.chit_value_paise, fs.payout_paise, fs.company_cut_paise,
              (SELECT COUNT(*) FROM fixed_customers fc WHERE fc.group_id = fg.id AND fc.membership_status != 'CANCELLED') as member_count,
              (SELECT GROUP_CONCAT(fc.withdrawal_month) FROM fixed_customers fc WHERE fc.group_id = fg.id AND fc.membership_status != 'CANCELLED') as taken_months_csv
       FROM fixed_groups fg
       JOIN fixed_series fs ON fs.series_code = fg.series_code
       ORDER BY fg.id DESC`,
    )
    .all();

  res.json({ groups });
});

fixedChitRouter.post(
  '/groups',
  requireAuth,
  requirePermission('fixed_chit.manage'),
  (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      groupName: z.string().min(2).max(150),
      seriesCode: z.enum(['A', 'B', 'C', 'D']),
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      enforceUniqueWithdrawalMonth: z.boolean().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Fixed Chit group details', issues: parsed.error.issues });
      return;
    }

    const d = parsed.data;
    const countRow = db.prepare('SELECT COALESCE(MAX(id), 0) as maxId FROM fixed_groups').get() as {
      maxId: number;
    };
    const groupCode = `FX-${d.seriesCode}-${String(countRow.maxId + 1).padStart(3, '0')}`;

    const result = db
      .prepare(
        `INSERT INTO fixed_groups (group_code, group_name, series_code, start_date, enforce_unique_withdrawal_month)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(groupCode, d.groupName.trim(), d.seriesCode, d.startDate, d.enforceUniqueWithdrawalMonth ? 1 : 0);

    const createdId = Number(result.lastInsertRowid);
    const created = db.prepare('SELECT * FROM fixed_groups WHERE id = ?').get(createdId);

    recordAuditLog({
      user: req.user,
      action: 'FIXED_GROUP_CREATED',
      entityType: 'fixed_groups',
      entityId: createdId,
      details: { groupCode, seriesCode: d.seriesCode, groupName: d.groupName.trim() },
      ipAddress: req.ip,
    });

    res.status(201).json({ group: created });
  },
);

fixedChitRouter.get('/preview', requireAuth, requirePermission('fixed_chit.view'), (req, res) => {
  const seriesCode = String(req.query.seriesCode || 'A') as FixedSeriesCode;
  const withdrawalMonth = Number(req.query.withdrawalMonth || 7);
  const startDate = String(req.query.startDate || new Date().toISOString().slice(0, 10));

  try {
    const scheduleDb = loadScheduleFromDb();
    const preview = generateFixedRegistrationPreview(seriesCode, withdrawalMonth, scheduleDb);
    const datedSchedule = preview.schedule.map((row) => ({
      ...row,
      dueDate: addMonthsIsoDate(startDate, row.monthNumber - 1),
    }));
    res.json({ preview: { ...preview, schedule: datedSchedule } });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Preview calculation failed' });
  }
});

fixedChitRouter.get('/memberships', requireAuth, requirePermission('fixed_chit.view'), (req, res) => {
  const groupId = req.query.groupId ? Number(req.query.groupId) : null;
  const seriesCode = req.query.seriesCode ? String(req.query.seriesCode) : null;

  let where = 'WHERE 1=1';
  const params: (string | number)[] = [];
  if (groupId) {
    where += ' AND fc.group_id = ?';
    params.push(groupId);
  }
  if (seriesCode && seriesCode !== 'ALL') {
    where += ' AND fc.series_code = ?';
    params.push(seriesCode);
  }

  const memberships = db
    .prepare(
      `SELECT fc.*, c.full_name as customer_name, c.customer_code, c.mobile as customer_mobile,
              fg.group_name, fg.group_code, fs.chit_value_paise,
              COALESCE((SELECT SUM(fd.amount_paid_paise) FROM fixed_dues fd WHERE fd.fixed_customer_id = fc.id), 0) as total_paid_paise,
              COALESCE((SELECT SUM(fd.installment_paise - fd.amount_paid_paise) FROM fixed_dues fd WHERE fd.fixed_customer_id = fc.id), 0) as remaining_paise
       FROM fixed_customers fc
       JOIN customers c ON c.id = fc.customer_id
       JOIN fixed_groups fg ON fg.id = fc.group_id
       JOIN fixed_series fs ON fs.series_code = fc.series_code
       ${where}
       ORDER BY fc.id DESC`,
    )
    .all(...params);

  res.json({ memberships });
});

fixedChitRouter.post(
  '/memberships',
  requireAuth,
  requirePermission('fixed_chit.manage'),
  (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      customerId: z.number().int().positive(),
      groupId: z.number().int().positive(),
      withdrawalMonth: z.number().int().min(2).max(20),
      registrationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid registration fields', issues: parsed.error.issues });
      return;
    }

    const d = parsed.data;
    const customer = db.prepare('SELECT id, full_name, status, kyc_status FROM customers WHERE id = ?').get(d.customerId) as
      | { id: number; full_name: string; status: string; kyc_status: string }
      | undefined;
    if (!customer) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }
    if (customer.status === 'BLACKLISTED' || customer.status === 'CLOSED') {
      res.status(400).json({ error: `Cannot register customer with status ${customer.status}.` });
      return;
    }
    const kycPolicy = db
      .prepare('SELECT kyc_require_before_chit_enrollment FROM company_settings LIMIT 1')
      .get() as { kyc_require_before_chit_enrollment?: number } | undefined;
    if (kycPolicy?.kyc_require_before_chit_enrollment && customer.kyc_status !== 'VERIFIED') {
      res.status(403).json({
        error: `KYC verification is required before chit enrollment (current KYC status: ${customer.kyc_status}).`,
      });
      return;
    }

    const group = db
      .prepare('SELECT * FROM fixed_groups WHERE id = ?')
      .get(d.groupId) as
      | {
          id: number;
          group_code: string;
          group_name: string;
          series_code: FixedSeriesCode;
          start_date: string;
          enforce_unique_withdrawal_month: number;
          status: string;
        }
      | undefined;

    if (!group) {
      res.status(404).json({ error: 'Fixed Chit group not found' });
      return;
    }
    if (group.status !== 'ACTIVE') {
      res.status(400).json({ error: 'Fixed Chit group is not active.' });
      return;
    }

    if (group.enforce_unique_withdrawal_month) {
      const slotTaken = db
        .prepare(
          `SELECT fc.id, c.full_name FROM fixed_customers fc
           JOIN customers c ON c.id = fc.customer_id
           WHERE fc.group_id = ? AND fc.withdrawal_month = ? AND fc.membership_status != 'CANCELLED'`,
        )
        .get(group.id, d.withdrawalMonth) as { id: number; full_name: string } | undefined;

      if (slotTaken) {
        res.status(409).json({
          error: `Withdrawal Month ${d.withdrawalMonth} is already allocated to ${slotTaken.full_name} in ${group.group_name}.`,
        });
        return;
      }
    }

    const scheduleDb = loadScheduleFromDb();
    const preview = generateFixedRegistrationPreview(group.series_code, d.withdrawalMonth, scheduleDb);

    const createdId = runInTransaction(() => {
      const maxRow = db.prepare('SELECT COALESCE(MAX(id), 0) as maxId FROM fixed_customers').get() as {
        maxId: number;
      };
      const membershipCode = `FXM-${group.series_code}-${String(maxRow.maxId + 1).padStart(4, '0')}`;

      const insertFc = db
        .prepare(
          `INSERT INTO fixed_customers (
            membership_code, customer_id, group_id, series_code, withdrawal_month,
            registration_date, payout_amount_paise, total_payable_paise, payout_status, membership_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 'ACTIVE')`,
        )
        .run(
          membershipCode,
          customer.id,
          group.id,
          group.series_code,
          d.withdrawalMonth,
          d.registrationDate,
          preview.payoutPaise,
          preview.totalPayablePaise,
        );

      const fcId = Number(insertFc.lastInsertRowid);
      const insertDue = db.prepare(`
        INSERT INTO fixed_dues (
          fixed_customer_id, customer_id, series_code, month_number, due_date,
          installment_type, installment_paise, amount_paid_paise, status, is_withdrawal_month
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'PENDING', ?)
      `);

      for (const row of preview.schedule) {
        const dueDate = addMonthsIsoDate(group.start_date, row.monthNumber - 1);
        insertDue.run(
          fcId,
          customer.id,
          group.series_code,
          row.monthNumber,
          dueDate,
          row.installmentType,
          row.installmentPaise,
          row.isWithdrawalMonth ? 1 : 0,
        );
      }

      return fcId;
    });

    const created = db.prepare('SELECT * FROM fixed_customers WHERE id = ?').get(createdId);

    recordAuditLog({
      user: req.user,
      action: 'FIXED_MEMBER_REGISTERED',
      entityType: 'fixed_customers',
      entityId: createdId,
      details: {
        customerId: customer.id,
        customerName: customer.full_name,
        groupId: group.id,
        seriesCode: group.series_code,
        withdrawalMonth: d.withdrawalMonth,
        totalPayablePaise: preview.totalPayablePaise,
      },
      ipAddress: req.ip,
    });

    res.status(201).json({ membership: created });
  },
);

fixedChitRouter.get('/memberships/:id', requireAuth, requirePermission('fixed_chit.view'), (req, res) => {
  const id = Number(req.params.id);
  const membership = db
    .prepare(
      `SELECT fc.*, c.full_name as customer_name, c.customer_code, c.mobile as customer_mobile,
              fg.group_name, fg.group_code, fs.chit_value_paise, fs.company_cut_paise,
              COALESCE((SELECT SUM(fd.amount_paid_paise) FROM fixed_dues fd WHERE fd.fixed_customer_id = fc.id), 0) as total_paid_paise,
              COALESCE((SELECT SUM(fd.installment_paise - fd.amount_paid_paise) FROM fixed_dues fd WHERE fd.fixed_customer_id = fc.id), 0) as remaining_paise
       FROM fixed_customers fc
       JOIN customers c ON c.id = fc.customer_id
       JOIN fixed_groups fg ON fg.id = fc.group_id
       JOIN fixed_series fs ON fs.series_code = fc.series_code
       WHERE fc.id = ?`,
    )
    .get(id);

  if (!membership) {
    res.status(404).json({ error: 'Fixed Chit membership not found' });
    return;
  }

  const dues = db
    .prepare(
      `SELECT fd.*, (fd.installment_paise - fd.amount_paid_paise) as balance_paise
       FROM fixed_dues fd
       WHERE fd.fixed_customer_id = ?
       ORDER BY fd.month_number ASC`,
    )
    .all(id);

  const payout = db.prepare('SELECT * FROM payouts WHERE fixed_customer_id = ?').get(id);

  res.json({ membership, dues, payout });
});

fixedChitRouter.post(
  '/memberships/:id/payout',
  requireAuth,
  requirePermission('payouts.manage'),
  (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const schema = z.object({
      payoutDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      paymentMethod: z.enum(['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE', 'OTHER']),
      transactionRef: z.string().max(120).optional().nullable(),
      notes: z.string().max(500).optional().nullable(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid payout payload', issues: parsed.error.issues });
      return;
    }

    const membership = db.prepare('SELECT * FROM fixed_customers WHERE id = ?').get(id) as
      | {
          id: number;
          customer_id: number;
          withdrawal_month: number;
          payout_amount_paise: number;
          payout_status: string;
        }
      | undefined;

    if (!membership) {
      res.status(404).json({ error: 'Fixed Chit membership not found' });
      return;
    }
    if (membership.payout_status === 'PAID') {
      res.status(409).json({ error: 'Payout has already been disbursed for this membership.' });
      return;
    }
    const kycPayoutPolicy = db
      .prepare('SELECT kyc_require_before_payout FROM company_settings LIMIT 1')
      .get() as { kyc_require_before_payout?: number } | undefined;
    if (kycPayoutPolicy?.kyc_require_before_payout) {
      const custKyc = db.prepare('SELECT kyc_status FROM customers WHERE id = ?').get(membership.customer_id) as { kyc_status: string };
      if (custKyc.kyc_status !== 'VERIFIED') {
        res.status(403).json({
          error: `Customer KYC must be VERIFIED before payout disbursement (current: ${custKyc.kyc_status}).`,
        });
        return;
      }
    }

    const d = parsed.data;
    const payoutId = runInTransaction(() => {
      const existingPayout = db
        .prepare('SELECT id FROM payouts WHERE fixed_customer_id = ?')
        .get(id);
      if (existingPayout) {
        throw new Error('Duplicate payout prevented.');
      }

      const maxRow = db.prepare('SELECT COALESCE(MAX(id), 0) as maxId FROM payouts').get() as {
        maxId: number;
      };
      const payoutCode = `PAYOUT-FX-${String(maxRow.maxId + 1).padStart(5, '0')}`;

      const insert = db
        .prepare(
          `INSERT INTO payouts (
            payout_code, chit_category, customer_id, fixed_customer_id, month_number,
            payout_amount_paise, payout_date, payment_method, transaction_ref, status, notes, recorded_by
          ) VALUES (?, 'FIXED', ?, ?, ?, ?, ?, ?, ?, 'PAID', ?, ?)`,
        )
        .run(
          payoutCode,
          membership.customer_id,
          membership.id,
          membership.withdrawal_month,
          membership.payout_amount_paise,
          d.payoutDate,
          d.paymentMethod,
          d.transactionRef || null,
          d.notes || null,
          getActorUserId(req.user),
        );

      db.prepare(
        `UPDATE fixed_customers
         SET payout_status = 'PAID', payout_paid_date = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(d.payoutDate, membership.id);

      db.prepare(
        `INSERT INTO notifications (type, title, message, severity, related_entity_type, related_entity_id)
         VALUES ('PAYOUT_REMINDER', ?, ?, 'SUCCESS', 'payouts', ?)`,
      ).run(
        `Fixed Chit Payout Completed (${payoutCode})`,
        `Disbursed ₹${(membership.payout_amount_paise / 100).toLocaleString('en-IN')} for Month ${membership.withdrawal_month}.`,
        Number(insert.lastInsertRowid),
      );

      return Number(insert.lastInsertRowid);
    });

    recordAuditLog({
      user: req.user,
      action: 'FIXED_PAYOUT_DISBURSED',
      entityType: 'payouts',
      entityId: payoutId,
      details: {
        fixedCustomerId: id,
        customerId: membership.customer_id,
        payoutAmountPaise: membership.payout_amount_paise,
        withdrawalMonth: membership.withdrawal_month,
      },
      ipAddress: req.ip,
    });

    const payout = db.prepare('SELECT * FROM payouts WHERE id = ?').get(payoutId);
    res.status(201).json({ payout });
  },
);
