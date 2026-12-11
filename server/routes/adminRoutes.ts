import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/database';
import {
  getActorUserId,
  hashPassword,
  recordAuditLog,
  requireAuth,
  requirePermission,
  type AuthenticatedRequest,
} from '../security/auth';
import { clearDemoData, seedDemoData } from '../services/demoSeedService';
import type { PermissionKey } from '../../shared/types';

export const adminRouter = Router();

// --- Notifications ---
adminRouter.get('/notifications', requireAuth, requirePermission('notifications.view'), (_req, res) => {
  const notifications = db
    .prepare('SELECT * FROM notifications ORDER BY is_read ASC, id DESC LIMIT 100')
    .all();
  const unreadCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM notifications WHERE is_read = 0').get() as { cnt: number }
  ).cnt;
  res.json({ notifications, unreadCount });
});

adminRouter.post(
  '/notifications/generate-reminders',
  requireAuth,
  requirePermission('notifications.manage'),
  (req: AuthenticatedRequest, res) => {
    const today = new Date().toISOString().slice(0, 10);
    const overdueFixed = db
      .prepare(
        `SELECT fd.id, fd.month_number, fd.due_date, (fd.installment_paise - fd.amount_paid_paise) as bal, c.full_name
         FROM fixed_dues fd
         JOIN customers c ON c.id = fd.customer_id
         WHERE fd.status IN ('PENDING', 'PARTIALLY_PAID', 'OVERDUE') AND fd.due_date <= ?
         LIMIT 20`,
      )
      .all(today) as Array<{ id: number; month_number: number; due_date: string; bal: number; full_name: string }>;

    let created = 0;
    for (const row of overdueFixed) {
      const exists = db
        .prepare(
          `SELECT id FROM notifications WHERE related_entity_type = 'fixed_dues' AND related_entity_id = ? AND is_read = 0`,
        )
        .get(row.id);
      if (!exists) {
        db.prepare(
          `INSERT INTO notifications (type, title, message, severity, related_entity_type, related_entity_id)
           VALUES ('OVERDUE_ALERT', ?, ?, 'WARNING', 'fixed_dues', ?)`,
        ).run(
          `Overdue Fixed Chit Due — ${row.full_name}`,
          `Month ${row.month_number} due on ${row.due_date} has ₹${(row.bal / 100).toLocaleString('en-IN')} pending.`,
          row.id,
        );
        created += 1;
      }
    }

    recordAuditLog({
      user: req.user,
      action: 'NOTIFICATIONS_GENERATED',
      entityType: 'notifications',
      details: { createdCount: created },
      ipAddress: req.ip,
    });

    res.json({ created });
  },
);

adminRouter.patch(
  '/notifications/:id/read',
  requireAuth,
  requirePermission('notifications.view'),
  (req, res) => {
    const id = Number(req.params.id);
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(id);
    res.json({ ok: true });
  },
);

adminRouter.post(
  '/notifications/read-all',
  requireAuth,
  requirePermission('notifications.view'),
  (_req, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE is_read = 0').run();
    res.json({ ok: true });
  },
);

// --- User Management & Role Permissions ---
adminRouter.get('/users', requireAuth, requirePermission('users.manage'), (_req, res) => {
  const users = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.email, u.role_id, u.is_active, u.last_login_at, u.created_at,
              r.name as role_name, r.display_name as role_display_name
       FROM users u
       JOIN user_roles r ON r.id = u.role_id
       ORDER BY u.id ASC`,
    )
    .all();

  const roles = db.prepare('SELECT * FROM user_roles ORDER BY id ASC').all() as Array<{
    id: number;
    name: string;
    display_name: string;
    description: string;
    permissions_json: string;
  }>;

  res.json({
    users,
    roles: roles.map((r) => ({
      ...r,
      permissions: JSON.parse(r.permissions_json) as PermissionKey[],
    })),
  });
});

adminRouter.post('/users', requireAuth, requirePermission('users.manage'), (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    fullName: z.string().min(2).max(150),
    username: z.string().min(3).max(60).regex(/^[a-zA-Z0-9_.-]+$/),
    email: z.string().email(),
    password: z.string().min(8).max(128),
    roleId: z.number().int().positive(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid user payload', issues: parsed.error.issues });
    return;
  }

  const d = parsed.data;
  const dup = db
    .prepare('SELECT id FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?')
    .get(d.username.toLowerCase(), d.email.toLowerCase());
  if (dup) {
    res.status(409).json({ error: 'Username or email is already registered.' });
    return;
  }

  const result = db
    .prepare(
      `INSERT INTO users (username, full_name, email, password_hash, role_id, is_active)
       VALUES (?, ?, ?, ?, ?, 1)`,
    )
    .run(d.username.trim().toLowerCase(), d.fullName.trim(), d.email.trim().toLowerCase(), hashPassword(d.password), d.roleId);

  const createdId = Number(result.lastInsertRowid);
  recordAuditLog({
    user: req.user,
    action: 'ADMIN_USER_CREATED',
    entityType: 'users',
    entityId: createdId,
    details: { username: d.username.toLowerCase(), roleId: d.roleId },
    ipAddress: req.ip,
  });

  res.status(201).json({ id: createdId });
});

adminRouter.patch(
  '/users/:id/status',
  requireAuth,
  requirePermission('users.manage'),
  (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    if (id === req.user!.id) {
      res.status(400).json({ error: 'You cannot deactivate your own active session account.' });
      return;
    }
    const schema = z.object({ isActive: z.boolean() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid status' });
      return;
    }

    db.prepare(`UPDATE users SET is_active = ?, updated_at = datetime('now') WHERE id = ?`).run(
      parsed.data.isActive ? 1 : 0,
      id,
    );

    recordAuditLog({
      user: req.user,
      action: 'ADMIN_USER_STATUS_CHANGED',
      entityType: 'users',
      entityId: id,
      details: { isActive: parsed.data.isActive },
      ipAddress: req.ip,
    });

    res.json({ ok: true });
  },
);

adminRouter.put(
  '/roles/:id/permissions',
  requireAuth,
  requirePermission('users.manage'),
  (req: AuthenticatedRequest, res) => {
    const roleId = Number(req.params.id);
    const role = db.prepare('SELECT id, name FROM user_roles WHERE id = ?').get(roleId) as
      | { id: number; name: string }
      | undefined;
    if (!role) {
      res.status(404).json({ error: 'Role not found' });
      return;
    }
    if (role.name === 'SUPER_ADMIN') {
      res.status(400).json({ error: 'Super Admin role retains full system access.' });
      return;
    }

    const schema = z.object({ permissions: z.array(z.string()).min(1) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Permissions list required' });
      return;
    }

    db.prepare(`UPDATE user_roles SET permissions_json = ?, updated_at = datetime('now') WHERE id = ?`).run(
      JSON.stringify(parsed.data.permissions),
      roleId,
    );

    recordAuditLog({
      user: req.user,
      action: 'ROLE_PERMISSIONS_UPDATED',
      entityType: 'user_roles',
      entityId: roleId,
      details: { permissionsCount: parsed.data.permissions.length },
      ipAddress: req.ip,
    });

    res.json({ ok: true });
  },
);

// --- Audit Logs ---
adminRouter.get('/audit-logs', requireAuth, requirePermission('audit.view'), (req, res) => {
  const action = String(req.query.action || '').trim();
  const limit = Math.min(200, Math.max(20, Number(req.query.limit || 100)));

  let where = 'WHERE 1=1';
  const params: (string | number)[] = [];
  if (action) {
    where += ' AND action LIKE ?';
    params.push(`%${action}%`);
  }
  params.push(limit);

  const logs = db
    .prepare(`SELECT * FROM audit_logs ${where} ORDER BY id DESC LIMIT ?`)
    .all(...params);
  res.json({ logs });
});

// --- Company & Financial Settings ---
adminRouter.get('/settings', requireAuth, (_req, res) => {
  const settings = db.prepare('SELECT * FROM company_settings LIMIT 1').get();
  res.json({ settings });
});

adminRouter.put(
  '/settings',
  requireAuth,
  requirePermission('settings.manage'),
  (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      companyName: z.string().min(2).max(180),
      companyLogoUrl: z.string().max(150000).optional().nullable(),
      address: z.string().min(2).max(400),
      phone: z.string().min(4).max(40),
      email: z.string().email(),
      dateFormat: z.enum(['DD/MM/YYYY', 'YYYY-MM-DD', 'DD-MMM-YYYY']),
      receiptPrefix: z.string().min(2).max(15),
      receiptFooterNote: z.string().max(500),
      defaultMemberCount: z.number().int().min(2).max(100),
      defaultRoundingPolicy: z.enum(['FLOOR', 'ROUND_HALF_UP', 'CEIL']),
      defaultCommissionBps: z.number().int().min(0).max(2000),
      defaultMaxBidBps: z.number().int().min(300).max(9000),
      enforceUniqueFixedWithdrawalMonth: z.boolean(),
      winnerReceivesDividend: z.boolean(),
      allowDuplicateBidWinners: z.boolean(),
      allowWithdrawalMonthChanges: z.boolean(),
      gstEnabled: z.boolean(),
      gstRateBps: z.number().int().min(0).max(2800),
      lateFeeEnabled: z.boolean(),
      lateFeeDescription: z.string().max(300),
      kycRequireBeforeChitEnrollment: z.boolean().optional(),
      kycRequireBeforePayout: z.boolean().optional(),
      kycMaxFileSizeBytes: z.number().int().min(524288).max(15728640).optional(),
      clientConfirmationsJson: z.string().optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid settings payload', issues: parsed.error.issues });
      return;
    }

    const d = parsed.data;
    db.prepare(
      `UPDATE company_settings
       SET company_name = ?, company_logo_url = ?, address = ?, phone = ?, email = ?,
           date_format = ?, receipt_prefix = ?, receipt_footer_note = ?,
           default_member_count = ?, default_rounding_policy = ?, default_commission_bps = ?,
           default_max_bid_bps = ?, enforce_unique_fixed_withdrawal_month = ?,
           winner_receives_dividend = ?, allow_duplicate_bid_winners = ?,
           allow_withdrawal_month_changes = ?, gst_enabled = ?, gst_rate_bps = ?,
           late_fee_enabled = ?, late_fee_description = ?,
           kyc_require_before_chit_enrollment = COALESCE(?, kyc_require_before_chit_enrollment),
           kyc_require_before_payout = COALESCE(?, kyc_require_before_payout),
           kyc_max_file_size_bytes = COALESCE(?, kyc_max_file_size_bytes),
           client_confirmations_json = COALESCE(?, client_confirmations_json),
           updated_at = datetime('now')
       WHERE id = (SELECT id FROM company_settings LIMIT 1)`,
    ).run(
      d.companyName.trim(),
      d.companyLogoUrl || null,
      d.address.trim(),
      d.phone.trim(),
      d.email.trim(),
      d.dateFormat,
      d.receiptPrefix.trim().toUpperCase(),
      d.receiptFooterNote.trim(),
      d.defaultMemberCount,
      d.defaultRoundingPolicy,
      d.defaultCommissionBps,
      d.defaultMaxBidBps,
      d.enforceUniqueFixedWithdrawalMonth ? 1 : 0,
      d.winnerReceivesDividend ? 1 : 0,
      d.allowDuplicateBidWinners ? 1 : 0,
      d.allowWithdrawalMonthChanges ? 1 : 0,
      d.gstEnabled ? 1 : 0,
      d.gstRateBps,
      d.lateFeeEnabled ? 1 : 0,
      d.lateFeeDescription.trim(),
      d.kycRequireBeforeChitEnrollment !== undefined
        ? d.kycRequireBeforeChitEnrollment
          ? 1
          : 0
        : null,
      d.kycRequireBeforePayout !== undefined ? (d.kycRequireBeforePayout ? 1 : 0) : null,
      d.kycMaxFileSizeBytes ?? null,
      d.clientConfirmationsJson ?? null,
    );

    recordAuditLog({
      user: req.user,
      action: 'SETTINGS_UPDATED',
      entityType: 'company_settings',
      details: { companyName: d.companyName, defaultMemberCount: d.defaultMemberCount },
      ipAddress: req.ip,
    });

    const settings = db.prepare('SELECT * FROM company_settings LIMIT 1').get();
    res.json({ settings });
  },
);

// --- Demo Data Endpoints (Explicitly labeled demo records only) ---
adminRouter.post(
  '/demo-data/seed',
  requireAuth,
  requirePermission('settings.manage'),
  (req: AuthenticatedRequest, res) => {
    const result = seedDemoData(getActorUserId(req.user));
    recordAuditLog({
      user: req.user,
      action: 'DEMO_DATA_SEEDED',
      entityType: 'system',
      details: result,
      ipAddress: req.ip,
    });
    res.json(result);
  },
);

adminRouter.post(
  '/demo-data/clear',
  requireAuth,
  requirePermission('settings.manage'),
  (req: AuthenticatedRequest, res) => {
    const result = clearDemoData();
    recordAuditLog({
      user: req.user,
      action: 'DEMO_DATA_CLEARED',
      entityType: 'system',
      ipAddress: req.ip,
    });
    res.json(result);
  },
);
