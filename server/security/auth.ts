import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from '../db/database';
import type { AuthUser, PermissionKey, UserRoleName } from '../../shared/types';

const SESSION_COOKIE_NAME = 'chitflow_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

const DEV_PREVIEW_FALLBACK_PERMISSIONS: PermissionKey[] = [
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

/**
 * Development preview bypass is strictly limited to local non-production, non-test runs.
 */
export function isLocalDevPreviewAllowed(): boolean {
  return (
    process.env.NODE_ENV !== 'production' &&
    process.env.NODE_ENV !== 'test' &&
    !process.env.VERCEL &&
    !process.env.VERCEL_ENV
  );
}

export function getActorUserId(user?: AuthUser | null): number | null {
  return user && user.id > 0 ? user.id : null;
}

function loadDevPreviewUser(): AuthUser {
  const existing = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.email, u.role_id, u.is_active, u.last_login_at, u.created_at,
              r.name as role_name, r.display_name as role_display_name, r.permissions_json
       FROM users u
       JOIN user_roles r ON r.id = u.role_id
       WHERE u.is_active = 1
       ORDER BY CASE WHEN r.name = 'SUPER_ADMIN' THEN 0 ELSE 1 END, u.id ASC
       LIMIT 1`,
    )
    .get() as
    | {
        id: number;
        username: string;
        full_name: string;
        email: string;
        role_id: number;
        is_active: number;
        last_login_at: string | null;
        created_at: string;
        role_name: UserRoleName;
        role_display_name: string;
        permissions_json: string;
      }
    | undefined;

  if (existing) {
    return {
      id: existing.id,
      username: existing.username,
      fullName: existing.full_name,
      email: existing.email,
      roleId: existing.role_id,
      roleName: existing.role_name,
      roleDisplayName: `${existing.role_display_name} (Dev Preview)`,
      permissions: JSON.parse(existing.permissions_json) as PermissionKey[],
      isActive: true,
      lastLoginAt: existing.last_login_at,
      createdAt: existing.created_at,
    };
  }

  return {
    id: 0,
    username: 'dev-preview',
    fullName: 'Development Preview Admin',
    email: 'preview@localhost.local',
    roleId: 0,
    roleName: 'SUPER_ADMIN',
    roleDisplayName: 'Development Preview',
    permissions: DEV_PREVIEW_FALLBACK_PERMISSIONS,
    isActive: true,
    lastLoginAt: null,
    createdAt: new Date().toISOString(),
  };
}

// Ephemeral fallback secret for local dev only if SESSION_SECRET is unset
const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env.SESSION_SECRET || EPHEMERAL_SECRET;
}

export function hashPassword(plainText: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainText, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(plainText: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const expected = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(plainText, salt, 64);
  if (expected.length !== derived.length) return false;
  return crypto.timingSafeEqual(expected, derived);
}

interface SessionPayload {
  userId: number;
  exp: number;
}

export function createSessionToken(userId: number): string {
  const payload: SessionPayload = {
    userId,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.userId || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  });
}

export function loadUserById(userId: number): AuthUser | null {
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.email, u.role_id, u.is_active, u.last_login_at, u.created_at,
              r.name as role_name, r.display_name as role_display_name, r.permissions_json
       FROM users u
       JOIN user_roles r ON r.id = u.role_id
       WHERE u.id = ?`,
    )
    .get(userId) as
    | {
        id: number;
        username: string;
        full_name: string;
        email: string;
        role_id: number;
        is_active: number;
        last_login_at: string | null;
        created_at: string;
        role_name: UserRoleName;
        role_display_name: string;
        permissions_json: string;
      }
    | undefined;

  if (!row || !row.is_active) return null;

  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    email: row.email,
    roleId: row.role_id,
    roleName: row.role_name,
    roleDisplayName: row.role_display_name,
    permissions: JSON.parse(row.permissions_json) as PermissionKey[],
    isActive: Boolean(row.is_active),
    lastLoginAt: row.last_login_at,
    createdAt: row.created_at,
  };
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  const token = cookieToken || bearerToken;

  if (!token) {
    if (isLocalDevPreviewAllowed() && req.headers['x-dev-preview'] === '1') {
      req.user = loadDevPreviewUser();
      next();
      return;
    }
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }

  const user = loadUserById(payload.userId);
  if (!user) {
    res.status(401).json({ error: 'Account inactive or not found' });
    return;
  }

  req.user = user;
  next();
}

export function requirePermission(permission: PermissionKey) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!req.user.permissions.includes(permission)) {
      res.status(403).json({ error: `Forbidden: missing permission '${permission}'` });
      return;
    }
    next();
  };
}

export function recordAuditLog(params: {
  user?: AuthUser | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}): void {
  db.prepare(
    `INSERT INTO audit_logs (user_id, username, action, entity_type, entity_id, details_json, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    getActorUserId(params.user),
    params.user?.username ?? 'SYSTEM',
    params.action,
    params.entityType,
    params.entityId !== undefined && params.entityId !== null ? String(params.entityId) : null,
    JSON.stringify(params.details ?? {}),
    params.ipAddress ?? null,
  );
}
