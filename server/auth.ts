import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db.ts';
import type { ApprovalStatus, EmployeeUser, UserRole } from '../src/shared/types.ts';

export const SESSION_COOKIE_NAME = 'cp_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days persistent login
const SESSION_REFRESH_THRESHOLD_MS = 1000 * 60 * 60 * 24 * 15; // Slide expiration when < 15 days left

declare global {
  var _cuttingPlannerSessionSecret: Buffer | undefined;
}

function getSessionSecret(): Buffer {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  if (!globalThis._cuttingPlannerSessionSecret) {
    try {
      const existing = db
        .prepare(`SELECT value FROM app_settings WHERE key = 'session_secret'`)
        .get() as { value: string } | undefined;
      if (existing?.value && /^[a-f0-9]{64}$/i.test(existing.value)) {
        globalThis._cuttingPlannerSessionSecret = Buffer.from(existing.value, 'hex');
      } else {
        const generated = crypto.randomBytes(32);
        db.prepare(`
          INSERT INTO app_settings (key, value) VALUES ('session_secret', ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `).run(generated.toString('hex'));
        globalThis._cuttingPlannerSessionSecret = generated;
      }
    } catch {
      globalThis._cuttingPlannerSessionSecret = crypto.randomBytes(32);
    }
  }
  return globalThis._cuttingPlannerSessionSecret;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (storedBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function signSessionId(sessionId: string): string {
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(sessionId)
    .digest('base64url');
  return `${sessionId}.${sig}`;
}

function verifySignedSessionId(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [sessionId, sig] = parts;
  if (!sessionId || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(sessionId)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  return sessionId;
}

export function createDbSession(employeeId: number, userAgent = ''): string {
  const sessionId = crypto.randomBytes(24).toString('base64url');
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;

  // Prune expired sessions opportunistically
  db.prepare(`DELETE FROM user_sessions WHERE expires_at <= ?`).run(now);

  db.prepare(`
    INSERT INTO user_sessions (id, employee_id, expires_at, last_seen_at, user_agent)
    VALUES (?, ?, ?, ?, ?)
  `).run(sessionId, employeeId, expiresAt, now, userAgent.slice(0, 240));

  return signSessionId(sessionId);
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] ?? '').toLowerCase();
  return req.secure || proto === 'https';
}

export function setSessionCookie(res: Response, req: Request, token: string): void {
  const secure = isHttpsRequest(req);
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
  ];
  if (secure) {
    // Allow cross-site embedded iframe persistence in HTTPS AI Studio preview
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res: Response, req: Request): void {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
  ];
  if (secure) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function extractTokenFromRequest(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice('Bearer '.length).trim();
    if (bearer) return bearer;
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return cookies[SESSION_COOKIE_NAME];
  }
  return null;
}

export function revokeSessionFromRequest(req: Request): void {
  const token = extractTokenFromRequest(req);
  if (!token) return;
  const sessionId = verifySignedSessionId(token);
  if (!sessionId) return;
  db.prepare(`DELETE FROM user_sessions WHERE id = ?`).run(sessionId);
}

interface DbEmployeeRow {
  id: number;
  name: string;
  email: string;
  password_hash: string;
  role: UserRole;
  active: number;
  approval_status?: ApprovalStatus;
  created_at: string;
}

export function toEmployeeUser(row: DbEmployeeRow): EmployeeUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    active: row.active === 1,
    approvalStatus: row.approval_status ?? 'APPROVED',
    createdAt: row.created_at,
  };
}

export function getAuthBootstrapStatus(): {
  needsAdminSetup: boolean;
  hasEnvAdminPasscode: boolean;
} {
  const envPasscode = process.env.ADMIN_PASSCODE?.trim() ?? '';
  const row = db
    .prepare(`SELECT COUNT(*) as count FROM employees WHERE role = 'ADMIN'`)
    .get() as { count: number };
  return {
    needsAdminSetup: row.count === 0 && envPasscode.length === 0,
    hasEnvAdminPasscode: envPasscode.length > 0,
  };
}

export async function claimFirstAdmin(
  name: string,
  loginId: string,
  password: string
): Promise<EmployeeUser> {
  const envPasscode = process.env.ADMIN_PASSCODE?.trim() ?? '';
  if (envPasscode.length > 0) {
    throw new Error('Administrator passcode is managed by environment configuration.');
  }
  const existingAdmin = db
    .prepare(`SELECT COUNT(*) as count FROM employees WHERE role = 'ADMIN'`)
    .get() as { count: number };
  if (existingAdmin.count > 0) {
    throw new Error('Administrator account has already been set up.');
  }

  const cleanId = loginId.trim().toLowerCase();
  const cleanName = name.trim();
  if (!cleanName || cleanId.length < 3 || password.length < 6) {
    throw new Error('Full name, User ID (min 3 chars), and password (min 6 chars) are required.');
  }

  const passwordHash = await hashPassword(password);
  const insert = db.prepare(`
    INSERT INTO employees (name, email, password_hash, role, active, approval_status)
    VALUES (?, ?, ?, 'ADMIN', 1, 'APPROVED')
  `);
  const info = insert.run(cleanName, cleanId, passwordHash);
  const created = db
    .prepare(`SELECT id, name, email, password_hash, role, active, approval_status, created_at FROM employees WHERE id = ?`)
    .get(info.lastInsertRowid) as DbEmployeeRow;
  return toEmployeeUser(created);
}

export async function registerPendingEmployee(
  name: string,
  loginId: string,
  password: string
): Promise<EmployeeUser> {
  const cleanId = loginId.trim().toLowerCase();
  const cleanName = name.trim();
  if (!cleanName || cleanId.length < 3 || password.length < 6) {
    throw new Error('Full name, User ID (min 3 characters), and password (min 6 characters) are required.');
  }
  if (/\s/.test(cleanId)) {
    throw new Error('User ID cannot contain spaces.');
  }

  const existing = db.prepare(`SELECT id, approval_status FROM employees WHERE email = ?`).get(cleanId) as
    | { id: number; approval_status: ApprovalStatus }
    | undefined;
  if (existing) {
    if (existing.approval_status === 'PENDING') {
      throw new Error('This User ID already has a pending request awaiting Administrator approval.');
    }
    throw new Error('This User ID is already registered. Choose a different ID or sign in.');
  }

  const passwordHash = await hashPassword(password);
  const info = db
    .prepare(`
      INSERT INTO employees (name, email, password_hash, role, active, approval_status)
      VALUES (?, ?, ?, 'EMPLOYEE', 0, 'PENDING')
    `)
    .run(cleanName, cleanId, passwordHash);

  const created = db
    .prepare(`SELECT id, name, email, password_hash, role, active, approval_status, created_at FROM employees WHERE id = ?`)
    .get(info.lastInsertRowid) as DbEmployeeRow;
  return toEmployeeUser(created);
}

export async function authenticateEmployee(
  loginIdInput: string,
  password: string,
  userAgent = ''
): Promise<{ user: EmployeeUser; token: string }> {
  const cleanId = loginIdInput.trim().toLowerCase();
  if (!cleanId || !password) {
    throw new Error('User ID and password are required.');
  }

  const envPasscode = process.env.ADMIN_PASSCODE?.trim() ?? '';
  let row = db
    .prepare(`SELECT id, name, email, password_hash, role, active, approval_status, created_at FROM employees WHERE email = ?`)
    .get(cleanId) as DbEmployeeRow | undefined;

  if (!row && envPasscode.length > 0 && timingSafeStringEqual(password, envPasscode)) {
    const adminCount = db
      .prepare(`SELECT COUNT(*) as count FROM employees WHERE role = 'ADMIN'`)
      .get() as { count: number };
    if (adminCount.count === 0) {
      const hash = await hashPassword(password);
      const displayName = cleanId.split('@')[0] || 'Administrator';
      const info = db
        .prepare(`INSERT INTO employees (name, email, password_hash, role, active, approval_status) VALUES (?, ?, ?, 'ADMIN', 1, 'APPROVED')`)
        .run(displayName, cleanId, hash);
      row = db
        .prepare(`SELECT id, name, email, password_hash, role, active, approval_status, created_at FROM employees WHERE id = ?`)
        .get(info.lastInsertRowid) as DbEmployeeRow;
    }
  }

  if (!row) {
    throw new Error('Invalid User ID or password.');
  }

  let valid = false;
  if (row.role === 'ADMIN' && envPasscode.length > 0 && timingSafeStringEqual(password, envPasscode)) {
    valid = true;
  } else {
    valid = await verifyPassword(password, row.password_hash);
  }

  if (!valid) {
    throw new Error('Invalid User ID or password.');
  }

  const status = row.approval_status ?? 'APPROVED';
  if (status === 'PENDING') {
    throw new Error('Your ID is waiting for Administrator approval before you can sign in.');
  }
  if (status === 'REJECTED') {
    throw new Error('Your access request was declined by the Administrator.');
  }
  if (row.active !== 1) {
    throw new Error('This account has been disabled. Contact the Administrator.');
  }

  const user = toEmployeeUser(row);
  const token = createDbSession(user.id, userAgent);
  return { user, token };
}

export interface AuthenticatedRequest extends Request {
  user?: EmployeeUser;
  sessionId?: string;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractTokenFromRequest(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const sessionId = verifySignedSessionId(token);
  if (!sessionId) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }

  const now = Date.now();
  const sessionRow = db
    .prepare(`SELECT id, employee_id, expires_at FROM user_sessions WHERE id = ?`)
    .get(sessionId) as { id: string; employee_id: number; expires_at: number } | undefined;

  if (!sessionRow || now > sessionRow.expires_at) {
    if (sessionRow) {
      db.prepare(`DELETE FROM user_sessions WHERE id = ?`).run(sessionRow.id);
    }
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }

  const row = db
    .prepare(`SELECT id, name, email, password_hash, role, active, approval_status, created_at FROM employees WHERE id = ?`)
    .get(sessionRow.employee_id) as DbEmployeeRow | undefined;

  if (!row || row.active !== 1 || (row.approval_status ?? 'APPROVED') !== 'APPROVED') {
    db.prepare(`DELETE FROM user_sessions WHERE id = ?`).run(sessionRow.id);
    res.status(401).json({ error: 'Account inactive, pending approval, or not found.' });
    return;
  }

  // Sliding 30-day renewal if less than 15 days remain
  if (sessionRow.expires_at - now < SESSION_REFRESH_THRESHOLD_MS) {
    const newExpiry = now + SESSION_TTL_MS;
    db.prepare(`UPDATE user_sessions SET expires_at = ?, last_seen_at = ? WHERE id = ?`).run(
      newExpiry,
      now,
      sessionRow.id
    );
    if (!req.headers.authorization) {
      setSessionCookie(res, req, token);
    }
  } else {
    db.prepare(`UPDATE user_sessions SET last_seen_at = ? WHERE id = ?`).run(now, sessionRow.id);
  }

  req.user = toEmployeeUser(row);
  req.sessionId = sessionRow.id;
  next();
}

export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'ADMIN') {
    res.status(403).json({ error: 'Administrator permission required.' });
    return;
  }
  next();
}
