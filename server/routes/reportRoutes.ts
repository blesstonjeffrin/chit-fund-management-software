import { Router } from 'express';
import { db } from '../db/database';
import { requireAuth, requirePermission } from '../security/auth';

export const reportRouter = Router();

reportRouter.get('/', requireAuth, requirePermission('reports.view'), (req, res) => {
  const reportType = String(req.query.type || 'DAILY_COLLECTION');
  const date = String(req.query.date || '');
  const dateFrom = String(req.query.dateFrom || '');
  const dateTo = String(req.query.dateTo || '');
  const month = String(req.query.month || ''); // YYYY-MM or MM
  const year = String(req.query.year || '');
  const chitCategory = String(req.query.chitCategory || 'ALL');
  const seriesCode = String(req.query.seriesCode || 'ALL');
  const customerId = req.query.customerId ? Number(req.query.customerId) : null;
  const paymentStatus = String(req.query.paymentStatus || 'ALL');

  const company = db.prepare('SELECT * FROM company_settings LIMIT 1').get();

  const buildDateFilter = (col: string, params: (string | number)[]): string => {
    let clause = '';
    if (date) {
      clause += ` AND ${col} = ?`;
      params.push(date);
    }
    if (dateFrom) {
      clause += ` AND ${col} >= ?`;
      params.push(dateFrom);
    }
    if (dateTo) {
      clause += ` AND ${col} <= ?`;
      params.push(dateTo);
    }
    if (month) {
      if (month.length === 7) {
        clause += ` AND substr(${col}, 1, 7) = ?`;
        params.push(month);
      } else {
        clause += ` AND substr(${col}, 6, 2) = ?`;
        params.push(month.padStart(2, '0'));
      }
    }
    if (year) {
      clause += ` AND substr(${col}, 1, 4) = ?`;
      params.push(year);
    }
    return clause;
  };

  if (
    reportType === 'DAILY_COLLECTION' ||
    reportType === 'MONTHLY_COLLECTION' ||
    reportType === 'YEARLY_COLLECTION' ||
    reportType === 'CUSTOMER_PAYMENT'
  ) {
    const params: (string | number)[] = [];
    let where = 'WHERE 1=1';
    where += buildDateFilter('p.payment_date', params);

    if (chitCategory !== 'ALL') {
      where += ' AND p.chit_category = ?';
      params.push(chitCategory);
    }
    if (customerId) {
      where += ' AND p.customer_id = ?';
      params.push(customerId);
    }
    if (paymentStatus !== 'ALL') {
      where += ' AND p.payment_status = ?';
      params.push(paymentStatus);
    }
    if (seriesCode !== 'ALL') {
      where += ' AND fc.series_code = ?';
      params.push(seriesCode);
    }

    const rows = db
      .prepare(
        `SELECT p.id, p.payment_code, p.payment_date, p.chit_category, p.month_number,
                p.amount_paise, p.payment_method, p.payment_status, p.transaction_ref,
                c.customer_code, c.full_name as customer_name,
                COALESCE(fg.group_name, bg.group_name) as group_name,
                fc.series_code, r.receipt_number
         FROM payments p
         JOIN customers c ON c.id = p.customer_id
         LEFT JOIN fixed_customers fc ON fc.id = p.fixed_customer_id
         LEFT JOIN fixed_groups fg ON fg.id = fc.group_id
         LEFT JOIN bid_members bm ON bm.id = p.bid_member_id
         LEFT JOIN bid_group bg ON bg.id = bm.bid_group_id
         LEFT JOIN receipts r ON r.payment_id = p.id
         ${where}
         ORDER BY p.payment_date DESC, p.id DESC`,
      )
      .all(...params) as Array<{ amount_paise: number; payment_status: string }>;

    const completedTotalPaise = rows
      .filter((r) => r.payment_status === 'COMPLETED')
      .reduce((acc, r) => acc + r.amount_paise, 0);

    res.json({
      reportType,
      company,
      rows,
      summary: {
        recordCount: rows.length,
        completedTotalPaise,
      },
    });
    return;
  }

  if (reportType === 'FIXED_CHIT') {
    const params: (string | number)[] = [];
    let where = 'WHERE 1=1';
    if (seriesCode !== 'ALL') {
      where += ' AND fc.series_code = ?';
      params.push(seriesCode);
    }
    if (customerId) {
      where += ' AND fc.customer_id = ?';
      params.push(customerId);
    }
    where += buildDateFilter('fc.registration_date', params);

    const rows = db
      .prepare(
        `SELECT fc.membership_code, fc.series_code, fc.withdrawal_month, fc.registration_date,
                fc.payout_amount_paise, fc.total_payable_paise, fc.payout_status, fc.membership_status,
                c.customer_code, c.full_name as customer_name, fg.group_name,
                COALESCE((SELECT SUM(fd.amount_paid_paise) FROM fixed_dues fd WHERE fd.fixed_customer_id = fc.id), 0) as total_paid_paise,
                COALESCE((SELECT SUM(fd.installment_paise - fd.amount_paid_paise) FROM fixed_dues fd WHERE fd.fixed_customer_id = fc.id), 0) as balance_paise
         FROM fixed_customers fc
         JOIN customers c ON c.id = fc.customer_id
         JOIN fixed_groups fg ON fg.id = fc.group_id
         ${where}
         ORDER BY fc.id DESC`,
      )
      .all(...params) as Array<{
      total_payable_paise: number;
      total_paid_paise: number;
      balance_paise: number;
      payout_amount_paise: number;
    }>;

    res.json({
      reportType,
      company,
      rows,
      summary: {
        recordCount: rows.length,
        totalPayablePaise: rows.reduce((s, r) => s + r.total_payable_paise, 0),
        totalPaidPaise: rows.reduce((s, r) => s + r.total_paid_paise, 0),
        totalBalancePaise: rows.reduce((s, r) => s + r.balance_paise, 0),
      },
    });
    return;
  }

  if (reportType === 'BID_CHIT' || reportType === 'AUCTION_REPORT' || reportType === 'COMMISSION_REPORT') {
    const params: (string | number)[] = [];
    let where = 'WHERE 1=1';
    where += buildDateFilter('bmo.due_date', params);
    if (customerId) {
      where += ' AND bmo.winner_customer_id = ?';
      params.push(customerId);
    }

    const rows = db
      .prepare(
        `SELECT bmo.id, bg.group_code, bg.group_name, bs.scheme_code, bs.chit_value_paise,
                bmo.month_number, bmo.due_date, bmo.auction_date, bmo.is_reserved,
                bmo.applied_bid_paise, bmo.payout_paise, bmo.commission_paise,
                bmo.dividend_pool_paise, bmo.individual_dividend_paise, bmo.installment_paise, bmo.status,
                c.full_name as winner_name, c.customer_code as winner_code
         FROM bid_month bmo
         JOIN bid_group bg ON bg.id = bmo.bid_group_id
         JOIN bid_scheme bs ON bs.id = bg.scheme_id
         LEFT JOIN customers c ON c.id = bmo.winner_customer_id
         ${where}
         ORDER BY bmo.due_date DESC, bmo.month_number ASC`,
      )
      .all(...params) as Array<{
      commission_paise: number;
      payout_paise: number;
      dividend_pool_paise: number;
      status: string;
    }>;

    const finalized = rows.filter((r) => r.status === 'FINALIZED');
    res.json({
      reportType,
      company,
      rows,
      summary: {
        recordCount: rows.length,
        totalCommissionPaise: finalized.reduce((s, r) => s + r.commission_paise, 0),
        totalPayoutPaise: finalized.reduce((s, r) => s + r.payout_paise, 0),
        totalDividendPoolPaise: finalized.reduce((s, r) => s + r.dividend_pool_paise, 0),
      },
    });
    return;
  }

  if (reportType === 'OUTSTANDING_DUES') {
    const fixedParams: (string | number)[] = [];
    let fixedWhere = `WHERE fd.status IN ('PENDING', 'PARTIALLY_PAID', 'OVERDUE')`;
    fixedWhere += buildDateFilter('fd.due_date', fixedParams);
    if (customerId) {
      fixedWhere += ' AND fd.customer_id = ?';
      fixedParams.push(customerId);
    }
    if (seriesCode !== 'ALL') {
      fixedWhere += ' AND fd.series_code = ?';
      fixedParams.push(seriesCode);
    }

    const bidParams: (string | number)[] = [];
    let bidWhere = `WHERE md.status IN ('PENDING', 'PARTIALLY_PAID', 'OVERDUE') AND (md.installment_paise - md.amount_paid_paise) > 0`;
    bidWhere += buildDateFilter('md.due_date', bidParams);
    if (customerId) {
      bidWhere += ' AND md.customer_id = ?';
      bidParams.push(customerId);
    }

    const fixedRows =
      chitCategory === 'BID'
        ? []
        : db
            .prepare(
              `SELECT 'FIXED' as chit_category, c.customer_code, c.full_name as customer_name, c.mobile,
                      fg.group_name, fd.series_code as scheme_or_series, fd.month_number, fd.due_date,
                      fd.installment_paise, fd.amount_paid_paise,
                      (fd.installment_paise - fd.amount_paid_paise) as balance_paise, fd.status
               FROM fixed_dues fd
               JOIN fixed_customers fc ON fc.id = fd.fixed_customer_id
               JOIN fixed_groups fg ON fg.id = fc.group_id
               JOIN customers c ON c.id = fd.customer_id
               ${fixedWhere}`,
            )
            .all(...fixedParams);

    const bidRows =
      chitCategory === 'FIXED'
        ? []
        : db
            .prepare(
              `SELECT 'BID' as chit_category, c.customer_code, c.full_name as customer_name, c.mobile,
                      bg.group_name, bs.scheme_code as scheme_or_series, md.month_number, md.due_date,
                      md.installment_paise, md.amount_paid_paise,
                      (md.installment_paise - md.amount_paid_paise) as balance_paise, md.status
               FROM member_dues md
               JOIN bid_group bg ON bg.id = md.bid_group_id
               JOIN bid_scheme bs ON bs.id = bg.scheme_id
               JOIN customers c ON c.id = md.customer_id
               ${bidWhere}`,
            )
            .all(...bidParams);

    const rows = [...fixedRows, ...bidRows] as Array<{ balance_paise: number }>;
    res.json({
      reportType,
      company,
      rows,
      summary: {
        recordCount: rows.length,
        totalOutstandingPaise: rows.reduce((s, r) => s + r.balance_paise, 0),
      },
    });
    return;
  }

  if (reportType === 'PAYOUT_REPORT') {
    const params: (string | number)[] = [];
    let where = 'WHERE 1=1';
    where += buildDateFilter('po.payout_date', params);
    if (chitCategory !== 'ALL') {
      where += ' AND po.chit_category = ?';
      params.push(chitCategory);
    }
    if (customerId) {
      where += ' AND po.customer_id = ?';
      params.push(customerId);
    }

    const rows = db
      .prepare(
        `SELECT po.*, c.customer_code, c.full_name as customer_name
         FROM payouts po
         JOIN customers c ON c.id = po.customer_id
         ${where}
         ORDER BY po.payout_date DESC, po.id DESC`,
      )
      .all(...params) as Array<{ payout_amount_paise: number; status: string }>;

    res.json({
      reportType,
      company,
      rows,
      summary: {
        recordCount: rows.length,
        totalPayoutPaise: rows
          .filter((r) => r.status === 'PAID')
          .reduce((s, r) => s + r.payout_amount_paise, 0),
      },
    });
    return;
  }

  res.status(400).json({ error: `Unsupported report type: ${reportType}` });
});
