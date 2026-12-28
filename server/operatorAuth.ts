import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { OperatorRole, WorkspaceViewId } from '../src/types/agent';

export const ALL_WORKSPACE_VIEWS: WorkspaceViewId[] = [
  'operations',
  'leads',
  'customers',
  'studio',
  'telecmi',
  'sip_trunk',
  'billing',
  'history',
  'settings',
];

export const DEFAULT_OPERATOR_VIEWS: WorkspaceViewId[] = [
  'operations',
  'leads',
  'customers',
  'history',
];

export interface StaffAccountRecord {
  id: string;
  username: string;
  displayName: string;
  role: OperatorRole;
  allowedViews: WorkspaceViewId[];
  active: boolean;
  salt: string;
  hash: string;
  createdAt: string;
}

export interface StaffAccountPublic {
  id: string;
  username: string;
  displayName: string;
  role: OperatorRole;
  allowedViews: WorkspaceViewId[];
  active: boolean;
  createdAt: string;
}

export interface OperatorAuthSession {
  userId: string;
  username: string;
  displayName: string;
  role: OperatorRole;
  allowedViews: WorkspaceViewId[];
  source: 'env_admin' | 'account';
  exp: number;
}

export interface OperatorAuthStatus {
  authRequired: boolean;
  envAdminConfigured: boolean;
  accountCount: number;
  canClaimAdmin: boolean;
}

const DATA_DIR = path.resolve('data');
const AUTH_FILE = path.join(DATA_DIR, 'operator-auth.json');
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const SCRYPT_KEYLEN = 64;

// Purely in-memory fallback signing key (never hardcoded or written to disk)
const SESSION_SIGNING_SECRET =
  process.env.OPERATOR_SESSION_SECRET?.trim() ||
  crypto.randomBytes(32).toString('hex');

interface StoredAuthFile {
  accounts: StaffAccountRecord[];
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function sanitizeAllowedViews(raw: unknown, role: OperatorRole): WorkspaceViewId[] {
  if (role === 'admin') {
    return [...ALL_WORKSPACE_VIEWS];
  }
  if (!Array.isArray(raw)) {
    return [...DEFAULT_OPERATOR_VIEWS];
  }
  const allowedSet = new Set<string>(ALL_WORKSPACE_VIEWS);
  const filtered = Array.from(
    new Set(
      raw.filter((v): v is WorkspaceViewId => typeof v === 'string' && allowedSet.has(v))
    )
  );
  return filtered.length > 0 ? filtered : ['operations'];
}

function normalizeAccount(raw: StaffAccountRecord): StaffAccountRecord {
  const role: OperatorRole = raw.role === 'admin' ? 'admin' : 'operator';
  return {
    ...raw,
    role,
    allowedViews: sanitizeAllowedViews(raw.allowedViews, role),
    active: raw.active !== false,
  };
}

function loadAuthFile(): StoredAuthFile {
  try {
    if (!fs.existsSync(AUTH_FILE)) {
      return { accounts: [] };
    }
    const raw = fs.readFileSync(AUTH_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredAuthFile>;
    if (Array.isArray(parsed.accounts)) {
      return {
        accounts: parsed.accounts
          .filter(
            (a): a is StaffAccountRecord =>
              Boolean(
                a &&
                  typeof a.id === 'string' &&
                  typeof a.username === 'string' &&
                  typeof a.hash === 'string' &&
                  typeof a.salt === 'string'
              )
          )
          .map(normalizeAccount),
      };
    }
  } catch {
    // ignore corrupt auth store
  }
  return { accounts: [] };
}

function saveAuthFile(data: StoredAuthFile): void {
  ensureDataDir();
  const tmpPath = `${AUTH_FILE}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, AUTH_FILE);
}

function hashPassword(password: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, SCRYPT_KEYLEN).toString('hex');
  return { salt: actualSalt, hash: derived };
}

function verifyPassword(password: string, salt: string, expectedHex: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function timingSafeTextEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sanitizeUsername(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._@-]/g, '')
    .slice(0, 48);
}

function sanitizeDisplayName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const clean = raw.replace(/[\r\n\t<>"]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.slice(0, 40) || fallback;
}

function getEnvAdminPasscode(): string {
  return process.env.OPERATOR_ADMIN_PASSCODE?.trim() || '';
}

function toPublicAccount(record: StaffAccountRecord): StaffAccountPublic {
  return {
    id: record.id,
    username: record.username,
    displayName: record.displayName,
    role: record.role,
    allowedViews: record.allowedViews,
    active: record.active,
    createdAt: record.createdAt,
  };
}

export function getOperatorAuthStatus(): OperatorAuthStatus {
  const envAdminConfigured = getEnvAdminPasscode().length > 0;
  const { accounts } = loadAuthFile();
  const accountCount = accounts.length;
  const authRequired = envAdminConfigured || accountCount > 0;
  return {
    authRequired,
    envAdminConfigured,
    accountCount,
    canClaimAdmin: !authRequired,
  };
}

export function isOperatorAuthRequired(): boolean {
  return getOperatorAuthStatus().authRequired;
}

export function listStaffAccounts(): StaffAccountPublic[] {
  return loadAuthFile().accounts.map(toPublicAccount);
}

export function signOperatorSession(session: Omit<OperatorAuthSession, 'exp'>): {
  token: string;
  session: OperatorAuthSession;
} {
  const fullSession: OperatorAuthSession = {
    ...session,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(fullSession), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return {
    token: `${payloadB64}.${sig}`,
    session: fullSession,
  };
}

export function verifyOperatorToken(rawToken: string | null | undefined): OperatorAuthSession | null {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const token = rawToken.trim();
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(payloadB64)
    .digest('base64url');

  if (!timingSafeTextEqual(expectedSig, providedSig)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as OperatorAuthSession;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    if (parsed.source === 'env_admin') {
      if (!getEnvAdminPasscode()) return null;
      return {
        ...parsed,
        role: 'admin',
        allowedViews: [...ALL_WORKSPACE_VIEWS],
      };
    }
    // Verify live account status & permissions so disabling/updating takes effect immediately
    const { accounts } = loadAuthFile();
    const match = accounts.find((a) => a.id === parsed.userId);
    if (!match || !match.active) return null;
    return {
      userId: match.id,
      username: match.username,
      displayName: match.displayName,
      role: match.role,
      allowedViews: match.allowedViews,
      source: 'account',
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function extractBearerToken(authHeader: unknown): string | null {
  if (typeof authHeader !== 'string') return null;
  if (!authHeader.toLowerCase().startsWith('bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token || null;
}

export function claimInitialAdminAccount(input: {
  username?: unknown;
  displayName?: unknown;
  password?: unknown;
}):
  | { ok: true; token: string; session: OperatorAuthSession }
  | { ok: false; status: number; error: string } {
  const status = getOperatorAuthStatus();
  if (!status.canClaimAdmin) {
    return {
      ok: false,
      status: 409,
      error: status.envAdminConfigured
        ? 'Admin login is already managed by OPERATOR_ADMIN_PASSCODE on the server.'
        : 'Staff login has already been initialized. Please sign in with your admin account.',
    };
  }

  const username = sanitizeUsername(input.username || 'admin');
  const password = typeof input.password === 'string' ? input.password : '';
  const displayName = sanitizeDisplayName(input.displayName, username || 'Admin');

  if (username.length < 3) {
    return { ok: false, status: 400, error: 'Username must be at least 3 characters.' };
  }
  if (password.length < 8) {
    return { ok: false, status: 400, error: 'Choose a password with at least 8 characters.' };
  }

  const { salt, hash } = hashPassword(password);
  const record: StaffAccountRecord = {
    id: `op_${crypto.randomBytes(6).toString('hex')}`,
    username,
    displayName,
    role: 'admin',
    allowedViews: [...ALL_WORKSPACE_VIEWS],
    active: true,
    salt,
    hash,
    createdAt: new Date().toISOString(),
  };

  saveAuthFile({ accounts: [record] });
  const signed = signOperatorSession({
    userId: record.id,
    username: record.username,
    displayName: record.displayName,
    role: record.role,
    allowedViews: record.allowedViews,
    source: 'account',
  });
  return { ok: true, ...signed };
}

export function authenticateOperator(input: {
  username?: unknown;
  password?: unknown;
  displayName?: unknown;
}): { ok: true; token: string; session: OperatorAuthSession } | { ok: false; error: string } {
  const password = typeof input.password === 'string' ? input.password : '';
  const username = sanitizeUsername(input.username);
  if (!password) {
    return { ok: false, error: 'Enter your password or admin passcode.' };
  }

  const envPasscode = getEnvAdminPasscode();
  // Configured process.env passcode always overrides any claimed fallback hash
  if (envPasscode && (!username || username === 'admin')) {
    if (timingSafeTextEqual(password, envPasscode)) {
      const displayName = sanitizeDisplayName(input.displayName, 'Admin');
      const signed = signOperatorSession({
        userId: 'env_admin',
        username: 'admin',
        displayName,
        role: 'admin',
        allowedViews: [...ALL_WORKSPACE_VIEWS],
        source: 'env_admin',
      });
      return { ok: true, ...signed };
    }
  }

  const { accounts } = loadAuthFile();
  const account = accounts.find((a) => a.username === username);
  if (account && verifyPassword(password, account.salt, account.hash)) {
    if (!account.active) {
      return { ok: false, error: 'This account has been disabled by an administrator.' };
    }
    const signed = signOperatorSession({
      userId: account.id,
      username: account.username,
      displayName: account.displayName,
      role: account.role,
      allowedViews: account.allowedViews,
      source: 'account',
    });
    return { ok: true, ...signed };
  }

  return { ok: false, error: 'Invalid username or password.' };
}

export function createStaffAccount(input: {
  username?: unknown;
  displayName?: unknown;
  password?: unknown;
  role?: unknown;
  allowedViews?: unknown;
  active?: unknown;
}): { ok: true; account: StaffAccountPublic } | { ok: false; status: number; error: string } {
  const username = sanitizeUsername(input.username);
  const password = typeof input.password === 'string' ? input.password : '';
  const role: OperatorRole = input.role === 'admin' ? 'admin' : 'operator';
  const displayName = sanitizeDisplayName(input.displayName, username);

  if (username.length < 3) {
    return {
      ok: false,
      status: 400,
      error: 'Username must be at least 3 characters (letters, numbers, ., _, -, @).',
    };
  }
  if (username === 'admin' && getEnvAdminPasscode()) {
    return {
      ok: false,
      status: 409,
      error: 'The "admin" username is reserved by OPERATOR_ADMIN_PASSCODE.',
    };
  }
  if (password.length < 8) {
    return { ok: false, status: 400, error: 'Password must be at least 8 characters.' };
  }

  const data = loadAuthFile();
  if (data.accounts.some((a) => a.username === username)) {
    return { ok: false, status: 409, error: `Staff username "${username}" already exists.` };
  }

  const { salt, hash } = hashPassword(password);
  const record: StaffAccountRecord = {
    id: `op_${crypto.randomBytes(6).toString('hex')}`,
    username,
    displayName,
    role,
    allowedViews: sanitizeAllowedViews(input.allowedViews, role),
    active: input.active !== false,
    salt,
    hash,
    createdAt: new Date().toISOString(),
  };
  data.accounts.push(record);
  saveAuthFile(data);

  return { ok: true, account: toPublicAccount(record) };
}

export function updateStaffAccount(
  id: string,
  requesterUserId: string,
  input: {
    displayName?: unknown;
    role?: unknown;
    allowedViews?: unknown;
    active?: unknown;
    password?: unknown;
  }
): { ok: true; account: StaffAccountPublic } | { ok: false; status: number; error: string } {
  const data = loadAuthFile();
  const idx = data.accounts.findIndex((a) => a.id === id);
  if (idx < 0) {
    return { ok: false, status: 404, error: 'Staff account not found.' };
  }

  const current = data.accounts[idx];
  const nextRole: OperatorRole =
    input.role === 'admin' || input.role === 'operator' ? input.role : current.role;
  const nextActive =
    typeof input.active === 'boolean' ? input.active : current.active;

  // Prevent locking yourself out
  if (current.id === requesterUserId) {
    if (!nextActive) {
      return { ok: false, status: 400, error: 'You cannot disable your own signed-in account.' };
    }
    if (nextRole !== 'admin') {
      return { ok: false, status: 400, error: 'You cannot remove Admin role from your own account.' };
    }
  }

  let nextSalt = current.salt;
  let nextHash = current.hash;
  if (typeof input.password === 'string' && input.password.length > 0) {
    if (input.password.length < 8) {
      return { ok: false, status: 400, error: 'New password must be at least 8 characters.' };
    }
    const hashed = hashPassword(input.password);
    nextSalt = hashed.salt;
    nextHash = hashed.hash;
  }

  const updated: StaffAccountRecord = {
    ...current,
    displayName:
      input.displayName !== undefined
        ? sanitizeDisplayName(input.displayName, current.displayName)
        : current.displayName,
    role: nextRole,
    allowedViews:
      input.allowedViews !== undefined || nextRole !== current.role
        ? sanitizeAllowedViews(input.allowedViews ?? current.allowedViews, nextRole)
        : current.allowedViews,
    active: nextActive,
    salt: nextSalt,
    hash: nextHash,
  };

  data.accounts[idx] = updated;
  saveAuthFile(data);
  return { ok: true, account: toPublicAccount(updated) };
}

export function deleteStaffAccount(
  id: string,
  requesterUserId: string
): { ok: true } | { ok: false; status: number; error: string } {
  const data = loadAuthFile();
  const idx = data.accounts.findIndex((a) => a.id === id);
  if (idx < 0) {
    return { ok: false, status: 404, error: 'Staff account not found.' };
  }
  if (data.accounts[idx].id === requesterUserId) {
    return {
      ok: false,
      status: 400,
      error: 'You cannot delete the account you are currently signed in with.',
    };
  }
  data.accounts.splice(idx, 1);
  saveAuthFile(data);
  return { ok: true };
}
