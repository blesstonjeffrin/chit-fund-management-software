import { Router } from 'express';
import { z } from 'zod';
import { db, runInTransaction } from '../db/database';
import {
  clearSessionCookie,
  createSessionToken,
  hashPassword,
  loadUserById,
  recordAuditLog,
  requireAuth,
  requirePermission,
  setSessionCookie,
  verifyPassword,
  type AuthenticatedRequest,
} from '../security/auth';

export const authRouter = Router();

const setupSchema = z.object({
  superAdmin: z.object({
    fullName: z.string().min(2).max(150),
    username: z.string().min(3).max(60).regex(/^[a-zA-Z0-9_.-]+$/),
    email: z.string().email(),
    password: z.string().min(8).max(128),
  }),
  secondAdmin: z
    .object({
      fullName: z.string().min(2).max(150),
      username: z.string().min(3).max(60).regex(/^[a-zA-Z0-9_.-]+$/),
      email: z.string().email(),
      password: z.string().min(8).max(128),
    })
    .optional(),
});

const loginSchema = z.object({
  identifier: z.string().min(1),
  password: z.string().min(1),
});

authRouter.get('/status', (_req, res) => {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  res.json({ needsInitialSetup: row.cnt === 0 });
});

authRouter.post('/setup', (req, res) => {
  const existing = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  if (existing.cnt > 0) {
    res.status(409).json({ error: 'Initial setup has already been completed.' });
    return;
  }

  const parsed = setupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid setup details', issues: parsed.error.issues });
    return;
  }

  const { superAdmin, secondAdmin } = parsed.data;
  if (
    secondAdmin &&
    (secondAdmin.username.toLowerCase() === superAdmin.username.toLowerCase() ||
      secondAdmin.email.toLowerCase() === superAdmin.email.toLowerCase())
  ) {
    res.status(400).json({ error: 'Super Admin and Second Admin must have distinct usernames and emails.' });
    return;
  }

  const superRole = db.prepare('SELECT id FROM user_roles WHERE name = ?').get('SUPER_ADMIN') as {
    id: number;
  };
  const adminRole = db.prepare('SELECT id FROM user_roles WHERE name = ?').get('ADMIN') as {
    id: number;
  };

  const createdUserId = runInTransaction(() => {
    const insertUser = db.prepare(`
      INSERT INTO users (username, full_name, email, password_hash, role_id, is_active, last_login_at)
      VALUES (?, ?, ?, ?, ?, 1, datetime('now'))
    `);
    const res1 = insertUser.run(
      superAdmin.username.trim().toLowerCase(),
      superAdmin.fullName.trim(),
      superAdmin.email.trim().toLowerCase(),
      hashPassword(superAdmin.password),
      superRole.id,
    );

    if (secondAdmin) {
      insertUser.run(
        secondAdmin.username.trim().toLowerCase(),
        secondAdmin.fullName.trim(),
        secondAdmin.email.trim().toLowerCase(),
        hashPassword(secondAdmin.password),
        adminRole.id,
      );
    }
    return Number(res1.lastInsertRowid);
  });

  const user = loadUserById(createdUserId);
  if (!user) {
    res.status(500).json({ error: 'Failed to create initial administrator.' });
    return;
  }

  recordAuditLog({
    user,
    action: 'INITIAL_ADMIN_SETUP',
    entityType: 'users',
    entityId: user.id,
    details: { createdSecondAdmin: Boolean(secondAdmin) },
    ipAddress: req.ip,
  });

  const token = createSessionToken(user.id);
  setSessionCookie(res, token);
  res.status(201).json({ user });
});

authRouter.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Username/email and password are required.' });
    return;
  }

  const identifier = parsed.data.identifier.trim().toLowerCase();
  const userRow = db
    .prepare(
      `SELECT id, password_hash, is_active FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?`,
    )
    .get(identifier, identifier) as
    | { id: number; password_hash: string; is_active: number }
    | undefined;

  if (!userRow || !verifyPassword(parsed.data.password, userRow.password_hash)) {
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }

  if (!userRow.is_active) {
    res.status(403).json({ error: 'Your administrator account is currently deactivated.' });
    return;
  }

  db.prepare(`UPDATE users SET last_login_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`).run(
    userRow.id,
  );
  const user = loadUserById(userRow.id);
  if (!user) {
    res.status(401).json({ error: 'Account not available.' });
    return;
  }

  recordAuditLog({
    user,
    action: 'USER_LOGIN',
    entityType: 'users',
    entityId: user.id,
    ipAddress: req.ip,
  });

  const token = createSessionToken(user.id);
  setSessionCookie(res, token);
  res.json({ user });
});

authRouter.post('/logout', requireAuth, (req: AuthenticatedRequest, res) => {
  recordAuditLog({
    user: req.user,
    action: 'USER_LOGOUT',
    entityType: 'users',
    entityId: req.user?.id,
    ipAddress: req.ip,
  });
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

authRouter.post('/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'New password must be at least 8 characters.' });
    return;
  }

  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id) as {
    password_hash: string;
  };
  if (!verifyPassword(parsed.data.currentPassword, row.password_hash)) {
    res.status(400).json({ error: 'Current password is incorrect.' });
    return;
  }

  db.prepare(`UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`).run(
    hashPassword(parsed.data.newPassword),
    req.user!.id,
  );

  recordAuditLog({
    user: req.user,
    action: 'PASSWORD_CHANGED',
    entityType: 'users',
    entityId: req.user!.id,
    ipAddress: req.ip,
  });

  res.json({ ok: true });
});

authRouter.post(
  '/reset-user-password',
  requireAuth,
  requirePermission('users.manage'),
  (req: AuthenticatedRequest, res) => {
    const schema = z.object({
      userId: z.number().int().positive(),
      newPassword: z.string().min(8).max(128),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid userId and new password (min 8 chars) required.' });
      return;
    }

    const target = db.prepare('SELECT id, username FROM users WHERE id = ?').get(parsed.data.userId) as
      | { id: number; username: string }
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    db.prepare(`UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`).run(
      hashPassword(parsed.data.newPassword),
      target.id,
    );

    recordAuditLog({
      user: req.user,
      action: 'ADMIN_PASSWORD_RESET',
      entityType: 'users',
      entityId: target.id,
      details: { targetUsername: target.username },
      ipAddress: req.ip,
    });

    res.json({ ok: true });
  },
);
