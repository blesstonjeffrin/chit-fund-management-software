import { db, runInTransaction } from '../db/database';
import { addMonthsIsoDate, generateFixedRegistrationPreview } from '../../shared/fixedChitEngine';
import { calculateBidMonth, getBidSchemeByCode } from '../../shared/bidChitEngine';
import { FIXED_SCHEDULE_DATA } from '../../shared/fixedChitData';
import { BID_1L_STANDARD_SCHEDULE } from '../../shared/bidChitData';

/**
 * Seeds clearly labeled demo records (`is_demo = 1`) into the real database tables
 * so evaluators can test workflows against actual database rows.
 * Never fabricates numbers in the UI.
 */
export function seedDemoData(userId: number | null): { created: boolean; message: string } {
  const actorUserId = userId && userId > 0 ? userId : null;
  const existing = db.prepare('SELECT COUNT(*) as cnt FROM customers WHERE is_demo = 1').get() as {
    cnt: number;
  };
  if (existing.cnt > 0) {
    return { created: false, message: 'Demo dataset is already loaded.' };
  }

  return runInTransaction(() => {
    const baseCustomers = [
      { name: 'Raghavendra Kulkarni', mobile: '9845011201', email: 'raghav.k@example.com', address: '42 Jayanagar 4th Block, Bengaluru', reg: '2026-06-01' },
      { name: 'Meenakshi Sundaram', mobile: '9845011202', email: 'meenakshi.s@example.com', address: '18 Indiranagar 100ft Rd, Bengaluru', reg: '2026-06-02' },
      { name: 'Arjun Deshmukh', mobile: '9845011203', email: 'arjun.d@example.com', address: '7 Malleswaram 8th Cross, Bengaluru', reg: '2026-06-03' },
      { name: 'Priya Venkatesh', mobile: '9845011204', email: 'priya.v@example.com', address: '91 Koramangala 6th Block, Bengaluru', reg: '2026-06-05' },
      { name: 'Suresh Babu Nair', mobile: '9845011205', email: 'suresh.n@example.com', address: '12 Rajajinagar 2nd Stage, Bengaluru', reg: '2026-06-06' },
      { name: 'Kavitha Krishnan', mobile: '9845011206', email: 'kavitha.k@example.com', address: '55 Sadashivanagar, Bengaluru', reg: '2026-06-08' },
    ];

    const customerIds: number[] = [];
    const maxCust = (db.prepare('SELECT COALESCE(MAX(id), 0) as m FROM customers').get() as { m: number }).m;
    const insertCust = db.prepare(`
      INSERT INTO customers (customer_code, full_name, mobile, email, address, registration_date, status, notes, is_demo)
      VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', 'Sample demo customer record', 1)
    `);

    baseCustomers.forEach((c, idx) => {
      const code = `CUS-${String(maxCust + idx + 1).padStart(4, '0')}`;
      const res = insertCust.run(code, c.name, c.mobile, c.email, c.address, c.reg);
      customerIds.push(Number(res.lastInsertRowid));
    });

    // 1. Fixed Chit Demo Groups (Series A & Series B)
    const maxFg = (db.prepare('SELECT COALESCE(MAX(id), 0) as m FROM fixed_groups').get() as { m: number }).m;
    const fgARes = db
      .prepare(
        `INSERT INTO fixed_groups (group_code, group_name, series_code, start_date, enforce_unique_withdrawal_month, status, is_demo)
         VALUES (?, 'Fixed Series A - Demo Batch 01', 'A', '2026-07-01', 1, 'ACTIVE', 1)`,
      )
      .run(`FX-A-${String(maxFg + 1).padStart(3, '0')}`);
    const fgAId = Number(fgARes.lastInsertRowid);

    const fgBRes = db
      .prepare(
        `INSERT INTO fixed_groups (group_code, group_name, series_code, start_date, enforce_unique_withdrawal_month, status, is_demo)
         VALUES (?, 'Fixed Series B - Demo Batch 01', 'B', '2026-08-01', 1, 'ACTIVE', 1)`,
      )
      .run(`FX-B-${String(maxFg + 2).padStart(3, '0')}`);
    const fgBId = Number(fgBRes.lastInsertRowid);

    // Enroll 3 customers in Fixed Chit (Withdrawal months 7, 2, 12)
    const enrollFixed = (
      customerId: number,
      groupId: number,
      seriesCode: 'A' | 'B',
      startDate: string,
      withdrawalMonth: number,
      paidUpToMonth: number,
    ) => {
      const preview = generateFixedRegistrationPreview(seriesCode, withdrawalMonth, FIXED_SCHEDULE_DATA);
      const maxFc = (db.prepare('SELECT COALESCE(MAX(id), 0) as m FROM fixed_customers').get() as { m: number }).m;
      const mCode = `FXM-${seriesCode}-${String(maxFc + 1).padStart(4, '0')}`;
      const fcRes = db
        .prepare(
          `INSERT INTO fixed_customers (membership_code, customer_id, group_id, series_code, withdrawal_month, registration_date, payout_amount_paise, total_payable_paise, payout_status, membership_status, is_demo)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 'ACTIVE', 1)`,
        )
        .run(
          mCode,
          customerId,
          groupId,
          seriesCode,
          withdrawalMonth,
          startDate,
          preview.payoutPaise,
          preview.totalPayablePaise,
        );
      const fcId = Number(fcRes.lastInsertRowid);

      for (const row of preview.schedule) {
        const dueDate = addMonthsIsoDate(startDate, row.monthNumber - 1);
        const isPaid = row.monthNumber <= paidUpToMonth;
        const isOverdue = !isPaid && dueDate < '2026-12-11';
        const status = isPaid ? 'PAID' : isOverdue ? 'OVERDUE' : 'PENDING';

        const dueRes = db
          .prepare(
            `INSERT INTO fixed_dues (fixed_customer_id, customer_id, series_code, month_number, due_date, installment_type, installment_paise, amount_paid_paise, status, is_withdrawal_month)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            fcId,
            customerId,
            seriesCode,
            row.monthNumber,
            dueDate,
            row.installmentType,
            row.installmentPaise,
            isPaid ? row.installmentPaise : 0,
            status,
            row.isWithdrawalMonth ? 1 : 0,
          );

        if (isPaid) {
          const dueId = Number(dueRes.lastInsertRowid);
          const maxPay = (db.prepare('SELECT COALESCE(MAX(id), 0) as m FROM payments').get() as { m: number }).m;
          const pCode = `PAY-${String(maxPay + 1).padStart(5, '0')}`;
          const pRes = db
            .prepare(
              `INSERT INTO payments (payment_code, customer_id, chit_category, fixed_customer_id, fixed_due_id, month_number, amount_paise, payment_method, payment_status, payment_date, transaction_ref, recorded_by, verified_by, is_demo)
               VALUES (?, ?, 'FIXED', ?, ?, ?, ?, 'UPI', 'COMPLETED', ?, ?, ?, ?, 1)`,
            )
            .run(
              pCode,
              customerId,
              fcId,
              dueId,
              row.monthNumber,
              row.installmentPaise,
              dueDate,
              `DEMO-UPI-${pCode}`,
              actorUserId,
              actorUserId,
            );
          const payId = Number(pRes.lastInsertRowid);
          const maxRcp = (db.prepare('SELECT COALESCE(MAX(id), 0) as m FROM receipts').get() as { m: number }).m;
          db.prepare(
            `INSERT INTO receipts (receipt_number, payment_id, customer_id, chit_category, group_name, month_number, amount_paise, remaining_outstanding_paise, payment_method, transaction_ref, issued_date, issued_by)
             VALUES (?, ?, ?, 'FIXED', ?, ?, ?, 0, 'UPI', ?, ?, ?)`,
          ).run(
            `RCP-2026-${String(maxRcp + 1).padStart(5, '0')}`,
            payId,
            customerId,
            `Fixed Series ${seriesCode} - Demo Batch 01`,
            row.monthNumber,
            row.installmentPaise,
            `DEMO-UPI-${pCode}`,
            dueDate,
            actorUserId,
          );
        }
      }
      return fcId;
    };

    enrollFixed(customerIds[0], fgAId, 'A', '2026-07-01', 7, 5);
    const fc2Id = enrollFixed(customerIds[1], fgAId, 'A', '2026-07-01', 2, 5);
    enrollFixed(customerIds[2], fgBId, 'B', '2026-08-01', 12, 4);

    // Record payout for fc2 (withdrawal month 2 -> 2026-08-01)
    const maxPo = (db.prepare('SELECT COALESCE(MAX(id), 0) as m FROM payouts').get() as { m: number }).m;
    db.prepare(
      `INSERT INTO payouts (payout_code, chit_category, customer_id, fixed_customer_id, month_number, payout_amount_paise, payout_date, payment_method, transaction_ref, status, notes, recorded_by, is_demo)
       VALUES (?, 'FIXED', ?, ?, 2, 9600000, '2026-08-05', 'BANK_TRANSFER', 'DEMO-NEFT-001', 'PAID', 'Demo Month 2 Fixed Chit Payout', ?, 1)`,
    ).run(`PAYOUT-FX-${String(maxPo + 1).padStart(5, '0')}`, customerIds[1], fc2Id, actorUserId);
    db.prepare(`UPDATE fixed_customers SET payout_status = 'PAID', payout_paid_date = '2026-08-05' WHERE id = ?`).run(fc2Id);

    // 2. Bid Chit Demo Group (₹3 Lakh Live Auction, 20 members)
    const scheme3L = getBidSchemeByCode('BID_3L');
    const schemeDb3L = db.prepare(`SELECT id FROM bid_scheme WHERE scheme_code = 'BID_3L'`).get() as { id: number };
    const maxBg = (db.prepare('SELECT COALESCE(MAX(id), 0) as m FROM bid_group').get() as { m: number }).m;
    const bgRes = db
      .prepare(
        `INSERT INTO bid_group (group_code, group_name, scheme_id, member_count, rounding_policy, winner_receives_dividend, allow_duplicate_winners, max_bid_bps, start_date, status, is_demo)
         VALUES (?, 'Bid ₹3L Live Auction - Demo 01', ?, 20, 'FLOOR', 1, 0, 4500, '2026-09-01', 'ACTIVE', 1)`,
      )
      .run(`BD-3L-${String(maxBg + 1).padStart(3, '0')}`, schemeDb3L.id);
    const bgId = Number(bgRes.lastInsertRowid);

    const bidMemberIds: number[] = [];
    const maxBm = (db.prepare('SELECT COALESCE(MAX(id), 0) as m FROM bid_members').get() as { m: number }).m;
    customerIds.forEach((cid, i) => {
      const bmRes = db
        .prepare(
          `INSERT INTO bid_members (membership_code, bid_group_id, customer_id, slot_number, joined_date, status, is_demo)
           VALUES (?, ?, ?, ?, '2026-09-01', 'ACTIVE', 1)`,
        )
        .run(`BDM-${String(maxBm + i + 1).padStart(4, '0')}`, bgId, cid, i + 1);
      bidMemberIds.push(Number(bmRes.lastInsertRowid));
    });

    for (let m = 1; m <= scheme3L.durationMonths; m += 1) {
      const dueDate = addMonthsIsoDate('2026-09-01', m - 1);
      const isReserved = m === 2 || m === scheme3L.durationMonths;
      if (m === 1) {
        const calc = calculateBidMonth({
          scheme: scheme3L,
          monthNumber: 1,
          memberCount: 20,
          bidAmountPaise: 50000 * 100,
          roundingPolicy: 'FLOOR',
          standardSchedule: BID_1L_STANDARD_SCHEDULE,
        });
        const bmMonth = db
          .prepare(
            `INSERT INTO bid_month (bid_group_id, month_number, due_date, auction_date, is_reserved, winner_member_id, winner_customer_id, applied_bid_paise, payout_paise, commission_paise, dividend_pool_paise, individual_dividend_paise, installment_paise, status, snapshot_json, finalized_by, finalized_at)
             VALUES (?, 1, ?, '2026-09-05', 0, ?, ?, ?, ?, ?, ?, ?, ?, 'FINALIZED', ?, ?, datetime('now'))`,
          )
          .run(
            bgId,
            dueDate,
            bidMemberIds[3],
            customerIds[3],
            calc.appliedBidPaise,
            calc.payoutPaise,
            calc.commissionPaise,
            calc.dividendPoolPaise,
            calc.individualDividendPaise,
            calc.installmentPaise,
            JSON.stringify(calc),
            actorUserId,
          );
        const bidMonthId = Number(bmMonth.lastInsertRowid);
        db.prepare(`UPDATE bid_members SET has_won = 1, won_month = 1 WHERE id = ?`).run(bidMemberIds[3]);
        bidMemberIds.forEach((bmId, idx) => {
          db.prepare(
            `INSERT INTO member_dues (bid_month_id, bid_group_id, bid_member_id, customer_id, month_number, due_date, installment_paise, amount_paid_paise, status)
             VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)`,
          ).run(
            bidMonthId,
            bgId,
            bmId,
            customerIds[idx],
            dueDate,
            calc.installmentPaise,
            idx < 4 ? calc.installmentPaise : 0,
            idx < 4 ? 'PAID' : 'OVERDUE',
          );
        });
        // Record payout for month 1 winner
        const maxPo2 = (db.prepare('SELECT COALESCE(MAX(id), 0) as m FROM payouts').get() as { m: number }).m;
        db.prepare(
          `INSERT INTO payouts (payout_code, chit_category, customer_id, bid_month_id, month_number, payout_amount_paise, payout_date, payment_method, transaction_ref, status, notes, recorded_by, is_demo)
           VALUES (?, 'BID', ?, ?, 1, ?, '2026-09-07', 'BANK_TRANSFER', 'DEMO-NEFT-BD01', 'PAID', 'Demo Month 1 Bid Chit Winner Payout', ?, 1)`,
        ).run(`PAYOUT-BD-${String(maxPo2 + 1).padStart(5, '0')}`, customerIds[3], bidMonthId, calc.payoutPaise, actorUserId);
      } else if (m === 2) {
        const calc = calculateBidMonth({
          scheme: scheme3L,
          monthNumber: 2,
          memberCount: 20,
        });
        const bmMonth = db
          .prepare(
            `INSERT INTO bid_month (bid_group_id, month_number, due_date, auction_date, is_reserved, installment_paise, status, snapshot_json, finalized_by, finalized_at)
             VALUES (?, 2, ?, '2026-10-05', 1, ?, 'FINALIZED', ?, ?, datetime('now'))`,
          )
          .run(bgId, dueDate, calc.installmentPaise, JSON.stringify(calc), actorUserId);
        const bidMonthId = Number(bmMonth.lastInsertRowid);
        bidMemberIds.forEach((bmId, idx) => {
          db.prepare(
            `INSERT INTO member_dues (bid_month_id, bid_group_id, bid_member_id, customer_id, month_number, due_date, installment_paise, amount_paid_paise, status)
             VALUES (?, ?, ?, ?, 2, ?, ?, 0, 'COMPANY_RESERVED')`,
          ).run(bidMonthId, bgId, bmId, customerIds[idx], dueDate, calc.installmentPaise);
        });
      } else {
        db.prepare(
          `INSERT INTO bid_month (bid_group_id, month_number, due_date, is_reserved, installment_paise, status)
           VALUES (?, ?, ?, ?, ?, 'PENDING')`,
        ).run(bgId, m, dueDate, isReserved ? 1 : 0, scheme3L.baseInstallmentPaise);
      }
    }

    db.prepare(
      `INSERT INTO notifications (type, title, message, severity)
       VALUES ('SYSTEM', 'Demo Dataset Loaded', 'Sample customers, Fixed Chit Series A & B, and Bid Chit ₹3L records have been loaded for testing.', 'INFO')`,
    ).run();

    return { created: true, message: 'Sample demo data loaded successfully.' };
  });
}

export function clearDemoData(): { cleared: boolean } {
  return runInTransaction(() => {
    db.prepare(`DELETE FROM receipts WHERE payment_id IN (SELECT id FROM payments WHERE is_demo = 1)`).run();
    db.prepare(`DELETE FROM payments WHERE is_demo = 1`).run();
    db.prepare(`DELETE FROM payouts WHERE is_demo = 1`).run();
    db.prepare(`DELETE FROM member_dues WHERE bid_group_id IN (SELECT id FROM bid_group WHERE is_demo = 1)`).run();
    db.prepare(`DELETE FROM bid_month WHERE bid_group_id IN (SELECT id FROM bid_group WHERE is_demo = 1)`).run();
    db.prepare(`DELETE FROM bid_members WHERE is_demo = 1`).run();
    db.prepare(`DELETE FROM bid_group WHERE is_demo = 1`).run();
    db.prepare(`DELETE FROM fixed_dues WHERE fixed_customer_id IN (SELECT id FROM fixed_customers WHERE is_demo = 1)`).run();
    db.prepare(`DELETE FROM fixed_customers WHERE is_demo = 1`).run();
    db.prepare(`DELETE FROM fixed_groups WHERE is_demo = 1`).run();
    db.prepare(`DELETE FROM customers WHERE is_demo = 1`).run();
    return { cleared: true };
  });
}
