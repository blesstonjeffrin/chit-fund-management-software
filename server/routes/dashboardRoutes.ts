import { Router } from 'express';
import { db } from '../db/database';
import { requireAuth, type AuthenticatedRequest } from '../security/auth';

export const dashboardRouter = Router();

dashboardRouter.get('/summary', requireAuth, (_req: AuthenticatedRequest, res) => {
  const totalCustomers = (
    db.prepare(`SELECT COUNT(*) as cnt FROM customers WHERE status != 'CLOSED'`).get() as {
      cnt: number;
    }
  ).cnt;

  const activeFixedGroups = (
    db.prepare(`SELECT COUNT(*) as cnt FROM fixed_groups WHERE status = 'ACTIVE'`).get() as {
      cnt: number;
    }
  ).cnt;
  const activeBidGroups = (
    db.prepare(`SELECT COUNT(*) as cnt FROM bid_group WHERE status = 'ACTIVE'`).get() as {
      cnt: number;
    }
  ).cnt;

  const totalCollection = (
    db
      .prepare(
        `SELECT COALESCE(SUM(amount_paise), 0) as total FROM payments WHERE payment_status = 'COMPLETED'`,
      )
      .get() as { total: number }
  ).total;

  const fixedOutstanding = (
    db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN installment_paise > amount_paid_paise THEN installment_paise - amount_paid_paise ELSE 0 END), 0) as total
         FROM fixed_dues WHERE status IN ('PENDING', 'PARTIALLY_PAID', 'OVERDUE')`,
      )
      .get() as { total: number }
  ).total;

  const bidOutstanding = (
    db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN installment_paise > amount_paid_paise THEN installment_paise - amount_paid_paise ELSE 0 END), 0) as total
         FROM member_dues WHERE status IN ('PENDING', 'PARTIALLY_PAID', 'OVERDUE')`,
      )
      .get() as { total: number }
  ).total;

  const totalPayouts = (
    db
      .prepare(
        `SELECT COALESCE(SUM(payout_amount_paise), 0) as total FROM payouts WHERE status = 'PAID'`,
      )
      .get() as { total: number }
  ).total;

  const fixedPendingCount = (
    db
      .prepare(
        `SELECT COUNT(*) as cnt FROM fixed_dues WHERE status IN ('PENDING', 'PARTIALLY_PAID', 'OVERDUE')`,
      )
      .get() as { cnt: number }
  ).cnt;
  const bidPendingCount = (
    db
      .prepare(
        `SELECT COUNT(*) as cnt FROM member_dues WHERE status IN ('PENDING', 'PARTIALLY_PAID', 'OVERDUE')`,
      )
      .get() as { cnt: number }
  ).cnt;

  // Monthly collection trend (last 6-12 months present in DB)
  const monthlyCollection = db
    .prepare(
      `SELECT substr(payment_date, 1, 7) as month,
              COALESCE(SUM(CASE WHEN chit_category = 'FIXED' THEN amount_paise ELSE 0 END), 0) as fixed_paise,
              COALESCE(SUM(CASE WHEN chit_category = 'BID' THEN amount_paise ELSE 0 END), 0) as bid_paise,
              COALESCE(SUM(amount_paise), 0) as total_paise
       FROM payments
       WHERE payment_status = 'COMPLETED'
       GROUP BY substr(payment_date, 1, 7)
       ORDER BY month ASC
       LIMIT 12`,
    )
    .all();

  const monthlyPayouts = db
    .prepare(
      `SELECT substr(payout_date, 1, 7) as month,
              COALESCE(SUM(payout_amount_paise), 0) as total_paise
       FROM payouts
       WHERE status = 'PAID'
       GROUP BY substr(payout_date, 1, 7)
       ORDER BY month ASC
       LIMIT 12`,
    )
    .all();

  const paymentStatusDistribution = db
    .prepare(
      `SELECT payment_status as status, COUNT(*) as count, COALESCE(SUM(amount_paise), 0) as total_paise
       FROM payments
       GROUP BY payment_status`,
    )
    .all();

  const fixedMembersCount = (
    db.prepare(`SELECT COUNT(*) as cnt FROM fixed_customers WHERE membership_status = 'ACTIVE'`).get() as {
      cnt: number;
    }
  ).cnt;
  const bidMembersCount = (
    db.prepare(`SELECT COUNT(*) as cnt FROM bid_members WHERE status = 'ACTIVE'`).get() as {
      cnt: number;
    }
  ).cnt;

  const fixedCollected = (
    db
      .prepare(
        `SELECT COALESCE(SUM(amount_paise), 0) as total FROM payments WHERE payment_status = 'COMPLETED' AND chit_category = 'FIXED'`,
      )
      .get() as { total: number }
  ).total;
  const bidCollected = (
    db
      .prepare(
        `SELECT COALESCE(SUM(amount_paise), 0) as total FROM payments WHERE payment_status = 'COMPLETED' AND chit_category = 'BID'`,
      )
      .get() as { total: number }
  ).total;

  const recentPayments = db
    .prepare(
      `SELECT p.id, p.payment_code, p.chit_category, p.month_number, p.amount_paise,
              p.payment_method, p.payment_status, p.payment_date, p.is_demo,
              c.full_name as customer_name, c.customer_code
       FROM payments p
       JOIN customers c ON c.id = p.customer_id
       ORDER BY p.payment_date DESC, p.id DESC
       LIMIT 6`,
    )
    .all();

  const upcomingPayouts = db
    .prepare(
      `SELECT fc.id, fc.membership_code, fc.series_code, fc.withdrawal_month, fc.payout_amount_paise,
              fc.payout_status, c.full_name as customer_name, c.customer_code, fg.group_name,
              fd.due_date as expected_payout_date
       FROM fixed_customers fc
       JOIN customers c ON c.id = fc.customer_id
       JOIN fixed_groups fg ON fg.id = fc.group_id
       LEFT JOIN fixed_dues fd ON fd.fixed_customer_id = fc.id AND fd.month_number = fc.withdrawal_month
       WHERE fc.payout_status = 'PENDING' AND fc.membership_status = 'ACTIVE'
       ORDER BY fd.due_date ASC
       LIMIT 6`,
    )
    .all();

  const recentCustomers = db
    .prepare(
      `SELECT id, customer_code, full_name, mobile, registration_date, status, is_demo
       FROM customers
       ORDER BY id DESC
       LIMIT 5`,
    )
    .all();

  const pendingPaymentAlerts = db
    .prepare(
      `SELECT 'FIXED' as chit_category, fd.id as due_id, fd.month_number, fd.due_date,
              (fd.installment_paise - fd.amount_paid_paise) as balance_paise, fd.status,
              c.id as customer_id, c.full_name as customer_name, c.customer_code, fg.group_name
       FROM fixed_dues fd
       JOIN fixed_customers fc ON fc.id = fd.fixed_customer_id
       JOIN fixed_groups fg ON fg.id = fc.group_id
       JOIN customers c ON c.id = fd.customer_id
       WHERE fd.status IN ('OVERDUE', 'PARTIALLY_PAID', 'PENDING')
       UNION ALL
       SELECT 'BID' as chit_category, md.id as due_id, md.month_number, md.due_date,
              (md.installment_paise - md.amount_paid_paise) as balance_paise, md.status,
              c.id as customer_id, c.full_name as customer_name, c.customer_code, bg.group_name
       FROM member_dues md
       JOIN bid_group bg ON bg.id = md.bid_group_id
       JOIN customers c ON c.id = md.customer_id
       WHERE md.status IN ('OVERDUE', 'PARTIALLY_PAID', 'PENDING')
       ORDER BY due_date ASC
       LIMIT 6`,
    )
    .all();

  const recentActivities = db
    .prepare(
      `SELECT id, username, action, entity_type, entity_id, created_at
       FROM audit_logs
       ORDER BY id DESC
       LIMIT 8`,
    )
    .all();

  const hasDemoData =
    (
      db
        .prepare(
          `SELECT (SELECT COUNT(*) FROM customers WHERE is_demo = 1) +
                  (SELECT COUNT(*) FROM fixed_groups WHERE is_demo = 1) +
                  (SELECT COUNT(*) FROM bid_group WHERE is_demo = 1) as cnt`,
        )
        .get() as { cnt: number }
    ).cnt > 0;

  const kycSummary = {
    verifiedCount: (
      db.prepare(`SELECT COUNT(*) as cnt FROM customers WHERE kyc_status = 'VERIFIED'`).get() as {
        cnt: number;
      }
    ).cnt,
    pendingVerificationCount: (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM customers WHERE kyc_status IN ('PENDING_VERIFICATION', 'UNDER_REVIEW')`,
        )
        .get() as { cnt: number }
    ).cnt,
    rejectedDocumentsCount: (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM customer_documents WHERE is_current = 1 AND upload_status != 'REMOVED' AND verification_status = 'REJECTED'`,
        )
        .get() as { cnt: number }
    ).cnt,
    incompleteCount: (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM customers WHERE kyc_status IN ('NOT_SUBMITTED', 'INCOMPLETE')`,
        )
        .get() as { cnt: number }
    ).cnt,
  };

  const kycPendingQueue = db
    .prepare(
      `SELECT c.id as customer_id, c.customer_code, c.full_name as customer_name, c.kyc_status,
              MAX(cd.uploaded_at) as submitted_date,
              COUNT(cd.id) as document_count,
              SUM(CASE WHEN cd.verification_status = 'APPROVED' THEN 1 ELSE 0 END) as approved_count,
              SUM(CASE WHEN cd.verification_status = 'REJECTED' THEN 1 ELSE 0 END) as rejected_count,
              GROUP_CONCAT(cd.document_type, ', ') as document_types
       FROM customers c
       JOIN customer_documents cd ON cd.customer_id = c.id AND cd.is_current = 1 AND cd.upload_status != 'REMOVED'
       GROUP BY c.id
       ORDER BY MAX(cd.uploaded_at) DESC
       LIMIT 20`,
    )
    .all();

  res.json({
    metrics: {
      totalCustomers,
      activeChitGroups: activeFixedGroups + activeBidGroups,
      activeFixedGroups,
      activeBidGroups,
      totalCollectionPaise: totalCollection,
      totalOutstandingPaise: fixedOutstanding + bidOutstanding,
      totalPayoutsPaise: totalPayouts,
      pendingPaymentsCount: fixedPendingCount + bidPendingCount,
    },
    charts: {
      monthlyCollection,
      monthlyPayouts,
      paymentStatusDistribution,
      chitComparison: {
        fixed: { members: fixedMembersCount, collectedPaise: fixedCollected, groups: activeFixedGroups },
        bid: { members: bidMembersCount, collectedPaise: bidCollected, groups: activeBidGroups },
      },
    },
    lists: {
      recentPayments,
      upcomingPayouts,
      recentCustomers,
      pendingPaymentAlerts,
      recentActivities,
    },
    kyc: {
      summary: kycSummary,
      queue: kycPendingQueue,
    },
    hasDemoData,
  });
});
