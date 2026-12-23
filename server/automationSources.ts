import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import mysql from 'mysql2/promise';
import sql from 'mssql';
import type {
  AgentSourcesStatus,
  DatabaseEngineType,
  SourceLeadInboxItem,
} from '../src/types/agent';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const SOURCE_LEADS_FILE = path.join(DATA_DIR, 'source-leads.json');
const DEFAULT_SQLITE_FILE = path.join(DATA_DIR, 'agent-automation.sqlite');
const MAX_INBOX_LEADS = 500;

const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const ZOHO_MODULE_RE = /^[A-Za-z][A-Za-z0-9_]{1,48}$/;
const NUMERIC_ID_RE = /^[0-9]{4,36}$/;

const ALLOWED_ZOHO_ACCOUNTS_DOMAINS = new Set([
  'https://accounts.zoho.com',
  'https://accounts.zoho.in',
  'https://accounts.zoho.eu',
  'https://accounts.zoho.com.au',
  'https://accounts.zoho.jp',
  'https://accounts.zoho.sa',
  'https://accounts.zoho.ca',
]);

const ALLOWED_ZOHO_API_DOMAINS = new Set([
  'https://www.zohoapis.com',
  'https://www.zohoapis.in',
  'https://www.zohoapis.eu',
  'https://www.zohoapis.com.au',
  'https://www.zohoapis.jp',
  'https://www.zohoapis.sa',
  'https://www.zohoapis.ca',
]);

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  ensureDataDir();
  const tmp = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function timingSafeEqualsString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getPublicAppBaseUrl(fallbackOrigin?: string): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && envUrl !== 'MY_APP_URL') {
    return envUrl.replace(/\/+$/, '');
  }
  return (fallbackOrigin || 'http://localhost:3000').replace(/\/+$/, '');
}

/* ============================================================================
 * 1. ZOHO CRM OAUTH + REST API v6 CONNECTOR (Server-side secrets & memory tokens)
 * ========================================================================== */

interface ZohoTokenEntry {
  accessToken: string;
  refreshToken: string | null;
  apiDomain: string;
  expiresAt: number;
}

interface PendingOAuthState {
  agentId: string;
  redirectUri: string;
  createdAt: number;
}

const zohoTokensByAgent = new Map<string, ZohoTokenEntry>();
const pendingZohoStates = new Map<string, PendingOAuthState>();

function getZohoAccountsDomain(): string {
  const raw = (process.env.ZOHO_ACCOUNTS_DOMAIN || 'https://accounts.zoho.in')
    .trim()
    .replace(/\/+$/, '');
  return ALLOWED_ZOHO_ACCOUNTS_DOMAINS.has(raw) ? raw : 'https://accounts.zoho.in';
}

function defaultZohoApiDomain(accountsDomain: string): string {
  return accountsDomain.replace('://accounts.', '://www.zohoapis.');
}

export function isZohoConfigured(): boolean {
  return Boolean(
    process.env.ZOHO_CLIENT_ID?.trim() && process.env.ZOHO_CLIENT_SECRET?.trim()
  );
}

export function isZohoConnectedForAgent(agentId: string): boolean {
  return zohoTokensByAgent.has(agentId);
}

export function disconnectZohoForAgent(agentId: string): void {
  zohoTokensByAgent.delete(agentId);
}

export function createZohoAuthUrl(agentId: string, baseUrl: string): string {
  const clientId = process.env.ZOHO_CLIENT_ID?.trim();
  const clientSecret = process.env.ZOHO_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error(
      'Zoho CRM OAuth is not configured on this server. Add ZOHO_CLIENT_ID and ZOHO_CLIENT_SECRET in Settings -> Secrets.'
    );
  }

  // Prune stale states older than 10 minutes
  const now = Date.now();
  for (const [k, v] of pendingZohoStates.entries()) {
    if (now - v.createdAt > 10 * 60 * 1000) {
      pendingZohoStates.delete(k);
    }
  }

  const state = crypto.randomBytes(24).toString('hex');
  const redirectUri = `${baseUrl}/api/sources/zoho/callback`;
  pendingZohoStates.set(state, { agentId, redirectUri, createdAt: now });

  const accountsDomain = getZohoAccountsDomain();
  const params = new URLSearchParams({
    scope: 'ZohoCRM.modules.ALL,ZohoCRM.settings.modules.READ',
    client_id: clientId,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    redirect_uri: redirectUri,
    state,
  });

  return `${accountsDomain}/oauth/v2/auth?${params.toString()}`;
}

export async function completeZohoOAuthCallback(
  code: string,
  state: string
): Promise<{ agentId: string; apiDomain: string }> {
  const pending = pendingZohoStates.get(state);
  if (!pending) {
    throw new Error('Invalid or expired Zoho OAuth state. Please try connecting again.');
  }
  pendingZohoStates.delete(state);

  const clientId = process.env.ZOHO_CLIENT_ID?.trim();
  const clientSecret = process.env.ZOHO_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error('Zoho CRM client credentials are not configured.');
  }

  const accountsDomain = getZohoAccountsDomain();
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: pending.redirectUri,
    code,
  });

  const res = await fetch(`${accountsDomain}/oauth/v2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok || typeof data.access_token !== 'string') {
    throw new Error(
      typeof data.error === 'string'
        ? `Zoho OAuth failed: ${data.error}`
        : `Zoho token exchange failed (HTTP ${res.status}).`
    );
  }

  const rawApiDomain =
    typeof data.api_domain === 'string'
      ? data.api_domain.trim().replace(/\/+$/, '')
      : defaultZohoApiDomain(accountsDomain);
  const apiDomain = ALLOWED_ZOHO_API_DOMAINS.has(rawApiDomain)
    ? rawApiDomain
    : defaultZohoApiDomain(accountsDomain);
  const expiresInSec = Number(data.expires_in ?? 3600) || 3600;

  zohoTokensByAgent.set(pending.agentId, {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : null,
    apiDomain,
    expiresAt: Date.now() + Math.max(60, expiresInSec - 120) * 1000,
  });

  return { agentId: pending.agentId, apiDomain };
}

async function getValidZohoToken(agentId: string): Promise<ZohoTokenEntry> {
  const entry = zohoTokensByAgent.get(agentId);
  if (!entry) {
    throw new Error(
      'Zoho CRM is not connected for this agent. Click "Connect Zoho CRM" first.'
    );
  }
  if (Date.now() < entry.expiresAt) {
    return entry;
  }
  if (!entry.refreshToken) {
    zohoTokensByAgent.delete(agentId);
    throw new Error('Zoho CRM session expired. Please reconnect Zoho CRM.');
  }

  const clientId = process.env.ZOHO_CLIENT_ID?.trim();
  const clientSecret = process.env.ZOHO_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error('Zoho CRM credentials missing on server.');
  }

  const accountsDomain = getZohoAccountsDomain();
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: entry.refreshToken,
  });
  const res = await fetch(`${accountsDomain}/oauth/v2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok || typeof data.access_token !== 'string') {
    zohoTokensByAgent.delete(agentId);
    throw new Error('Could not refresh Zoho CRM access token. Please reconnect Zoho CRM.');
  }

  const expiresInSec = Number(data.expires_in ?? 3600) || 3600;
  const refreshed: ZohoTokenEntry = {
    ...entry,
    accessToken: data.access_token,
    expiresAt: Date.now() + Math.max(60, expiresInSec - 120) * 1000,
  };
  zohoTokensByAgent.set(agentId, refreshed);
  return refreshed;
}

export async function readZohoRecords(options: {
  agentId: string;
  moduleName: string;
  filterField?: string;
  filterValue?: string;
  limit?: number;
}): Promise<{ headers: string[]; rows: { rowId: string; values: Record<string, string> }[] }> {
  const mod = options.moduleName.trim() || 'Leads';
  if (!ZOHO_MODULE_RE.test(mod)) {
    throw new Error('Invalid Zoho CRM module name.');
  }
  const token = await getValidZohoToken(options.agentId);
  const perPage = Math.max(1, Math.min(25, Number(options.limit ?? 10) || 10));

  const url = `${token.apiDomain}/crm/v6/${encodeURIComponent(mod)}?per_page=${perPage}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Zoho-oauthtoken ${token.accessToken}`,
    },
  });

  if (res.status === 204) {
    return { headers: [], rows: [] };
  }
  const data = (await res.json()) as {
    data?: Record<string, unknown>[];
    message?: string;
  };
  if (!res.ok) {
    throw new Error(data.message || `Zoho CRM API error (HTTP ${res.status}).`);
  }

  const records = Array.isArray(data.data) ? data.data : [];
  const headerSet = new Set<string>();
  let rows = records.map((rec) => {
    const flat: Record<string, string> = {};
    for (const [k, v] of Object.entries(rec)) {
      if (v === null || v === undefined) {
        flat[k] = '';
      } else if (typeof v === 'object') {
        const maybeName = (v as Record<string, unknown>).name;
        flat[k] = typeof maybeName === 'string' ? maybeName : JSON.stringify(v);
      } else {
        flat[k] = String(v);
      }
      headerSet.add(k);
    }
    // Convenience aliases so templates like {{Phone}} / {{Customer Name}} work smoothly
    if (!flat.Phone && (flat.Mobile || flat.Phone)) {
      flat.Phone = flat.Phone || flat.Mobile || '';
    }
    if (!flat['Customer Name']) {
      const full = flat.Full_Name || [flat.First_Name, flat.Last_Name].filter(Boolean).join(' ');
      if (full) flat['Customer Name'] = full;
    }
    return {
      rowId: String(rec.id ?? ''),
      values: flat,
    };
  });

  const fField = options.filterField?.trim();
  const fVal = options.filterValue?.trim().toLowerCase();
  if (fField && fVal) {
    rows = rows.filter((r) => {
      const target = Object.entries(r.values).find(
        ([k]) => k.toLowerCase() === fField.toLowerCase()
      )?.[1];
      return (target ?? '').trim().toLowerCase() === fVal;
    });
  }

  const preferred = [
    'id',
    'Full_Name',
    'Last_Name',
    'Phone',
    'Mobile',
    'Email',
    'Lead_Status',
    'Lead_Source',
    'City',
    'Description',
  ];
  const orderedHeaders = [
    ...preferred.filter((h) => headerSet.has(h)),
    ...Array.from(headerSet).filter((h) => !preferred.includes(h)),
  ].slice(0, 16);

  return { headers: orderedHeaders, rows: rows.slice(0, perPage) };
}

export async function upsertZohoRecord(options: {
  agentId: string;
  moduleName: string;
  recordId?: string;
  fields: Record<string, string>;
}): Promise<{ id: string; action: 'created' | 'updated' }> {
  const mod = options.moduleName.trim() || 'Leads';
  if (!ZOHO_MODULE_RE.test(mod)) {
    throw new Error('Invalid Zoho CRM module name.');
  }
  const token = await getValidZohoToken(options.agentId);

  const sanitizedFields: Record<string, string> = {};
  for (const [k, v] of Object.entries(options.fields)) {
    const cleanKey = k.trim();
    if (!cleanKey || !IDENTIFIER_RE.test(cleanKey)) continue;
    sanitizedFields[cleanKey] = String(v ?? '').slice(0, 2000);
  }
  if (Object.keys(sanitizedFields).length === 0) {
    throw new Error('Provide at least one valid Zoho CRM field name.');
  }

  const recordId = options.recordId?.trim();
  if (recordId && !NUMERIC_ID_RE.test(recordId)) {
    throw new Error('Invalid Zoho CRM record ID.');
  }

  const isUpdate = Boolean(recordId);
  const url = isUpdate
    ? `${token.apiDomain}/crm/v6/${encodeURIComponent(mod)}/${encodeURIComponent(recordId!)}`
    : `${token.apiDomain}/crm/v6/${encodeURIComponent(mod)}`;

  const res = await fetch(url, {
    method: isUpdate ? 'PUT' : 'POST',
    headers: {
      Authorization: `Zoho-oauthtoken ${token.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ data: [sanitizedFields] }),
  });

  const data = (await res.json()) as {
    data?: { code?: string; details?: { id?: string }; message?: string }[];
    message?: string;
  };
  const first = data.data?.[0];
  if (!res.ok || (first?.code && first.code !== 'SUCCESS')) {
    throw new Error(
      first?.message || data.message || `Zoho CRM write failed (HTTP ${res.status}).`
    );
  }

  return {
    id: String(first?.details?.id || recordId || 'ok'),
    action: isUpdate ? 'updated' : 'created',
  };
}

/* ============================================================================
 * 2. EXTERNAL DATABASE CONNECTOR (MySQL, MSSQL, SQLite — 100% Parameterized)
 * ========================================================================== */

function resolveSqlitePath(): string {
  ensureDataDir();
  const custom = process.env.AUTOMATION_SQLITE_PATH?.trim();
  if (custom) {
    const resolved = path.resolve(custom);
    return resolved;
  }
  const defaultResolved = path.resolve(DEFAULT_SQLITE_FILE);
  if (!defaultResolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Resolved SQLite database path is outside the allowed data directory.');
  }
  return defaultResolved;
}

function openSqliteDb(): DatabaseSync {
  const dbPath = resolveSqlitePath();
  const parent = path.dirname(dbPath);
  if (!fs.existsSync(parent)) {
    fs.mkdirSync(parent, { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  // Ensure a clean starter table exists in the built-in SQLite file
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_enquiries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      agent_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT DEFAULT '',
      location TEXT DEFAULT '',
      event_type TEXT DEFAULT '',
      call_status TEXT DEFAULT 'Pending',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  return db;
}

export interface DatabaseTableSchema {
  name: string;
  columns: string[];
  primaryKey: string;
}

export async function listDatabaseTables(
  engine: DatabaseEngineType
): Promise<DatabaseTableSchema[]> {
  if (engine === 'sqlite') {
    const db = openSqliteDb();
    try {
      const tables = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC"
        )
        .all() as { name: string }[];
      const result: DatabaseTableSchema[] = [];
      for (const t of tables) {
        if (!IDENTIFIER_RE.test(t.name)) continue;
        const cols = db.prepare(`PRAGMA table_info("${t.name}")`).all() as {
          name: string;
          pk: number;
        }[];
        const colNames = cols.map((c) => c.name).filter((n) => IDENTIFIER_RE.test(n));
        const pk = cols.find((c) => c.pk === 1)?.name || colNames[0] || 'id';
        result.push({ name: t.name, columns: colNames, primaryKey: pk });
      }
      return result;
    } finally {
      db.close();
    }
  }

  if (engine === 'mysql') {
    const connUrl = process.env.AUTOMATION_MYSQL_URL?.trim();
    if (!connUrl) {
      throw new Error(
        'MySQL is not configured. Add AUTOMATION_MYSQL_URL (mysql://user:pass@host:3306/db) in Settings -> Secrets.'
      );
    }
    const conn = await mysql.createConnection(connUrl);
    try {
      const [rows] = await conn.execute(
        `SELECT TABLE_NAME, COLUMN_NAME, COLUMN_KEY
         FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
         ORDER BY TABLE_NAME, ORDINAL_POSITION`
      );
      const map = new Map<string, DatabaseTableSchema>();
      for (const r of rows as {
        TABLE_NAME: string;
        COLUMN_NAME: string;
        COLUMN_KEY: string;
      }[]) {
        if (!IDENTIFIER_RE.test(r.TABLE_NAME) || !IDENTIFIER_RE.test(r.COLUMN_NAME)) continue;
        let entry = map.get(r.TABLE_NAME);
        if (!entry) {
          entry = { name: r.TABLE_NAME, columns: [], primaryKey: '' };
          map.set(r.TABLE_NAME, entry);
        }
        entry.columns.push(r.COLUMN_NAME);
        if (r.COLUMN_KEY === 'PRI' && !entry.primaryKey) {
          entry.primaryKey = r.COLUMN_NAME;
        }
      }
      return Array.from(map.values()).map((e) => ({
        ...e,
        primaryKey: e.primaryKey || e.columns[0] || 'id',
      }));
    } finally {
      await conn.end();
    }
  }

  // MSSQL
  const mssqlUrl = process.env.AUTOMATION_MSSQL_URL?.trim();
  if (!mssqlUrl) {
    throw new Error(
      'Microsoft SQL Server (MSSQL) is not configured. Add AUTOMATION_MSSQL_URL in Settings -> Secrets.'
    );
  }
  const pool = await new sql.ConnectionPool(mssqlUrl).connect();
  try {
    const result = await pool.request().query(`
      SELECT TABLE_NAME, COLUMN_NAME
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = 'dbo'
      ORDER BY TABLE_NAME, ORDINAL_POSITION
    `);
    const map = new Map<string, DatabaseTableSchema>();
    for (const r of result.recordset as { TABLE_NAME: string; COLUMN_NAME: string }[]) {
      if (!IDENTIFIER_RE.test(r.TABLE_NAME) || !IDENTIFIER_RE.test(r.COLUMN_NAME)) continue;
      let entry = map.get(r.TABLE_NAME);
      if (!entry) {
        entry = { name: r.TABLE_NAME, columns: [], primaryKey: '' };
        map.set(r.TABLE_NAME, entry);
      }
      entry.columns.push(r.COLUMN_NAME);
    }
    return Array.from(map.values()).map((e) => ({
      ...e,
      primaryKey: e.columns.includes('id')
        ? 'id'
        : e.columns.includes('ID')
        ? 'ID'
        : e.columns[0] || 'id',
    }));
  } finally {
    await pool.close();
  }
}

async function resolveValidatedTable(
  engine: DatabaseEngineType,
  requestedTable: string
): Promise<DatabaseTableSchema> {
  const clean = requestedTable.trim();
  if (!IDENTIFIER_RE.test(clean)) {
    throw new Error('Invalid database table name.');
  }
  const tables = await listDatabaseTables(engine);
  const found = tables.find((t) => t.name === clean);
  if (!found) {
    throw new Error(`Table "${clean}" was not found in the connected ${engine.toUpperCase()} database.`);
  }
  return found;
}

function resolveValidatedColumn(schema: DatabaseTableSchema, colName: string): string | null {
  const target = colName.trim().toLowerCase();
  if (!target) return null;
  return schema.columns.find((c) => c.toLowerCase() === target) ?? null;
}

function normalizeDbRow(
  raw: Record<string, unknown>,
  primaryKey: string
): { rowId: string; values: Record<string, string> } {
  const values: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    values[k] = v === null || v === undefined ? '' : String(v);
  }
  // Convenience aliases for universal workflow templates
  if (!values.Phone && values.phone) values.Phone = values.phone;
  if (!values['Customer Name'] && values.customer_name) {
    values['Customer Name'] = values.customer_name;
  }
  if (!values['Call Status'] && values.call_status) {
    values['Call Status'] = values.call_status;
  }
  return {
    rowId: values[primaryKey] ?? '',
    values,
  };
}

export async function readDatabaseRows(options: {
  engine: DatabaseEngineType;
  table: string;
  filterColumn?: string;
  filterValue?: string;
  limit?: number;
}): Promise<{
  headers: string[];
  primaryKey: string;
  rows: { rowId: string; values: Record<string, string> }[];
}> {
  const schema = await resolveValidatedTable(options.engine, options.table);
  const limit = Math.max(1, Math.min(25, Number(options.limit ?? 10) || 10));
  const filterCol = options.filterColumn
    ? resolveValidatedColumn(schema, options.filterColumn)
    : null;
  const filterVal = options.filterValue?.trim() ?? '';

  if (options.engine === 'sqlite') {
    const db = openSqliteDb();
    try {
      let rawRows: Record<string, unknown>[];
      if (filterCol && filterVal) {
        const stmt = db.prepare(
          `SELECT * FROM "${schema.name}" WHERE "${filterCol}" = ? LIMIT ?`
        );
        rawRows = stmt.all(filterVal, limit) as Record<string, unknown>[];
      } else {
        const stmt = db.prepare(`SELECT * FROM "${schema.name}" LIMIT ?`);
        rawRows = stmt.all(limit) as Record<string, unknown>[];
      }
      return {
        headers: schema.columns,
        primaryKey: schema.primaryKey,
        rows: rawRows.map((r) => normalizeDbRow(r, schema.primaryKey)),
      };
    } finally {
      db.close();
    }
  }

  if (options.engine === 'mysql') {
    const connUrl = process.env.AUTOMATION_MYSQL_URL?.trim();
    if (!connUrl) {
      throw new Error('AUTOMATION_MYSQL_URL is not configured in Settings -> Secrets.');
    }
    const conn = await mysql.createConnection(connUrl);
    try {
      let rawRows: Record<string, unknown>[];
      if (filterCol && filterVal) {
        const [rows] = await conn.execute(
          `SELECT * FROM \`${schema.name}\` WHERE \`${filterCol}\` = ? LIMIT ?`,
          [filterVal, limit]
        );
        rawRows = rows as Record<string, unknown>[];
      } else {
        const [rows] = await conn.execute(
          `SELECT * FROM \`${schema.name}\` LIMIT ?`,
          [limit]
        );
        rawRows = rows as Record<string, unknown>[];
      }
      return {
        headers: schema.columns,
        primaryKey: schema.primaryKey,
        rows: rawRows.map((r) => normalizeDbRow(r, schema.primaryKey)),
      };
    } finally {
      await conn.end();
    }
  }

  // MSSQL
  const mssqlUrl = process.env.AUTOMATION_MSSQL_URL?.trim();
  if (!mssqlUrl) {
    throw new Error('AUTOMATION_MSSQL_URL is not configured in Settings -> Secrets.');
  }
  const pool = await new sql.ConnectionPool(mssqlUrl).connect();
  try {
    const req = pool.request();
    req.input('limitVal', sql.Int, limit);
    let queryText: string;
    if (filterCol && filterVal) {
      req.input('filterVal', sql.NVarChar(500), filterVal);
      queryText = `SELECT TOP (@limitVal) * FROM [dbo].[${schema.name}] WHERE [${filterCol}] = @filterVal`;
    } else {
      queryText = `SELECT TOP (@limitVal) * FROM [dbo].[${schema.name}]`;
    }
    const res = await req.query(queryText);
    const rawRows = (res.recordset ?? []) as Record<string, unknown>[];
    return {
      headers: schema.columns,
      primaryKey: schema.primaryKey,
      rows: rawRows.map((r) => normalizeDbRow(r, schema.primaryKey)),
    };
  } finally {
    await pool.close();
  }
}

export async function searchDatabaseRows(options: {
  engine: DatabaseEngineType;
  table: string;
  searchColumns?: string[];
  query: string;
  limit?: number;
}): Promise<{
  headers: string[];
  primaryKey: string;
  rows: { rowId: string; values: Record<string, string> }[];
}> {
  const schema = await resolveValidatedTable(options.engine, options.table);
  const limit = Math.max(1, Math.min(15, Number(options.limit ?? 8) || 8));
  const rawQuery = String(options.query ?? '').trim().slice(0, 200);

  if (!rawQuery) {
    return readDatabaseRows({
      engine: options.engine,
      table: schema.name,
      limit,
    });
  }

  // Validate requested search columns against live schema (fallback to up to 10 schema columns)
  const requestedCols = Array.isArray(options.searchColumns)
    ? options.searchColumns
        .map((c) => resolveValidatedColumn(schema, c))
        .filter((c): c is string => Boolean(c))
    : [];
  const targetCols =
    requestedCols.length > 0 ? requestedCols.slice(0, 10) : schema.columns.slice(0, 10);

  if (targetCols.length === 0) {
    return { headers: schema.columns, primaryKey: schema.primaryKey, rows: [] };
  }

  // Extract up to 4 meaningful search terms (e.g. order IDs, names, phone numbers)
  const rawTokens = rawQuery
    .split(/[\s,;:?!/|]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .filter(
      (t) =>
        !/^(what|is|the|my|of|for|to|in|on|at|a|an|status|check|current|order|please|can|you|tell|me|about|find|lookup)$/i.test(
          t
        )
    );

  const terms = Array.from(
    new Set(
      rawTokens.length > 0
        ? [rawQuery.length <= 40 ? rawQuery : rawTokens[0], ...rawTokens].slice(0, 4)
        : [rawQuery]
    )
  ).filter(Boolean);

  // Escape SQL LIKE wildcards inside parameter values
  const escapeLike = (v: string) => v.replace(/[%_\\]/g, (m) => `\\${m}`);

  let rawRows: Record<string, unknown>[] = [];

  if (options.engine === 'sqlite') {
    const db = openSqliteDb();
    try {
      const clauses: string[] = [];
      const params: (string | number)[] = [];
      for (const term of terms) {
        const pattern = `%${escapeLike(term)}%`;
        for (const col of targetCols) {
          clauses.push(`CAST("${col}" AS TEXT) LIKE ? ESCAPE '\\' COLLATE NOCASE`);
          params.push(pattern);
        }
      }
      const sqlText = `SELECT * FROM "${schema.name}" WHERE ${clauses.join(' OR ')} LIMIT ?`;
      params.push(limit * 3);
      rawRows = db.prepare(sqlText).all(...params) as Record<string, unknown>[];
    } finally {
      db.close();
    }
  } else if (options.engine === 'mysql') {
    const connUrl = process.env.AUTOMATION_MYSQL_URL?.trim();
    if (!connUrl) {
      throw new Error('AUTOMATION_MYSQL_URL is not configured in Settings -> Secrets.');
    }
    const conn = await mysql.createConnection(connUrl);
    try {
      const clauses: string[] = [];
      const params: (string | number)[] = [];
      for (const term of terms) {
        const pattern = `%${escapeLike(term)}%`;
        for (const col of targetCols) {
          clauses.push(`LOWER(CAST(\`${col}\` AS CHAR)) LIKE LOWER(?)`);
          params.push(pattern);
        }
      }
      const sqlText = `SELECT * FROM \`${schema.name}\` WHERE ${clauses.join(' OR ')} LIMIT ?`;
      params.push(limit * 3);
      const [rows] = await conn.execute(sqlText, params);
      rawRows = rows as Record<string, unknown>[];
    } finally {
      await conn.end();
    }
  } else {
    // MSSQL
    const mssqlUrl = process.env.AUTOMATION_MSSQL_URL?.trim();
    if (!mssqlUrl) {
      throw new Error('AUTOMATION_MSSQL_URL is not configured in Settings -> Secrets.');
    }
    const pool = await new sql.ConnectionPool(mssqlUrl).connect();
    try {
      const req = pool.request();
      req.input('limitVal', sql.Int, limit * 3);
      const clauses: string[] = [];
      let pIdx = 0;
      for (const term of terms) {
        const paramName = `p${pIdx++}`;
        req.input(paramName, sql.NVarChar(250), `%${escapeLike(term)}%`);
        for (const col of targetCols) {
          clauses.push(`CAST([${col}] AS NVARCHAR(MAX)) LIKE @${paramName} ESCAPE '\\'`);
        }
      }
      const sqlText = `SELECT TOP (@limitVal) * FROM [dbo].[${schema.name}] WHERE ${clauses.join(' OR ')}`;
      const res = await req.query(sqlText);
      rawRows = (res.recordset ?? []) as Record<string, unknown>[];
    } finally {
      await pool.close();
    }
  }

  // Rank rows by how many query terms match (exact cell matches boosted)
  const lowerFull = rawQuery.toLowerCase();
  const lowerTerms = terms.map((t) => t.toLowerCase());

  const scored = rawRows.map((r) => {
    const normalized = normalizeDbRow(r, schema.primaryKey);
    const cellValues = Object.values(normalized.values).map((v) => v.toLowerCase());
    let score = 0;
    for (const cell of cellValues) {
      if (!cell) continue;
      if (cell === lowerFull) score += 20;
      else if (cell.includes(lowerFull)) score += 10;
      for (const term of lowerTerms) {
        if (cell === term) score += 8;
        else if (cell.includes(term)) score += 3;
      }
    }
    return { normalized, score };
  });

  scored.sort((a, b) => b.score - a.score);

  return {
    headers: schema.columns,
    primaryKey: schema.primaryKey,
    rows: scored.slice(0, limit).map((s) => s.normalized),
  };
}

export async function insertDatabaseRow(options: {
  engine: DatabaseEngineType;
  table: string;
  values: Record<string, string>;
}): Promise<{ inserted: boolean }> {
  const schema = await resolveValidatedTable(options.engine, options.table);
  const cols: string[] = [];
  const params: string[] = [];

  for (const [k, v] of Object.entries(options.values)) {
    const matchedCol = resolveValidatedColumn(schema, k);
    if (!matchedCol) continue;
    cols.push(matchedCol);
    params.push(String(v ?? '').slice(0, 2000));
  }

  if (cols.length === 0) {
    throw new Error(
      `None of the mapped columns matched table "${schema.name}" (${schema.columns.join(', ')}).`
    );
  }

  if (options.engine === 'sqlite') {
    const db = openSqliteDb();
    try {
      const colList = cols.map((c) => `"${c}"`).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      db.prepare(`INSERT INTO "${schema.name}" (${colList}) VALUES (${placeholders})`).run(
        ...params
      );
      return { inserted: true };
    } finally {
      db.close();
    }
  }

  if (options.engine === 'mysql') {
    const connUrl = process.env.AUTOMATION_MYSQL_URL?.trim();
    if (!connUrl) throw new Error('AUTOMATION_MYSQL_URL is not configured.');
    const conn = await mysql.createConnection(connUrl);
    try {
      const colList = cols.map((c) => `\`${c}\``).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      await conn.execute(
        `INSERT INTO \`${schema.name}\` (${colList}) VALUES (${placeholders})`,
        params
      );
      return { inserted: true };
    } finally {
      await conn.end();
    }
  }

  // MSSQL
  const mssqlUrl = process.env.AUTOMATION_MSSQL_URL?.trim();
  if (!mssqlUrl) throw new Error('AUTOMATION_MSSQL_URL is not configured.');
  const pool = await new sql.ConnectionPool(mssqlUrl).connect();
  try {
    const req = pool.request();
    const colList = cols.map((c) => `[${c}]`).join(', ');
    const placeholders = cols
      .map((_, i) => {
        req.input(`p${i}`, sql.NVarChar(2000), params[i]);
        return `@p${i}`;
      })
      .join(', ');
    await req.query(`INSERT INTO [dbo].[${schema.name}] (${colList}) VALUES (${placeholders})`);
    return { inserted: true };
  } finally {
    await pool.close();
  }
}

export async function updateDatabaseRow(options: {
  engine: DatabaseEngineType;
  table: string;
  primaryKey?: string;
  rowId: string;
  updates: Record<string, string>;
}): Promise<{ updatedRows: number }> {
  const schema = await resolveValidatedTable(options.engine, options.table);
  const pkCol =
    (options.primaryKey ? resolveValidatedColumn(schema, options.primaryKey) : null) ??
    schema.primaryKey;
  if (!options.rowId.trim()) {
    throw new Error('Row ID is required to update a database row.');
  }

  const cols: string[] = [];
  const params: string[] = [];
  for (const [k, v] of Object.entries(options.updates)) {
    const matched = resolveValidatedColumn(schema, k);
    if (!matched || matched === pkCol) continue;
    cols.push(matched);
    params.push(String(v ?? '').slice(0, 2000));
  }
  if (cols.length === 0) {
    return { updatedRows: 0 };
  }

  if (options.engine === 'sqlite') {
    const db = openSqliteDb();
    try {
      const setClause = cols.map((c) => `"${c}" = ?`).join(', ');
      const info = db
        .prepare(`UPDATE "${schema.name}" SET ${setClause} WHERE "${pkCol}" = ?`)
        .run(...params, options.rowId);
      return { updatedRows: Number(info.changes ?? 0) };
    } finally {
      db.close();
    }
  }

  if (options.engine === 'mysql') {
    const connUrl = process.env.AUTOMATION_MYSQL_URL?.trim();
    if (!connUrl) throw new Error('AUTOMATION_MYSQL_URL is not configured.');
    const conn = await mysql.createConnection(connUrl);
    try {
      const setClause = cols.map((c) => `\`${c}\` = ?`).join(', ');
      const [res] = await conn.execute(
        `UPDATE \`${schema.name}\` SET ${setClause} WHERE \`${pkCol}\` = ?`,
        [...params, options.rowId]
      );
      const affected = (res as { affectedRows?: number }).affectedRows ?? 0;
      return { updatedRows: affected };
    } finally {
      await conn.end();
    }
  }

  // MSSQL
  const mssqlUrl = process.env.AUTOMATION_MSSQL_URL?.trim();
  if (!mssqlUrl) throw new Error('AUTOMATION_MSSQL_URL is not configured.');
  const pool = await new sql.ConnectionPool(mssqlUrl).connect();
  try {
    const req = pool.request();
    const setClause = cols
      .map((c, i) => {
        req.input(`u${i}`, sql.NVarChar(2000), params[i]);
        return `[${c}] = @u${i}`;
      })
      .join(', ');
    req.input('pkVal', sql.NVarChar(200), options.rowId);
    const res = await req.query(
      `UPDATE [dbo].[${schema.name}] SET ${setClause} WHERE [${pkCol}] = @pkVal`
    );
    return { updatedRows: res.rowsAffected?.[0] ?? 0 };
  } finally {
    await pool.close();
  }
}

export function insertSqliteSampleRow(agentId: string): { id: number } {
  const db = openSqliteDb();
  try {
    const now = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO agent_enquiries
         (agent_id, customer_name, phone, email, location, event_type, call_status, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        agentId,
        'Karthik Subramanian',
        '919840012345',
        'karthik@example.com',
        'Vellore',
        'Wedding Cards (500 pcs)',
        'Pending',
        'Inserted for SQLite workflow testing',
        now,
        now
      );
    return { id: Number(info.lastInsertRowid ?? 0) };
  } finally {
    db.close();
  }
}

/* ============================================================================
 * 3. META LEAD ADS & GOOGLE ADS LEAD FORM INBOX + VERIFIED WEBHOOKS
 * ========================================================================== */

function loadAllSourceLeads(): SourceLeadInboxItem[] {
  try {
    ensureDataDir();
    if (!fs.existsSync(SOURCE_LEADS_FILE)) return [];
    const raw = fs.readFileSync(SOURCE_LEADS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SourceLeadInboxItem[]) : [];
  } catch (err) {
    console.error('Failed to read source-leads file:', err);
    return [];
  }
}

function saveSourceLeadItem(item: SourceLeadInboxItem): SourceLeadInboxItem {
  const all = loadAllSourceLeads();
  const dupIdx = all.findIndex(
    (x) =>
      x.agentId === item.agentId &&
      x.source === item.source &&
      item.externalLeadId &&
      x.externalLeadId === item.externalLeadId
  );
  if (dupIdx >= 0) {
    all[dupIdx] = { ...all[dupIdx], ...item, id: all[dupIdx].id };
    writeJsonAtomic(SOURCE_LEADS_FILE, all);
    return all[dupIdx];
  }
  all.unshift(item);
  if (all.length > MAX_INBOX_LEADS) {
    all.length = MAX_INBOX_LEADS;
  }
  writeJsonAtomic(SOURCE_LEADS_FILE, all);
  return item;
}

export function listAgentSourceLeads(
  agentId: string,
  source: 'meta_lead_form' | 'google_lead_form',
  options?: { onlyPending?: boolean; formId?: string; limit?: number }
): SourceLeadInboxItem[] {
  const limit = Math.max(1, Math.min(50, Number(options?.limit ?? 25) || 25));
  return loadAllSourceLeads()
    .filter((item) => {
      if (item.agentId !== agentId || item.source !== source) return false;
      if (options?.onlyPending && item.status !== 'Pending') return false;
      if (options?.formId && item.formId && item.formId !== options.formId) return false;
      return true;
    })
    .sort((a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime())
    .slice(0, limit);
}

export function markSourceLeadsStatus(
  agentId: string,
  leadIds: string[],
  status: 'Pending' | 'Processed'
): number {
  const idSet = new Set(leadIds);
  const all = loadAllSourceLeads();
  let changed = 0;
  for (let i = 0; i < all.length; i++) {
    if (all[i].agentId === agentId && idSet.has(all[i].id)) {
      all[i] = { ...all[i], status };
      changed += 1;
    }
  }
  if (changed > 0) {
    writeJsonAtomic(SOURCE_LEADS_FILE, all);
  }
  return changed;
}

export function verifyMetaWebhookChallenge(
  mode: string,
  verifyToken: string,
  challenge: string
): { ok: boolean; status: number; body: string } {
  const expected = process.env.META_WEBHOOK_VERIFY_TOKEN?.trim();
  if (!expected) {
    return {
      ok: false,
      status: 503,
      body: 'META_WEBHOOK_VERIFY_TOKEN is not configured on the server.',
    };
  }
  if (mode === 'subscribe' && timingSafeEqualsString(verifyToken, expected)) {
    return { ok: true, status: 200, body: challenge };
  }
  return { ok: false, status: 403, body: 'Verification token mismatch.' };
}

export function verifyMetaSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined
): { ok: boolean; status: number; error?: string } {
  const appSecret = process.env.META_APP_SECRET?.trim();
  if (!appSecret) {
    return {
      ok: false,
      status: 503,
      error: 'META_APP_SECRET is not configured on the server.',
    };
  }
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return { ok: false, status: 401, error: 'Missing X-Hub-Signature-256 header.' };
  }
  const expected =
    'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  if (!timingSafeEqualsString(signatureHeader, expected)) {
    return { ok: false, status: 401, error: 'Invalid Meta webhook signature.' };
  }
  return { ok: true, status: 200 };
}

function normalizeMetaFieldData(
  fieldData: { name?: string; values?: unknown[] }[]
): {
  fullName: string;
  phoneNumber: string;
  email: string;
  city: string;
  fields: Record<string, string>;
} {
  const fields: Record<string, string> = {};
  for (const f of fieldData) {
    const key = String(f.name ?? '').trim();
    if (!key) continue;
    const val = Array.isArray(f.values)
      ? f.values.map((v) => String(v ?? '')).join(', ')
      : '';
    fields[key] = val.slice(0, 1000);
  }

  const pick = (...keys: string[]) => {
    for (const k of keys) {
      const match = Object.entries(fields).find(
        ([fk]) => fk.toLowerCase() === k.toLowerCase()
      );
      if (match?.[1]) return match[1];
    }
    return '';
  };

  const fullName =
    pick('full_name', 'name', 'customer_name') ||
    [pick('first_name'), pick('last_name')].filter(Boolean).join(' ');
  const phoneNumber = pick('phone_number', 'phone', 'mobile', 'whatsapp_number');
  const email = pick('email', 'email_address');
  const city = pick('city', 'location', 'state');

  return { fullName, phoneNumber, email, city, fields };
}

export async function ingestMetaWebhookPayload(
  agentId: string,
  body: Record<string, unknown>
): Promise<SourceLeadInboxItem[]> {
  const entries = Array.isArray(body.entry) ? body.entry : [];
  const pageToken = process.env.META_PAGE_ACCESS_TOKEN?.trim();
  const saved: SourceLeadInboxItem[] = [];

  for (const entry of entries) {
    const changes = Array.isArray((entry as Record<string, unknown>).changes)
      ? ((entry as Record<string, unknown>).changes as Record<string, unknown>[])
      : [];

    for (const change of changes) {
      if (change.field !== 'leadgen') continue;
      const val = (change.value ?? {}) as Record<string, unknown>;
      const leadgenId = String(val.leadgen_id ?? '').trim();
      const formId = String(val.form_id ?? '').trim();
      let adName = String(val.ad_name ?? '').trim();
      let campaignName = String(val.campaign_name ?? '').trim();
      let fieldData: { name?: string; values?: unknown[] }[] = Array.isArray(
        val.field_data
      )
        ? (val.field_data as { name?: string; values?: unknown[] }[])
        : [];

      if (fieldData.length === 0 && leadgenId && NUMERIC_ID_RE.test(leadgenId) && pageToken) {
        try {
          const graphUrl = `https://graph.facebook.com/v21.0/${encodeURIComponent(
            leadgenId
          )}?fields=created_time,field_data,ad_name,campaign_name,form_id`;
          const graphRes = await fetch(graphUrl, {
            headers: { Authorization: `Bearer ${pageToken}` },
          });
          if (graphRes.ok) {
            const gData = (await graphRes.json()) as Record<string, unknown>;
            if (Array.isArray(gData.field_data)) {
              fieldData = gData.field_data as { name?: string; values?: unknown[] }[];
            }
            if (typeof gData.ad_name === 'string') adName = gData.ad_name;
            if (typeof gData.campaign_name === 'string') campaignName = gData.campaign_name;
          }
        } catch (err) {
          console.error('Meta Graph API lead fetch failed:', err);
        }
      }

      const norm = normalizeMetaFieldData(fieldData);
      const item = saveSourceLeadItem({
        id: `mlead_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        agentId,
        source: 'meta_lead_form',
        externalLeadId: leadgenId || `meta_${Date.now()}`,
        formId,
        campaignName,
        adName,
        fullName: norm.fullName || 'Meta Lead',
        phoneNumber: norm.phoneNumber,
        email: norm.email,
        city: norm.city,
        status: 'Pending',
        fields: {
          ...norm.fields,
          'Customer Name': norm.fullName || 'Meta Lead',
          Phone: norm.phoneNumber,
          Email: norm.email,
          City: norm.city,
          'Form ID': formId,
          Campaign: campaignName,
        },
        receivedAt: new Date().toISOString(),
        isTest: Boolean(val.is_test),
      });
      saved.push(item);
    }
  }

  return saved;
}

export async function syncMetaFormLeads(
  agentId: string,
  formId: string,
  limit = 15
): Promise<SourceLeadInboxItem[]> {
  const cleanFormId = formId.trim();
  if (!NUMERIC_ID_RE.test(cleanFormId)) {
    throw new Error('Enter a valid numeric Meta Lead Form ID.');
  }
  const pageToken = process.env.META_PAGE_ACCESS_TOKEN?.trim();
  if (!pageToken) {
    throw new Error(
      'META_PAGE_ACCESS_TOKEN is not configured in Settings -> Secrets.'
    );
  }
  const safeLimit = Math.max(1, Math.min(25, Number(limit) || 15));
  const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(
    cleanFormId
  )}/leads?fields=id,created_time,field_data,ad_name,campaign_name&limit=${safeLimit}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${pageToken}` },
  });
  const data = (await res.json()) as {
    data?: Record<string, unknown>[];
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(
      data.error?.message || `Meta Graph API error (HTTP ${res.status}).`
    );
  }

  const rows = Array.isArray(data.data) ? data.data : [];
  const saved: SourceLeadInboxItem[] = [];
  for (const row of rows) {
    const fieldData = Array.isArray(row.field_data)
      ? (row.field_data as { name?: string; values?: unknown[] }[])
      : [];
    const norm = normalizeMetaFieldData(fieldData);
    saved.push(
      saveSourceLeadItem({
        id: `mlead_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        agentId,
        source: 'meta_lead_form',
        externalLeadId: String(row.id ?? ''),
        formId: cleanFormId,
        campaignName: String(row.campaign_name ?? ''),
        adName: String(row.ad_name ?? ''),
        fullName: norm.fullName || 'Meta Lead',
        phoneNumber: norm.phoneNumber,
        email: norm.email,
        city: norm.city,
        status: 'Pending',
        fields: {
          ...norm.fields,
          'Customer Name': norm.fullName || 'Meta Lead',
          Phone: norm.phoneNumber,
          Email: norm.email,
          City: norm.city,
          'Form ID': cleanFormId,
        },
        receivedAt:
          typeof row.created_time === 'string'
            ? row.created_time
            : new Date().toISOString(),
        isTest: false,
      })
    );
  }
  return saved;
}

export function verifyGoogleLeadFormKey(
  incomingKey: unknown
): { ok: boolean; status: number; error?: string } {
  const expected = process.env.GOOGLE_LEAD_FORM_KEY?.trim();
  if (!expected) {
    return {
      ok: false,
      status: 503,
      error: 'GOOGLE_LEAD_FORM_KEY is not configured on the server.',
    };
  }
  const provided = typeof incomingKey === 'string' ? incomingKey.trim() : '';
  if (!provided || !timingSafeEqualsString(provided, expected)) {
    return { ok: false, status: 401, error: 'Invalid google_key in payload.' };
  }
  return { ok: true, status: 200 };
}

export function ingestGoogleLeadFormPayload(
  agentId: string,
  body: Record<string, unknown>
): SourceLeadInboxItem {
  const columns = Array.isArray(body.user_column_data)
    ? (body.user_column_data as {
        column_id?: string;
        column_name?: string;
        string_value?: string;
      }[])
    : [];

  const fields: Record<string, string> = {};
  let fullName = '';
  let firstName = '';
  let lastName = '';
  let phoneNumber = '';
  let email = '';
  let city = '';

  for (const col of columns) {
    const colId = String(col.column_id ?? '').trim().toUpperCase();
    const colName = String(col.column_name ?? col.column_id ?? '').trim();
    const value = String(col.string_value ?? '').trim().slice(0, 1000);
    if (colName) fields[colName] = value;
    if (colId === 'FULL_NAME') fullName = value;
    else if (colId === 'FIRST_NAME') firstName = value;
    else if (colId === 'LAST_NAME') lastName = value;
    else if (colId === 'PHONE_NUMBER') phoneNumber = value;
    else if (colId === 'EMAIL') email = value;
    else if (colId === 'CITY') city = value;
  }

  const resolvedName =
    fullName || [firstName, lastName].filter(Boolean).join(' ') || 'Google Ads Lead';
  const formId = String(body.form_id ?? '').trim();
  const campaignId = String(body.campaign_id ?? '').trim();

  return saveSourceLeadItem({
    id: `glead_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    agentId,
    source: 'google_lead_form',
    externalLeadId: String(body.lead_id ?? `google_${Date.now()}`),
    formId,
    campaignName: campaignId ? `Campaign ${campaignId}` : '',
    adName: String(body.adgroup_id ?? ''),
    fullName: resolvedName,
    phoneNumber,
    email,
    city,
    status: 'Pending',
    fields: {
      ...fields,
      'Customer Name': resolvedName,
      Phone: phoneNumber,
      Email: email,
      City: city,
      'Form ID': formId,
      'Campaign ID': campaignId,
    },
    receivedAt: new Date().toISOString(),
    isTest: Boolean(body.is_test),
  });
}

/* ============================================================================
 * 4. UNIFIED AGENT SOURCES STATUS
 * ========================================================================== */

export function getAgentSourcesStatus(
  agentId: string,
  baseUrl: string
): AgentSourcesStatus {
  const accountsDomain = getZohoAccountsDomain();
  const zohoEntry = zohoTokensByAgent.get(agentId);
  const allLeads = loadAllSourceLeads().filter((l) => l.agentId === agentId);
  const metaLeads = allLeads.filter((l) => l.source === 'meta_lead_form');
  const googleLeads = allLeads.filter((l) => l.source === 'google_lead_form');

  return {
    agentId,
    publicBaseUrl: baseUrl,
    zoho: {
      configured: isZohoConfigured(),
      connected: Boolean(zohoEntry),
      accountsDomain,
      apiDomain: zohoEntry?.apiDomain ?? null,
      callbackUrl: `${baseUrl}/api/sources/zoho/callback`,
    },
    database: {
      mysqlConfigured: Boolean(process.env.AUTOMATION_MYSQL_URL?.trim()),
      mssqlConfigured: Boolean(process.env.AUTOMATION_MSSQL_URL?.trim()),
      sqliteConfigured: Boolean(process.env.AUTOMATION_SQLITE_PATH?.trim()),
      sqliteDefaultReady: true,
    },
    metaLeadForm: {
      verifyTokenConfigured: Boolean(process.env.META_WEBHOOK_VERIFY_TOKEN?.trim()),
      appSecretConfigured: Boolean(process.env.META_APP_SECRET?.trim()),
      pageTokenConfigured: Boolean(process.env.META_PAGE_ACCESS_TOKEN?.trim()),
      webhookUrl: `${baseUrl}/api/webhooks/meta-leads/${encodeURIComponent(agentId)}`,
      pendingCount: metaLeads.filter((l) => l.status === 'Pending').length,
      totalCount: metaLeads.length,
    },
    googleLeadForm: {
      keyConfigured: Boolean(process.env.GOOGLE_LEAD_FORM_KEY?.trim()),
      webhookUrl: `${baseUrl}/api/webhooks/google-leads/${encodeURIComponent(agentId)}`,
      pendingCount: googleLeads.filter((l) => l.status === 'Pending').length,
      totalCount: googleLeads.length,
    },
  };
}
