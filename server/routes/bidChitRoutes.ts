import { Router } from 'express';
import { z } from 'zod';
import { db, runInTransaction } from '../db/database';
import { calculateBidMonth } from '../../shared/bidChitEngine';
import { addMonthsIsoDate } from '../../shared/fixedChitEngine';
import type { RoundingPolicy } from '../../shared/money';
import type { BidMethod, BidScheme, BidStandardScheduleRow } from '../../shared/types';
import {
  getActorUserId,
  recordAuditLog,
  requireAuth,
  requirePermission,
  type AuthenticatedRequest,
} from '../security/auth';

export const bidChitRouter = Router();

function loadBidSchemeById(schemeId: number): BidScheme {
  const row = db.prepare('SELECT * FROM bid_scheme WHERE id = ?').get(schemeId) as
    | {
        id: number;
        scheme_code: string;
        name: string;
        chit_value_paise: number;
        duration_months: number;
        base_installment_paise: number;
        bid_method: BidMethod;
        commission_bps: number;
        reserved_months_json: string;
      }
    | undefined;
  if (!row) throw new Error('Bid scheme not found');
  return {
    id: row.id,
    schemeCode: row.scheme_code,
    name: row.name,
    chitValuePaise: row.chit_value_paise,
    durationMonths: row.duration_months,
    baseInstallmentPaise: row.base_installment_paise,
    bidMethod: row.bid_method,
    commissionBps: row.commission_bps,
    reservedMonths: JSON.parse(row.reserved_months_json) as number[],
  };
}

function loadStandardSchedule(schemeId: number): BidStandardScheduleRow[] {
  const rows = db
    .prepare(
      `SELECT month_number, standard_bid_paise, is_reserved, notes
       FROM bid_standard_schedule
       WHERE scheme_id = ?
       ORDER BY month_number ASC`,
    )
    .all(schemeId) as Array<{
    month_number: number;
    standard_bid_paise: number | null;
    is_reserved: number;
    notes: string | null;
  }>;

  return rows.map((r) => ({
    monthNumber: r.month_number,
    standardBidPaise: r.standard_bid_paise,
    isReserved: Boolean(r.is_reserved),
    notes: r.notes,
  }));
}

bidChitRouter.get('/schemes', requireAuth, requirePermission('bid_chit.view'), (_req, res) => {
  const schemes = db.prepare('SELECT * FROM bid_scheme ORDER BY chit_value_paise ASC').all();
  const bid1L = db.prepare(`SELECT id FROM bid_scheme WHERE scheme_code = 'BID_1L'`).get() as
    | { id: number }
    | undefined;
  const standardSchedule = bid1L ? loadStandardSchedule(bid1L.id) : [];
  res.json({ schemes, standardSchedule });
});

bidChitRouter.get('/groups', requireAuth, requirePermission('bid_chit.view'), (_req, res) => {
  const groups = db
    .prepare(
      `SELECT bg.*, bs.scheme_code, bs.name as scheme_name, bs.chit_value_paise,
              bs.duration_months, bs.base_installment_paise, bs.bid_method, bs.commission_bps,
              (SELECT COUNT(*) FROM bid_members bm WHERE bm.bid_group_id = bg.id AND bm.status = 'ACTIVE') as enrolled_members,
              (SELECT COUNT(*) FROM bid_month bmo WHERE bmo.bid_group_id = bg.id AND bmo.status = 'FINALIZED') as finalized_months
       FROM bid_group bg
       JOIN bid_scheme bs ON bs.id = bg.scheme_id
       ORDER BY bg.id DESC`,
    )
    .all();

  res.json({ groups });
});

bidChitRouter.post(
  '/groups',
  requireAuth,
  requirePermission('bid_chit.manage'),
  (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      groupName: z.string().min(2).max(150),
      schemeId: z.number().int().positive(),
      memberCount: z.number().int().min(2).max(100),
      roundingPolicy: z.enum(['FLOOR', 'ROUND_HALF_UP', 'CEIL']).default('FLOOR'),
      winnerReceivesDividend: z.boolean().default(true),
      allowDuplicateWinners: z.boolean().default(false),
      maxBidBps: z.number().int().min(300).max(9000).default(4500),
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid Bid Chit group configuration', issues: parsed.error.issues });
      return;
    }

    const d = parsed.data;
    const scheme = loadBidSchemeById(d.schemeId);

    const groupId = runInTransaction(() => {
      const maxRow = db.prepare('SELECT COALESCE(MAX(id), 0) as maxId FROM bid_group').get() as {
        maxId: number;
      };
      const groupCode = `BD-${scheme.schemeCode.replace('BID_', '')}-${String(maxRow.maxId + 1).padStart(3, '0')}`;

      const insert = db
        .prepare(
          `INSERT INTO bid_group (
            group_code, group_name, scheme_id, member_count, rounding_policy,
            winner_receives_dividend, allow_duplicate_winners, max_bid_bps, start_date
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          groupCode,
          d.groupName.trim(),
          scheme.id,
          d.memberCount,
          d.roundingPolicy,
          d.winnerReceivesDividend ? 1 : 0,
          d.allowDuplicateWinners ? 1 : 0,
          d.maxBidBps,
          d.startDate,
        );

      const newGroupId = Number(insert.lastInsertRowid);

      // Initialize all monthly slots (1..duration) as PENDING (marking Month 2 and Final as is_reserved = 1)
      const insertMonth = db.prepare(`
        INSERT INTO bid_month (
          bid_group_id, month_number, due_date, is_reserved, installment_paise, status
        ) VALUES (?, ?, ?, ?, ?, 'PENDING')
      `);

      for (let m = 1; m <= scheme.durationMonths; m += 1) {
        const isReserved = m === 2 || m === scheme.durationMonths;
        const dueDate = addMonthsIsoDate(d.startDate, m - 1);
        insertMonth.run(newGroupId, m, dueDate, isReserved ? 1 : 0, scheme.baseInstallmentPaise);
      }

      return newGroupId;
    });

    const created = db.prepare('SELECT * FROM bid_group WHERE id = ?').get(groupId);
    recordAuditLog({
      user: req.user,
      action: 'BID_GROUP_CREATED',
      entityType: 'bid_group',
      entityId: groupId,
      details: { groupName: d.groupName.trim(), schemeCode: scheme.schemeCode, memberCount: d.memberCount },
      ipAddress: req.ip,
    });

    res.status(201).json({ group: created });
  },
);

bidChitRouter.get('/groups/:id', requireAuth, requirePermission('bid_chit.view'), (req, res) => {
  const id = Number(req.params.id);
  const group = db
    .prepare(
      `SELECT bg.*, bs.scheme_code, bs.name as scheme_name, bs.chit_value_paise,
              bs.duration_months, bs.base_installment_paise, bs.bid_method, bs.commission_bps
       FROM bid_group bg
       JOIN bid_scheme bs ON bs.id = bg.scheme_id
       WHERE bg.id = ?`,
    )
    .get(id);

  if (!group) {
    res.status(404).json({ error: 'Bid Chit group not found' });
    return;
  }

  const members = db
    .prepare(
      `SELECT bm.*, c.full_name as customer_name, c.customer_code, c.mobile as customer_mobile,
              COALESCE((SELECT SUM(md.amount_paid_paise) FROM member_dues md WHERE md.bid_member_id = bm.id), 0) as total_paid_paise,
              COALESCE((SELECT SUM(md.installment_paise - md.amount_paid_paise) FROM member_dues md WHERE md.bid_member_id = bm.id AND md.status != 'PAID'), 0) as outstanding_paise
       FROM bid_members bm
       JOIN customers c ON c.id = bm.customer_id
       WHERE bm.bid_group_id = ?
       ORDER BY bm.slot_number ASC`,
    )
    .all(id);

  const months = db
    .prepare(
      `SELECT bmo.*, c.full_name as winner_customer_name, c.customer_code as winner_customer_code,
              po.id as payout_record_id, po.payout_code, po.payout_date, po.status as payout_record_status
       FROM bid_month bmo
       LEFT JOIN customers c ON c.id = bmo.winner_customer_id
       LEFT JOIN payouts po ON po.bid_month_id = bmo.id
       WHERE bmo.bid_group_id = ?
       ORDER BY bmo.month_number ASC`,
    )
    .all(id);

  res.json({ group, members, months });
});

bidChitRouter.post(
  '/groups/:id/members',
  requireAuth,
  requirePermission('bid_chit.manage'),
  (req: AuthenticatedRequest, res) => {
    const groupId = Number(req.params.id);
    const schema = z.object({
      customerId: z.number().int().positive(),
      joinedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid member registration payload', issues: parsed.error.issues });
      return;
    }

    const group = db.prepare('SELECT * FROM bid_group WHERE id = ?').get(groupId) as
      | { id: number; group_code: string; member_count: number; status: string }
      | undefined;
    if (!group) {
      res.status(404).json({ error: 'Bid group not found' });
      return;
    }

    const customer = db.prepare('SELECT id, full_name, status, kyc_status FROM customers WHERE id = ?').get(parsed.data.customerId) as
      | { id: number; full_name: string; status: string; kyc_status: string }
      | undefined;
    if (!customer) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }
    if (customer.status === 'BLACKLISTED' || customer.status === 'CLOSED') {
      res.status(400).json({ error: `Cannot enroll customer with status ${customer.status}.` });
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

    const currentCount = (
      db
        .prepare(`SELECT COUNT(*) as cnt FROM bid_members WHERE bid_group_id = ? AND status = 'ACTIVE'`)
        .get(groupId) as { cnt: number }
    ).cnt;
    if (currentCount >= group.member_count) {
      res.status(409).json({
        error: `Group is already at configured capacity (${group.member_count} members).`,
      });
      return;
    }

    const memberId = runInTransaction(() => {
      const nextSlotRow = db
        .prepare('SELECT COALESCE(MAX(slot_number), 0) as maxSlot FROM bid_members WHERE bid_group_id = ?')
        .get(groupId) as { maxSlot: number };
      const slotNumber = nextSlotRow.maxSlot + 1;
      const maxIdRow = db.prepare('SELECT COALESCE(MAX(id), 0) as maxId FROM bid_members').get() as {
        maxId: number;
      };
      const membershipCode = `BDM-${String(maxIdRow.maxId + 1).padStart(4, '0')}`;

      const resInsert = db
        .prepare(
          `INSERT INTO bid_members (membership_code, bid_group_id, customer_id, slot_number, joined_date)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(membershipCode, groupId, customer.id, slotNumber, parsed.data.joinedDate);

      const newMemberId = Number(resInsert.lastInsertRowid);

      // Backfill member_dues for any already-finalized months in this group
      const finalizedMonths = db
        .prepare(`SELECT * FROM bid_month WHERE bid_group_id = ? AND status = 'FINALIZED'`)
        .all(groupId) as Array<{
        id: number;
        month_number: number;
        due_date: string;
        is_reserved: number;
        installment_paise: number;
      }>;

      const insertDue = db.prepare(`
        INSERT OR IGNORE INTO member_dues (
          bid_month_id, bid_group_id, bid_member_id, customer_id, month_number, due_date, installment_paise, amount_paid_paise, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
      `);
      for (const fm of finalizedMonths) {
        insertDue.run(
          fm.id,
          groupId,
          newMemberId,
          customer.id,
          fm.month_number,
          fm.due_date,
          fm.installment_paise,
          fm.is_reserved ? 'COMPANY_RESERVED' : 'PENDING',
        );
      }

      return newMemberId;
    });

    recordAuditLog({
      user: req.user,
      action: 'BID_MEMBER_ADDED',
      entityType: 'bid_members',
      entityId: memberId,
      details: { bidGroupId: groupId, customerId: customer.id, customerName: customer.full_name },
      ipAddress: req.ip,
    });

    const created = db.prepare('SELECT * FROM bid_members WHERE id = ?').get(memberId);
    res.status(201).json({ member: created });
  },
);

bidChitRouter.post('/auctions/preview', requireAuth, requirePermission('bid_chit.view'), (req, res) => {
  const schema = z.object({
    bidGroupId: z.number().int().positive(),
    monthNumber: z.number().int().min(1),
    bidAmountPaise: z.number().int().nonnegative().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid preview request', issues: parsed.error.issues });
    return;
  }

  const group = db.prepare('SELECT * FROM bid_group WHERE id = ?').get(parsed.data.bidGroupId) as
    | {
        id: number;
        scheme_id: number;
        member_count: number;
        rounding_policy: RoundingPolicy;
        max_bid_bps: number;
      }
    | undefined;
  if (!group) {
    res.status(404).json({ error: 'Bid group not found' });
    return;
  }

  try {
    const scheme = loadBidSchemeById(group.scheme_id);
    const stdSchedule = loadStandardSchedule(scheme.id);
    const result = calculateBidMonth({
      scheme,
      monthNumber: parsed.data.monthNumber,
      memberCount: group.member_count,
      bidAmountPaise: parsed.data.bidAmountPaise,
      roundingPolicy: group.rounding_policy,
      maxBidBps: group.max_bid_bps,
      standardSchedule: stdSchedule,
    });
    res.json({ calculation: result, scheme });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Bid calculation error' });
  }
});

bidChitRouter.post(
  '/auctions/finalize',
  requireAuth,
  requirePermission('bid_chit.auction'),
  (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      bidGroupId: z.number().int().positive(),
      monthNumber: z.number().int().min(1),
      auctionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      winnerMemberId: z.number().int().positive().nullable().optional(),
      bidAmountPaise: z.number().int().nonnegative().nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid auction payload', issues: parsed.error.issues });
      return;
    }

    const d = parsed.data;
    const group = db.prepare('SELECT * FROM bid_group WHERE id = ?').get(d.bidGroupId) as
      | {
          id: number;
          group_name: string;
          scheme_id: number;
          member_count: number;
          rounding_policy: RoundingPolicy;
          winner_receives_dividend: number;
          allow_duplicate_winners: number;
          max_bid_bps: number;
        }
      | undefined;
    if (!group) {
      res.status(404).json({ error: 'Bid group not found' });
      return;
    }

    const scheme = loadBidSchemeById(group.scheme_id);
    const stdSchedule = loadStandardSchedule(scheme.id);

    const monthRecord = db
      .prepare('SELECT * FROM bid_month WHERE bid_group_id = ? AND month_number = ?')
      .get(group.id, d.monthNumber) as
      | { id: number; due_date: string; status: string }
      | undefined;

    if (!monthRecord) {
      res.status(404).json({ error: `Month ${d.monthNumber} record not found in this group.` });
      return;
    }
    if (monthRecord.status === 'FINALIZED') {
      res.status(409).json({
        error: `Month ${d.monthNumber} has already been finalized. Use controlled reversal if correction is required.`,
      });
      return;
    }

    let calc;
    try {
      calc = calculateBidMonth({
        scheme,
        monthNumber: d.monthNumber,
        memberCount: group.member_count,
        bidAmountPaise: d.bidAmountPaise,
        roundingPolicy: group.rounding_policy,
        maxBidBps: group.max_bid_bps,
        standardSchedule: stdSchedule,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Bid calculation failed' });
      return;
    }

    let winnerMember: { id: number; customer_id: number; has_won: number; customer_name: string } | undefined;

    if (!calc.isReserved) {
      if (scheme.bidMethod === 'LIVE_AUCTION' && !d.winnerMemberId) {
        res.status(400).json({ error: 'Winning member selection is required for live auctions.' });
        return;
      }

      if (d.winnerMemberId) {
        winnerMember = db
          .prepare(
            `SELECT bm.id, bm.customer_id, bm.has_won, c.full_name as customer_name
             FROM bid_members bm
             JOIN customers c ON c.id = bm.customer_id
             WHERE bm.id = ? AND bm.bid_group_id = ? AND bm.status = 'ACTIVE'`,
          )
          .get(d.winnerMemberId, group.id) as typeof winnerMember;

        if (!winnerMember) {
          res.status(404).json({ error: 'Selected winner is not an active member of this group.' });
          return;
        }
        if (winnerMember.has_won && !group.allow_duplicate_winners) {
          res.status(409).json({
            error: `${winnerMember.customer_name} has already won a previous auction in this group.`,
          });
          return;
        }
      }
    }

    const activeMembers = db
      .prepare(`SELECT id, customer_id FROM bid_members WHERE bid_group_id = ? AND status = 'ACTIVE'`)
      .all(group.id) as Array<{ id: number; customer_id: number }>;

    runInTransaction(() => {
      const snapshot = {
        ...calc,
        groupConfig: {
          memberCount: group.member_count,
          roundingPolicy: group.rounding_policy,
          winnerReceivesDividend: Boolean(group.winner_receives_dividend),
          allowDuplicateWinners: Boolean(group.allow_duplicate_winners),
          maxBidBps: group.max_bid_bps,
        },
        winnerMemberId: winnerMember?.id ?? null,
        winnerCustomerId: winnerMember?.customer_id ?? null,
        winnerCustomerName: winnerMember?.customer_name ?? null,
        auctionDate: d.auctionDate,
        finalizedAt: new Date().toISOString(),
      };

      db.prepare(
        `UPDATE bid_month
         SET auction_date = ?, is_reserved = ?, winner_member_id = ?, winner_customer_id = ?,
             applied_bid_paise = ?, payout_paise = ?, commission_paise = ?,
             dividend_pool_paise = ?, individual_dividend_paise = ?, installment_paise = ?,
             status = 'FINALIZED', snapshot_json = ?, finalized_by = ?, finalized_at = datetime('now'),
             updated_at = datetime('now')
         WHERE id = ?`,
      ).run(
        d.auctionDate,
        calc.isReserved ? 1 : 0,
        winnerMember?.id ?? null,
        winnerMember?.customer_id ?? null,
        calc.appliedBidPaise,
        calc.payoutPaise,
        calc.commissionPaise,
        calc.dividendPoolPaise,
        calc.individualDividendPaise,
        calc.installmentPaise,
        JSON.stringify(snapshot),
        getActorUserId(req.user),
        monthRecord.id,
      );

      if (winnerMember) {
        db.prepare(
          `UPDATE bid_members SET has_won = 1, won_month = ?, updated_at = datetime('now') WHERE id = ?`,
        ).run(d.monthNumber, winnerMember.id);
      }

      // Generate or update member_dues for every active member
      const upsertDue = db.prepare(`
        INSERT INTO member_dues (
          bid_month_id, bid_group_id, bid_member_id, customer_id, month_number, due_date, installment_paise, amount_paid_paise, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
        ON CONFLICT(bid_month_id, bid_member_id) DO UPDATE SET
          installment_paise = excluded.installment_paise,
          status = excluded.status,
          updated_at = datetime('now')
      `);

      for (const m of activeMembers) {
        // Configurable client rule: does the winner receive dividend reduction in winning month?
        const memberInstallment =
          !calc.isReserved && winnerMember && m.id === winnerMember.id && !group.winner_receives_dividend
            ? scheme.baseInstallmentPaise
            : calc.installmentPaise;

        upsertDue.run(
          monthRecord.id,
          group.id,
          m.id,
          m.customer_id,
          d.monthNumber,
          monthRecord.due_date,
          memberInstallment,
          calc.isReserved ? 'COMPANY_RESERVED' : 'PENDING',
        );
      }

      db.prepare(
        `INSERT INTO notifications (type, title, message, severity, related_entity_type, related_entity_id)
         VALUES ('AUCTION_REMINDER', ?, ?, 'INFO', 'bid_month', ?)`,
      ).run(
        `${group.group_name} — Month ${d.monthNumber} Finalized`,
        calc.isReserved
          ? `Company-reserved month finalized. Full base installment ₹${calc.installmentPaise / 100} generated for ${activeMembers.length} members.`
          : `Finalized with bid ₹${calc.appliedBidPaise / 100}. Installment set to ₹${calc.installmentPaise / 100}.`,
        monthRecord.id,
      );
    });

    recordAuditLog({
      user: req.user,
      action: 'BID_MONTH_FINALIZED',
      entityType: 'bid_month',
      entityId: monthRecord.id,
      details: {
        bidGroupId: group.id,
        monthNumber: d.monthNumber,
        isReserved: calc.isReserved,
        appliedBidPaise: calc.appliedBidPaise,
        installmentPaise: calc.installmentPaise,
        winnerMemberId: winnerMember?.id ?? null,
      },
      ipAddress: req.ip,
    });

    const updated = db.prepare('SELECT * FROM bid_month WHERE id = ?').get(monthRecord.id);
    res.json({ bidMonth: updated, calculation: calc });
  },
);

bidChitRouter.post(
  '/auctions/:bidMonthId/reverse',
  requireAuth,
  requirePermission('payments.reverse'),
  (req: AuthenticatedRequest, res) => {
    const bidMonthId = Number(req.params.bidMonthId);
    const schema = z.object({ reason: z.string().min(5).max(500) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'A detailed reversal reason (min 5 chars) is required.' });
      return;
    }

    const month = db.prepare('SELECT * FROM bid_month WHERE id = ?').get(bidMonthId) as
      | { id: number; bid_group_id: number; month_number: number; winner_member_id: number | null; status: string }
      | undefined;

    if (!month) {
      res.status(404).json({ error: 'Bid month record not found' });
      return;
    }
    if (month.status !== 'FINALIZED') {
      res.status(400).json({ error: 'Only finalized bid months can be reversed.' });
      return;
    }

    const paidCount = (
      db
        .prepare(`SELECT COUNT(*) as cnt FROM member_dues WHERE bid_month_id = ? AND amount_paid_paise > 0`)
        .get(bidMonthId) as { cnt: number }
    ).cnt;
    if (paidCount > 0) {
      res.status(409).json({
        error: 'Cannot reverse this auction because member payments have already been recorded. Reverse those payments first.',
      });
      return;
    }

    const payoutExists = db.prepare(`SELECT id FROM payouts WHERE bid_month_id = ? AND status = 'PAID'`).get(bidMonthId);
    if (payoutExists) {
      res.status(409).json({ error: 'Cannot reverse because winner payout has already been disbursed.' });
      return;
    }

    runInTransaction(() => {
      db.prepare('DELETE FROM member_dues WHERE bid_month_id = ?').run(bidMonthId);
      if (month.winner_member_id) {
        db.prepare(`UPDATE bid_members SET has_won = 0, won_month = NULL WHERE id = ?`).run(
          month.winner_member_id,
        );
      }
      db.prepare(
        `UPDATE bid_month
         SET status = 'PENDING', winner_member_id = NULL, winner_customer_id = NULL,
             applied_bid_paise = 0, payout_paise = 0, commission_paise = 0,
             dividend_pool_paise = 0, individual_dividend_paise = 0,
             snapshot_json = '{}', finalized_by = NULL, finalized_at = NULL, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(bidMonthId);
    });

    recordAuditLog({
      user: req.user,
      action: 'BID_MONTH_REVERSED',
      entityType: 'bid_month',
      entityId: bidMonthId,
      details: { reason: parsed.data.reason, monthNumber: month.month_number },
      ipAddress: req.ip,
    });

    res.json({ ok: true });
  },
);

bidChitRouter.post(
  '/auctions/:bidMonthId/payout',
  requireAuth,
  requirePermission('payouts.manage'),
  (req: AuthenticatedRequest, res) => {
    const bidMonthId = Number(req.params.bidMonthId);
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

    const month = db.prepare('SELECT * FROM bid_month WHERE id = ?').get(bidMonthId) as
      | {
          id: number;
          month_number: number;
          is_reserved: number;
          winner_customer_id: number | null;
          payout_paise: number;
          status: string;
        }
      | undefined;

    if (!month) {
      res.status(404).json({ error: 'Bid month not found' });
      return;
    }
    if (month.status !== 'FINALIZED' || month.is_reserved || !month.winner_customer_id || month.payout_paise <= 0) {
      res.status(400).json({ error: 'Payout is only available for finalized non-reserved months with a winner.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM payouts WHERE bid_month_id = ?').get(bidMonthId);
    if (existing) {
      res.status(409).json({ error: 'Winner payout has already been recorded for this month.' });
      return;
    }
    const kycPayoutPolicy = db
      .prepare('SELECT kyc_require_before_payout FROM company_settings LIMIT 1')
      .get() as { kyc_require_before_payout?: number } | undefined;
    if (kycPayoutPolicy?.kyc_require_before_payout) {
      const custKyc = db.prepare('SELECT kyc_status FROM customers WHERE id = ?').get(month.winner_customer_id) as { kyc_status: string };
      if (custKyc.kyc_status !== 'VERIFIED') {
        res.status(403).json({
          error: `Customer KYC must be VERIFIED before payout disbursement (current: ${custKyc.kyc_status}).`,
        });
        return;
      }
    }

    const d = parsed.data;
    const payoutId = runInTransaction(() => {
      const maxRow = db.prepare('SELECT COALESCE(MAX(id), 0) as maxId FROM payouts').get() as {
        maxId: number;
      };
      const payoutCode = `PAYOUT-BD-${String(maxRow.maxId + 1).padStart(5, '0')}`;
      const insert = db
        .prepare(
          `INSERT INTO payouts (
            payout_code, chit_category, customer_id, bid_month_id, month_number,
            payout_amount_paise, payout_date, payment_method, transaction_ref, status, notes, recorded_by
          ) VALUES (?, 'BID', ?, ?, ?, ?, ?, ?, ?, 'PAID', ?, ?)`,
        )
        .run(
          payoutCode,
          month.winner_customer_id,
          month.id,
          month.month_number,
          month.payout_paise,
          d.payoutDate,
          d.paymentMethod,
          d.transactionRef || null,
          d.notes || null,
          getActorUserId(req.user),
        );
      return Number(insert.lastInsertRowid);
    });

    recordAuditLog({
      user: req.user,
      action: 'BID_PAYOUT_DISBURSED',
      entityType: 'payouts',
      entityId: payoutId,
      details: { bidMonthId, customerId: month.winner_customer_id, payoutPaise: month.payout_paise },
      ipAddress: req.ip,
    });

    const payout = db.prepare('SELECT * FROM payouts WHERE id = ?').get(payoutId);
    res.status(201).json({ payout });
  },
);
