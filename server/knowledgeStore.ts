import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readXlsxFile from 'read-excel-file/node';
import { extractText } from 'unpdf';
import {
  AgentKnowledgeSource,
  DatabaseEngineType,
  KnowledgeQueryMatch,
  KnowledgeQueryResponse,
  KnowledgeSourceType,
} from '../src/types/agent';
import { listDatabaseTables, searchDatabaseRows } from './automationSources';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const KNOWLEDGE_FILE = path.resolve(DATA_DIR, 'knowledge-base.json');

const MAX_PDF_BYTES = 8 * 1024 * 1024; // 8 MB decoded PDF cap
const MAX_EXCEL_BYTES = 8 * 1024 * 1024; // 8 MB decoded Excel/CSV cap
const MAX_URL_BYTES = 2 * 1024 * 1024; // 2 MB fetched page cap
const MAX_STORED_TEXT_CHARS = 120_000;
const MAX_SHEET_ROWS = 1000;
const MAX_EXCEL_ROWS = 5000;
const MAX_EXCEL_COLS = 50;
const MAX_SOURCES_PER_AGENT = 30;

interface StoredKnowledgeSource extends AgentKnowledgeSource {
  // Full synced Google Sheets rows kept server-side for TeleCMI & offline lookup
  sheetRows?: Record<string, string>[];
}

interface PersistedKnowledgeStore {
  sources: StoredKnowledgeSource[];
}

function ensureStorageDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readStore(): PersistedKnowledgeStore {
  try {
    ensureStorageDir();
    if (!KNOWLEDGE_FILE.startsWith(DATA_DIR + path.sep)) {
      return { sources: [] };
    }
    if (!fs.existsSync(KNOWLEDGE_FILE)) {
      return { sources: [] };
    }
    const raw = fs.readFileSync(KNOWLEDGE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedKnowledgeStore>;
    return {
      sources: Array.isArray(parsed.sources) ? parsed.sources : [],
    };
  } catch {
    return { sources: [] };
  }
}

function writeStore(store: PersistedKnowledgeStore) {
  ensureStorageDir();
  if (!KNOWLEDGE_FILE.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid knowledge storage path.');
  }
  fs.writeFileSync(KNOWLEDGE_FILE, JSON.stringify(store, null, 2), 'utf8');
}

function toPublicSource(src: StoredKnowledgeSource): AgentKnowledgeSource {
  const { sheetRows, ...rest } = src;
  const isTabular = src.type === 'google_sheets' || src.type === 'excel';
  return {
    ...rest,
    sheetRowCount: isTabular ? (sheetRows?.length ?? src.sheetRowCount ?? 0) : undefined,
    sheetRowsPreview: isTabular
      ? (sheetRows?.slice(0, 6) ?? src.sheetRowsPreview ?? [])
      : undefined,
  };
}

function sanitizeAgentId(agentId: string): string {
  const clean = String(agentId ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!clean || clean.length > 80) {
    throw new Error('Invalid agent ID.');
  }
  return clean;
}

// ---------------------------------------------------------------------------
// Public URL Validation (SSRF Protection for URL Knowledge Sources)
// ---------------------------------------------------------------------------

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast/reserved
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const ipType = net.isIP(ip);
  if (ipType === 4) return isPrivateOrReservedIpv4(ip);
  if (ipType === 6) {
    const normalized = ip.toLowerCase();
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    if (
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    ) {
      return true;
    }
    if (normalized.startsWith('::ffff:')) {
      const mappedV4 = normalized.slice('::ffff:'.length);
      if (net.isIP(mappedV4) === 4) return isPrivateOrReservedIpv4(mappedV4);
    }
    return false;
  }
  return true;
}

export async function validateSafePublicKnowledgeUrl(rawUrl: string): Promise<URL> {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new Error('Enter a valid public website URL (max 2,048 characters).');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('That does not look like a valid URL. Include https:// at the start.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http:// and https:// website URLs are supported.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs must not contain embedded usernames or passwords.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Localhost and private internal network URLs are not allowed.');
  }

  if (net.isIP(host) !== 0) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Private or loopback IP addresses are not allowed.');
    }
    return parsed;
  }

  let resolved: { address: string }[];
  try {
    resolved = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`Could not resolve website hostname "${host}".`);
  }

  if (!resolved.length || resolved.some((entry) => isPrivateOrReservedIp(entry.address))) {
    throw new Error('This URL resolves to a restricted private or internal network address.');
  }

  return parsed;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n >= 32 && n <= 126 ? String.fromCharCode(n) : ' ';
    });
}

function extractReadableTextFromHtml(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1]).replace(/\s+/g, ' ').trim() : '';

  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const text = decodeHtmlEntities(stripped)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_STORED_TEXT_CHARS);

  return { title, text };
}

async function fetchPublicUrlContent(rawUrl: string): Promise<{
  finalUrl: string;
  pageTitle: string;
  text: string;
}> {
  let currentUrl = await validateSafePublicKnowledgeUrl(rawUrl);

  for (let hop = 0; hop < 4; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);

    try {
      const res = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'CadenceKnowledgeFetcher/1.0 (+https://ai.google.dev)',
          Accept: 'text/html, text/plain, application/json, text/markdown;q=0.9',
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) {
          throw new Error(`Website returned redirect (${res.status}) with no target URL.`);
        }
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = await validateSafePublicKnowledgeUrl(nextUrl);
        continue;
      }

      if (!res.ok) {
        throw new Error(`Website returned HTTP ${res.status}. Make sure the URL is publicly accessible.`);
      }

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (
        contentType &&
        !contentType.includes('text/') &&
        !contentType.includes('application/json') &&
        !contentType.includes('application/xml') &&
        !contentType.includes('application/xhtml')
      ) {
        throw new Error(`Unsupported content type "${contentType.split(';')[0]}". Use a webpage, text, or JSON URL (or upload PDFs using the PDF option).`);
      }

      const reader = res.body?.getReader();
      if (!reader) {
        throw new Error('Website returned an empty response body.');
      }

      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_URL_BYTES) {
            chunks.push(value.slice(0, Math.max(0, value.byteLength - (totalBytes - MAX_URL_BYTES))));
            break;
          }
          chunks.push(value);
        }
      }

      const rawText = Buffer.concat(chunks).toString('utf8');
      if (contentType.includes('text/html') || contentType.includes('xhtml') || rawText.trim().startsWith('<')) {
        const parsed = extractReadableTextFromHtml(rawText);
        if (!parsed.text) {
          throw new Error('No readable text content was found on that webpage.');
        }
        return {
          finalUrl: currentUrl.toString(),
          pageTitle: parsed.title || currentUrl.hostname,
          text: parsed.text,
        };
      }

      const cleanPlain = rawText.replace(/\r\n/g, '\n').trim().slice(0, MAX_STORED_TEXT_CHARS);
      if (!cleanPlain) {
        throw new Error('The URL returned empty content.');
      }
      return {
        finalUrl: currentUrl.toString(),
        pageTitle: currentUrl.hostname,
        text: cleanPlain,
      };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('Timed out while fetching that website URL (10s limit).');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('Too many redirects while fetching that website URL.');
}

// ---------------------------------------------------------------------------
// CRUD Operations for Agent Knowledge Sources
// ---------------------------------------------------------------------------

export function listAgentKnowledgeSources(agentId: string): AgentKnowledgeSource[] {
  const cleanId = sanitizeAgentId(agentId);
  const store = readStore();
  return store.sources
    .filter((s) => s.agentId === cleanId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map(toPublicSource);
}

export function addTextNoteKnowledgeSource(options: {
  agentId: string;
  title: string;
  description?: string;
  content: string;
}): AgentKnowledgeSource {
  const agentId = sanitizeAgentId(options.agentId);
  const title = String(options.title ?? '').trim().slice(0, 120);
  const content = String(options.content ?? '').trim().slice(0, MAX_STORED_TEXT_CHARS);
  if (!title) throw new Error('Enter a title for this text note.');
  if (!content) throw new Error('Enter note content before saving.');

  const store = readStore();
  if (store.sources.filter((s) => s.agentId === agentId).length >= MAX_SOURCES_PER_AGENT) {
    throw new Error(`Maximum of ${MAX_SOURCES_PER_AGENT} knowledge sources per agent reached.`);
  }

  const now = new Date().toISOString();
  const created: StoredKnowledgeSource = {
    id: `kb_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    agentId,
    type: 'text_note',
    title,
    description: String(options.description ?? '').trim().slice(0, 280),
    enabled: true,
    content,
    charCount: content.length,
    lastSyncedAt: now,
    createdAt: now,
    updatedAt: now,
  };

  store.sources.push(created);
  writeStore(store);
  return toPublicSource(created);
}

export async function addPdfKnowledgeSource(options: {
  agentId: string;
  title?: string;
  description?: string;
  fileName: string;
  base64Data: string;
}): Promise<AgentKnowledgeSource> {
  const agentId = sanitizeAgentId(options.agentId);
  const rawFileName = String(options.fileName ?? 'document.pdf')
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .slice(0, 120);

  const rawBase64 = String(options.base64Data ?? '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!rawBase64) {
    throw new Error('No PDF file data received.');
  }

  const estimatedBytes = Math.floor((rawBase64.length * 3) / 4);
  if (estimatedBytes > MAX_PDF_BYTES) {
    throw new Error('PDF file exceeds the 8 MB upload limit.');
  }

  const buffer = Buffer.from(rawBase64, 'base64');
  if (buffer.byteLength > MAX_PDF_BYTES) {
    throw new Error('PDF file exceeds the 8 MB upload limit.');
  }

  // Verify PDF magic header (%PDF-)
  const headerAscii = buffer.subarray(0, 5).toString('ascii');
  if (headerAscii !== '%PDF-') {
    throw new Error('The uploaded file is not a valid PDF document.');
  }

  const extracted = await extractText(new Uint8Array(buffer), { mergePages: true });
  const text = String(extracted.text ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_STORED_TEXT_CHARS);

  if (!text) {
    throw new Error(
      'No selectable text was found in this PDF (it may be a scanned image-only PDF).'
    );
  }

  const store = readStore();
  if (store.sources.filter((s) => s.agentId === agentId).length >= MAX_SOURCES_PER_AGENT) {
    throw new Error(`Maximum of ${MAX_SOURCES_PER_AGENT} knowledge sources per agent reached.`);
  }

  const now = new Date().toISOString();
  const title =
    String(options.title ?? '').trim().slice(0, 120) ||
    rawFileName.replace(/\.pdf$/i, '') ||
    'PDF Document';

  const created: StoredKnowledgeSource = {
    id: `kb_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    agentId,
    type: 'pdf',
    title,
    description: String(options.description ?? '').trim().slice(0, 280),
    enabled: true,
    content: text,
    charCount: text.length,
    fileName: rawFileName,
    fileSizeBytes: buffer.byteLength,
    pageCount: Number(extracted.totalPages ?? 1) || 1,
    lastSyncedAt: now,
    createdAt: now,
    updatedAt: now,
  };

  store.sources.push(created);
  writeStore(store);
  return toPublicSource(created);
}

function flattenExcelCellValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value).trim();
  }
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if ('result' in rec && rec.result !== undefined && rec.result !== null) {
      return flattenExcelCellValue(rec.result);
    }
    if (Array.isArray(rec.richText)) {
      return rec.richText
        .map((part) => (part && typeof part === 'object' ? String((part as Record<string, unknown>).text ?? '') : ''))
        .join('')
        .trim();
    }
    if (typeof rec.text === 'string') {
      return rec.text.trim();
    }
    if (typeof rec.hyperlink === 'string') {
      return String(rec.text ?? rec.hyperlink).trim();
    }
  }
  return '';
}

function deduplicateHeaders(rawHeaders: string[]): string[] {
  const seen = new Map<string, number>();
  const result: string[] = [];
  for (let i = 0; i < Math.min(rawHeaders.length, MAX_EXCEL_COLS); i++) {
    const base = String(rawHeaders[i] ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || `Column_${i + 1}`;
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    result.push(count === 1 ? base : `${base}_${count}`);
  }
  return result;
}

function parseCsvText(csvRaw: string): { headers: string[]; rows: Record<string, string>[] } {
  const text = csvRaw.replace(/^\uFEFF/, '');
  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      matrix.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      matrix.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
    if (matrix.length > MAX_EXCEL_ROWS + 1) break;
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    matrix.push(row);
  }

  const nonEmpty = matrix.filter((r) => r.some((v) => v.trim() !== ''));
  if (nonEmpty.length === 0) return { headers: [], rows: [] };

  const headers = deduplicateHeaders(nonEmpty[0]);
  const rows: Record<string, string>[] = [];
  for (let r = 1; r < nonEmpty.length && rows.length < MAX_EXCEL_ROWS; r++) {
    const vals = nonEmpty[r];
    const record: Record<string, string> = {};
    let hasValue = false;
    for (let c = 0; c < headers.length; c++) {
      const v = String(vals[c] ?? '').trim().slice(0, 600);
      if (v) hasValue = true;
      record[headers[c]] = v;
    }
    if (hasValue) rows.push(record);
  }
  return { headers, rows };
}

export async function addExcelKnowledgeSource(options: {
  agentId: string;
  title?: string;
  description?: string;
  fileName: string;
  base64Data: string;
  sheetName?: string;
}): Promise<AgentKnowledgeSource> {
  const agentId = sanitizeAgentId(options.agentId);
  const rawFileName = String(options.fileName ?? 'spreadsheet.xlsx')
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .slice(0, 120);
  const lowerName = rawFileName.toLowerCase();

  if (lowerName.endsWith('.xls')) {
    throw new Error('Legacy binary .xls files are not supported. Please re-save the file as .xlsx or .csv in Excel and upload again.');
  }
  const isCsv = lowerName.endsWith('.csv');
  const isXlsx = lowerName.endsWith('.xlsx');
  if (!isCsv && !isXlsx) {
    throw new Error('Upload a valid .xlsx Excel workbook or .csv spreadsheet file.');
  }

  const rawBase64 = String(options.base64Data ?? '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!rawBase64) {
    throw new Error('No spreadsheet file data received.');
  }
  const estimatedBytes = Math.floor((rawBase64.length * 3) / 4);
  if (estimatedBytes > MAX_EXCEL_BYTES) {
    throw new Error('Spreadsheet file exceeds the 8 MB upload limit.');
  }

  const buffer = Buffer.from(rawBase64, 'base64');
  if (buffer.byteLength > MAX_EXCEL_BYTES) {
    throw new Error('Spreadsheet file exceeds the 8 MB upload limit.');
  }

  let headers: string[] = [];
  let rows: Record<string, string>[] = [];
  let sheetNames: string[] = [];
  let usedSheetName = '';

  if (isCsv) {
    const parsed = parseCsvText(buffer.toString('utf8'));
    headers = parsed.headers;
    rows = parsed.rows;
    sheetNames = ['CSV'];
    usedSheetName = 'CSV';
  } else {
    // Verify ZIP/OOXML magic header (PK\x03\x04)
    if (
      buffer.byteLength < 4 ||
      buffer[0] !== 0x50 ||
      buffer[1] !== 0x4b ||
      buffer[2] !== 0x03 ||
      buffer[3] !== 0x04
    ) {
      throw new Error('The uploaded file is not a valid .xlsx Excel workbook.');
    }

    const allSheets = (await readXlsxFile(buffer)).filter(
      (ws) => Array.isArray(ws.data) && ws.data.length > 0
    );
    if (allSheets.length === 0) {
      throw new Error('This Excel workbook does not contain any populated sheets.');
    }

    const requestedTab = String(options.sheetName ?? '').trim().toLowerCase();
    const selectedSheets = requestedTab
      ? allSheets.filter((ws) => ws.sheet.trim().toLowerCase() === requestedTab)
      : allSheets;
    if (selectedSheets.length === 0) {
      const available = allSheets.map((ws) => ws.sheet).join(', ');
      throw new Error(`Sheet "${options.sheetName}" was not found. Available sheets: ${available}`);
    }

    sheetNames = selectedSheets.map((ws) => ws.sheet);
    usedSheetName = sheetNames.length === 1 ? sheetNames[0] : `${sheetNames.length} sheets`;
    const includeSheetCol = selectedSheets.length > 1;
    const headerSet = new Set<string>(includeSheetCol ? ['Sheet'] : []);

    for (const ws of selectedSheets) {
      let wsHeaders: string[] = [];
      let headerRowFound = false;
      for (const rawRow of ws.data) {
        if (rows.length >= MAX_EXCEL_ROWS) break;
        const flat = rawRow
          .slice(0, MAX_EXCEL_COLS)
          .map((v) => flattenExcelCellValue(v));
        if (!flat.some(Boolean)) continue;

        if (!headerRowFound) {
          wsHeaders = deduplicateHeaders(flat);
          wsHeaders.forEach((h) => headerSet.add(h));
          headerRowFound = true;
          continue;
        }

        const record: Record<string, string> = {};
        if (includeSheetCol) record.Sheet = ws.sheet.slice(0, 60);
        let hasValue = false;
        for (let i = 0; i < wsHeaders.length; i++) {
          const val = (flat[i] ?? '').slice(0, 600);
          if (val) hasValue = true;
          record[wsHeaders[i]] = val;
        }
        if (hasValue) rows.push(record);
      }
    }

    headers = Array.from(headerSet).slice(0, MAX_EXCEL_COLS);
  }

  if (rows.length === 0) {
    throw new Error('No data rows were found below the header row in this spreadsheet.');
  }

  const store = readStore();
  if (store.sources.filter((s) => s.agentId === agentId).length >= MAX_SOURCES_PER_AGENT) {
    throw new Error(`Maximum of ${MAX_SOURCES_PER_AGENT} knowledge sources per agent reached.`);
  }

  const now = new Date().toISOString();
  const title =
    String(options.title ?? '').trim().slice(0, 120) ||
    rawFileName.replace(/\.(xlsx|csv)$/i, '') ||
    'Excel Spreadsheet';

  const created: StoredKnowledgeSource = {
    id: `kb_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    agentId,
    type: 'excel',
    title,
    description:
      String(options.description ?? '').trim().slice(0, 280) ||
      `Local spreadsheet "${rawFileName}" (${rows.length} rows) for live lookups during calls.`,
    enabled: true,
    charCount: rows.reduce((acc, r) => acc + JSON.stringify(r).length, 0),
    fileName: rawFileName,
    fileSizeBytes: buffer.byteLength,
    sheetName: usedSheetName,
    sheetNames,
    sheetHeaders: headers,
    sheetRows: rows,
    sheetRowCount: rows.length,
    lastSyncedAt: now,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };

  store.sources.push(created);
  writeStore(store);
  return toPublicSource(created);
}

export async function addUrlKnowledgeSource(options: {
  agentId: string;
  title?: string;
  description?: string;
  url: string;
}): Promise<AgentKnowledgeSource> {
  const agentId = sanitizeAgentId(options.agentId);
  const fetched = await fetchPublicUrlContent(options.url);

  const store = readStore();
  if (store.sources.filter((s) => s.agentId === agentId).length >= MAX_SOURCES_PER_AGENT) {
    throw new Error(`Maximum of ${MAX_SOURCES_PER_AGENT} knowledge sources per agent reached.`);
  }

  const now = new Date().toISOString();
  const title =
    String(options.title ?? '').trim().slice(0, 120) ||
    fetched.pageTitle.slice(0, 120) ||
    'Website Page';

  const created: StoredKnowledgeSource = {
    id: `kb_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    agentId,
    type: 'url',
    title,
    description: String(options.description ?? '').trim().slice(0, 280),
    enabled: true,
    url: fetched.finalUrl,
    content: fetched.text,
    charCount: fetched.text.length,
    lastSyncedAt: now,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };

  store.sources.push(created);
  writeStore(store);
  return toPublicSource(created);
}

export async function addDatabaseKnowledgeSource(options: {
  agentId: string;
  title?: string;
  description?: string;
  engine: DatabaseEngineType;
  table: string;
  searchColumns?: string[];
}): Promise<AgentKnowledgeSource> {
  const agentId = sanitizeAgentId(options.agentId);
  const engine: DatabaseEngineType =
    options.engine === 'mysql' || options.engine === 'mssql' ? options.engine : 'sqlite';

  const tables = await listDatabaseTables(engine);
  const schema = tables.find((t) => t.name === String(options.table ?? '').trim());
  if (!schema) {
    throw new Error(`Table "${options.table}" was not found in the connected ${engine.toUpperCase()} database.`);
  }

  const validSearchCols = Array.isArray(options.searchColumns)
    ? options.searchColumns.filter((c) => schema.columns.includes(c))
    : [];

  const store = readStore();
  if (store.sources.filter((s) => s.agentId === agentId).length >= MAX_SOURCES_PER_AGENT) {
    throw new Error(`Maximum of ${MAX_SOURCES_PER_AGENT} knowledge sources per agent reached.`);
  }

  const now = new Date().toISOString();
  const created: StoredKnowledgeSource = {
    id: `kb_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    agentId,
    type: 'database',
    title:
      String(options.title ?? '').trim().slice(0, 120) ||
      `${engine.toUpperCase()}: ${schema.name}`,
    description:
      String(options.description ?? '').trim().slice(0, 280) ||
      `Live ${engine.toUpperCase()} table "${schema.name}" for real-time customer status & record lookup.`,
    enabled: true,
    charCount: 0,
    dbEngine: engine,
    dbTable: schema.name,
    dbPrimaryKey: schema.primaryKey,
    dbColumns: schema.columns,
    dbSearchColumns: validSearchCols.length > 0 ? validSearchCols : schema.columns.slice(0, 8),
    lastSyncedAt: now,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };

  store.sources.push(created);
  writeStore(store);
  return toPublicSource(created);
}

function sanitizeSheetRows(
  headers: string[],
  rows: Record<string, string>[]
): { headers: string[]; rows: Record<string, string>[] } {
  const cleanHeaders = headers
    .map((h) => String(h ?? '').trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, 40);

  const cleanRows: Record<string, string>[] = [];
  for (const row of rows.slice(0, MAX_SHEET_ROWS)) {
    if (!row || typeof row !== 'object') continue;
    const cleaned: Record<string, string> = {};
    let hasValue = false;
    for (const [k, v] of Object.entries(row)) {
      const ck = String(k ?? '').trim().slice(0, 80);
      if (!ck) continue;
      const cv = String(v ?? '').trim().slice(0, 600);
      if (cv) hasValue = true;
      cleaned[ck] = cv;
    }
    if (hasValue) cleanRows.push(cleaned);
  }
  return { headers: cleanHeaders, rows: cleanRows };
}

export function addOrUpdateSheetKnowledgeSource(options: {
  agentId: string;
  sourceId?: string;
  title?: string;
  description?: string;
  spreadsheetId: string;
  spreadsheetTitle: string;
  sheetName: string;
  headers: string[];
  rows: Record<string, string>[];
}): AgentKnowledgeSource {
  const agentId = sanitizeAgentId(options.agentId);
  const spreadsheetId = String(options.spreadsheetId ?? '').trim().replace(/[^a-zA-Z0-9-_]/g, '');
  const sheetName = String(options.sheetName ?? '').trim().slice(0, 120);
  if (!spreadsheetId || spreadsheetId.length < 15) {
    throw new Error('Provide a valid Google Spreadsheet ID or URL.');
  }
  if (!sheetName) {
    throw new Error('Select a sheet tab name.');
  }

  const sanitized = sanitizeSheetRows(
    Array.isArray(options.headers) ? options.headers : [],
    Array.isArray(options.rows) ? options.rows : []
  );

  const store = readStore();
  const now = new Date().toISOString();

  if (options.sourceId) {
    const existing = store.sources.find(
      (s) => s.id === options.sourceId && s.agentId === agentId && s.type === 'google_sheets'
    );
    if (existing) {
      existing.title = String(options.title ?? existing.title).trim().slice(0, 120) || existing.title;
      existing.description =
        options.description !== undefined
          ? String(options.description).trim().slice(0, 280)
          : existing.description;
      existing.spreadsheetId = spreadsheetId;
      existing.spreadsheetTitle = String(options.spreadsheetTitle || existing.spreadsheetTitle || 'Google Sheet').slice(0, 160);
      existing.sheetName = sheetName;
      existing.sheetHeaders = sanitized.headers;
      existing.sheetRows = sanitized.rows;
      existing.sheetRowCount = sanitized.rows.length;
      existing.charCount = sanitized.rows.reduce(
        (acc, r) => acc + JSON.stringify(r).length,
        0
      );
      existing.lastSyncedAt = now;
      existing.lastError = null;
      existing.updatedAt = now;
      writeStore(store);
      return toPublicSource(existing);
    }
  }

  if (store.sources.filter((s) => s.agentId === agentId).length >= MAX_SOURCES_PER_AGENT) {
    throw new Error(`Maximum of ${MAX_SOURCES_PER_AGENT} knowledge sources per agent reached.`);
  }

  const spreadsheetTitle = String(options.spreadsheetTitle || 'Google Sheet').trim().slice(0, 160);
  const created: StoredKnowledgeSource = {
    id: `kb_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    agentId,
    type: 'google_sheets',
    title:
      String(options.title ?? '').trim().slice(0, 120) ||
      `${spreadsheetTitle} (${sheetName})`,
    description:
      String(options.description ?? '').trim().slice(0, 280) ||
      `Google Sheet "${sheetName}" synced for live customer order/ticket status & fact lookups.`,
    enabled: true,
    charCount: sanitized.rows.reduce((acc, r) => acc + JSON.stringify(r).length, 0),
    spreadsheetId,
    spreadsheetTitle,
    sheetName,
    sheetHeaders: sanitized.headers,
    sheetRows: sanitized.rows,
    sheetRowCount: sanitized.rows.length,
    lastSyncedAt: now,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };

  store.sources.push(created);
  writeStore(store);
  return toPublicSource(created);
}

export function updateKnowledgeSource(
  agentId: string,
  sourceId: string,
  patch: {
    enabled?: boolean;
    title?: string;
    description?: string;
    content?: string;
    dbSearchColumns?: string[];
  }
): AgentKnowledgeSource | null {
  const cleanAgentId = sanitizeAgentId(agentId);
  const store = readStore();
  const target = store.sources.find((s) => s.id === sourceId && s.agentId === cleanAgentId);
  if (!target) return null;

  if (typeof patch.enabled === 'boolean') target.enabled = patch.enabled;
  if (typeof patch.title === 'string' && patch.title.trim()) {
    target.title = patch.title.trim().slice(0, 120);
  }
  if (typeof patch.description === 'string') {
    target.description = patch.description.trim().slice(0, 280);
  }
  if (typeof patch.content === 'string' && target.type === 'text_note') {
    target.content = patch.content.trim().slice(0, MAX_STORED_TEXT_CHARS);
    target.charCount = target.content.length;
  }
  if (Array.isArray(patch.dbSearchColumns) && target.type === 'database' && target.dbColumns) {
    const valid = patch.dbSearchColumns.filter((c) => target.dbColumns!.includes(c));
    if (valid.length > 0) target.dbSearchColumns = valid;
  }
  target.updatedAt = new Date().toISOString();
  writeStore(store);
  return toPublicSource(target);
}

export async function resyncKnowledgeSource(
  agentId: string,
  sourceId: string,
  googleAccessToken?: string
): Promise<AgentKnowledgeSource> {
  const cleanAgentId = sanitizeAgentId(agentId);
  const store = readStore();
  const target = store.sources.find((s) => s.id === sourceId && s.agentId === cleanAgentId);
  if (!target) {
    throw new Error('Knowledge source not found.');
  }

  const now = new Date().toISOString();

  if (target.type === 'url' && target.url) {
    const fetched = await fetchPublicUrlContent(target.url);
    target.url = fetched.finalUrl;
    target.content = fetched.text;
    target.charCount = fetched.text.length;
    target.lastSyncedAt = now;
    target.lastError = null;
    target.updatedAt = now;
    writeStore(store);
    return toPublicSource(target);
  }

  if (target.type === 'database' && target.dbEngine && target.dbTable) {
    const tables = await listDatabaseTables(target.dbEngine);
    const schema = tables.find((t) => t.name === target.dbTable);
    if (!schema) {
      throw new Error(`Table "${target.dbTable}" no longer exists in ${target.dbEngine.toUpperCase()}.`);
    }
    target.dbColumns = schema.columns;
    target.dbPrimaryKey = schema.primaryKey;
    target.lastSyncedAt = now;
    target.lastError = null;
    target.updatedAt = now;
    writeStore(store);
    return toPublicSource(target);
  }

  if (target.type === 'google_sheets' && target.spreadsheetId && target.sheetName) {
    if (!googleAccessToken) {
      throw new Error('Sign in with Google Sheets first to re-sync this spreadsheet.');
    }
    const live = await fetchLiveGoogleSheetRows(
      target.spreadsheetId,
      target.sheetName,
      googleAccessToken
    );
    const sanitized = sanitizeSheetRows(live.headers, live.rows);
    target.sheetHeaders = sanitized.headers;
    target.sheetRows = sanitized.rows;
    target.sheetRowCount = sanitized.rows.length;
    target.charCount = sanitized.rows.reduce((acc, r) => acc + JSON.stringify(r).length, 0);
    target.lastSyncedAt = now;
    target.lastError = null;
    target.updatedAt = now;
    writeStore(store);
    return toPublicSource(target);
  }

  return toPublicSource(target);
}

export function deleteKnowledgeSource(agentId: string, sourceId: string): boolean {
  const cleanAgentId = sanitizeAgentId(agentId);
  const store = readStore();
  const prevLen = store.sources.length;
  store.sources = store.sources.filter(
    (s) => !(s.id === sourceId && s.agentId === cleanAgentId)
  );
  if (store.sources.length === prevLen) return false;
  writeStore(store);
  return true;
}

// ---------------------------------------------------------------------------
// Live Google Sheets Read (Server-side using ephemeral in-memory Bearer token)
// ---------------------------------------------------------------------------

async function fetchLiveGoogleSheetRows(
  spreadsheetId: string,
  sheetName: string,
  accessToken: string
): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const escapedTab = `'${sheetName.replace(/'/g, "''")}'`;
  const range = `${escapedTab}!A1:AZ${MAX_SHEET_ROWS + 1}`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}?majorDimension=ROWS`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw new Error(`Google Sheets API returned HTTP ${res.status}`);
  }

  const data = (await res.json()) as { values?: string[][] };
  const rawValues = Array.isArray(data.values) ? data.values : [];
  if (rawValues.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = rawValues[0].map((h, i) => String(h ?? '').trim() || `Column_${i + 1}`);
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < rawValues.length; i++) {
    const rawRow = rawValues[i] ?? [];
    const record: Record<string, string> = {};
    let hasValue = false;
    headers.forEach((h, idx) => {
      const val = String(rawRow[idx] ?? '').trim();
      if (val) hasValue = true;
      record[h] = val;
    });
    if (hasValue) rows.push(record);
  }
  return { headers, rows };
}

// ---------------------------------------------------------------------------
// Unified Live Search / Lookup Engine (Used by Gemini Live Tool + Test UI)
// ---------------------------------------------------------------------------

function extractQueryTerms(query: string): string[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [];
  const words = trimmed
    .split(/[\s,;:?!/|"'()]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2)
    .filter(
      (w) =>
        !/^(what|is|the|my|of|for|to|in|on|at|a|an|status|check|current|please|can|you|tell|me|about|find|lookup|get|give|show|how|much|are|do|we|have)$/i.test(
          w
        )
    );
  return Array.from(new Set(words.length > 0 ? words : [trimmed])).slice(0, 8);
}

function searchStructuredRows(
  rows: Record<string, string>[],
  query: string,
  limit = 6
): { record: Record<string, string>; score: number }[] {
  const lowerFull = query.trim().toLowerCase();
  const digitsOnly = lowerFull.replace(/\D/g, '');
  const terms = extractQueryTerms(query);

  if (!lowerFull) {
    return rows.slice(0, limit).map((record) => ({ record, score: 1 }));
  }

  const scored: { record: Record<string, string>; score: number }[] = [];
  for (const record of rows) {
    let score = 0;
    for (const val of Object.values(record)) {
      const cell = val.toLowerCase();
      if (!cell) continue;
      if (cell === lowerFull) score += 25;
      else if (cell.includes(lowerFull)) score += 12;

      if (digitsOnly.length >= 6) {
        const cellDigits = cell.replace(/\D/g, '');
        if (cellDigits && (cellDigits === digitsOnly || cellDigits.endsWith(digitsOnly.slice(-10)))) {
          score += 20;
        }
      }

      for (const term of terms) {
        if (cell === term) score += 10;
        else if (cell.includes(term)) score += 4;
      }
    }
    if (score > 0) {
      scored.push({ record, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

function searchDocumentText(
  content: string,
  query: string,
  limit = 3
): { snippet: string; score: number }[] {
  const clean = content.trim();
  if (!clean) return [];

  // Split into readable chunks of ~450-650 chars
  const paragraphs = clean
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let buffer = '';
  for (const p of paragraphs) {
    if (buffer.length + p.length + 2 <= 650) {
      buffer = buffer ? `${buffer}\n${p}` : p;
    } else {
      if (buffer) chunks.push(buffer);
      if (p.length > 750) {
        for (let i = 0; i < p.length; i += 550) {
          chunks.push(p.slice(i, i + 650));
        }
        buffer = '';
      } else {
        buffer = p;
      }
    }
  }
  if (buffer) chunks.push(buffer);

  const lowerFull = query.trim().toLowerCase();
  const terms = extractQueryTerms(query);

  if (!lowerFull) {
    return chunks.slice(0, 1).map((snippet) => ({ snippet, score: 1 }));
  }

  const scored: { snippet: string; score: number }[] = [];
  for (const chunk of chunks) {
    const lowerChunk = chunk.toLowerCase();
    let score = 0;
    if (lowerChunk.includes(lowerFull)) score += 15;
    for (const term of terms) {
      if (lowerChunk.includes(term)) {
        score += 5;
      }
    }
    if (score > 0) {
      scored.push({ snippet: chunk.slice(0, 700), score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

export async function queryAgentKnowledgeBase(options: {
  agentId: string;
  query: string;
  sourceType?: KnowledgeSourceType | 'all';
  googleAccessToken?: string | null;
  limit?: number;
}): Promise<KnowledgeQueryResponse> {
  const agentId = sanitizeAgentId(options.agentId);
  const query = String(options.query ?? '').trim().slice(0, 300);
  const maxMatches = Math.max(1, Math.min(12, Number(options.limit ?? 8) || 8));

  const store = readStore();
  const enabledSources = store.sources.filter(
    (s) =>
      s.agentId === agentId &&
      s.enabled &&
      (!options.sourceType || options.sourceType === 'all' || s.type === options.sourceType)
  );

  const matches: KnowledgeQueryMatch[] = [];
  const checkedSources: KnowledgeQueryResponse['checkedSources'] = [];

  for (const src of enabledSources) {
    try {
      if (src.type === 'database' && src.dbEngine && src.dbTable) {
        const res = await searchDatabaseRows({
          engine: src.dbEngine,
          table: src.dbTable,
          searchColumns: src.dbSearchColumns,
          query,
          limit: 5,
        });
        checkedSources.push({
          id: src.id,
          title: src.title,
          type: src.type,
          mode: `live_${src.dbEngine}`,
          hits: res.rows.length,
        });
        res.rows.forEach((row, idx) => {
          matches.push({
            sourceId: src.id,
            sourceTitle: src.title,
            sourceType: 'database',
            mode: 'live_db',
            score: 30 - idx,
            record: row.values,
          });
        });
        continue;
      }

      if (src.type === 'google_sheets' && src.spreadsheetId && src.sheetName) {
        let rows = src.sheetRows ?? [];
        let mode: 'live_sheets' | 'synced_sheets' = 'synced_sheets';

        if (options.googleAccessToken) {
          try {
            const live = await fetchLiveGoogleSheetRows(
              src.spreadsheetId,
              src.sheetName,
              options.googleAccessToken
            );
            rows = live.rows;
            mode = 'live_sheets';
          } catch {
            // Fall back cleanly to synced snapshot if token expired or offline
            mode = 'synced_sheets';
          }
        }

        const hits = searchStructuredRows(rows, query, 5);
        checkedSources.push({
          id: src.id,
          title: src.title,
          type: src.type,
          mode,
          hits: hits.length,
        });
        for (const hit of hits) {
          matches.push({
            sourceId: src.id,
            sourceTitle: src.title,
            sourceType: 'google_sheets',
            mode,
            score: hit.score + 5,
            record: hit.record,
          });
        }
        continue;
      }

      if (src.type === 'excel' && Array.isArray(src.sheetRows)) {
        const hits = searchStructuredRows(src.sheetRows, query, 6);
        checkedSources.push({
          id: src.id,
          title: src.title,
          type: src.type,
          mode: 'excel_rows',
          hits: hits.length,
        });
        for (const hit of hits) {
          matches.push({
            sourceId: src.id,
            sourceTitle: src.title,
            sourceType: 'excel',
            mode: 'excel_rows',
            score: hit.score + 5,
            record: hit.record,
          });
        }
        continue;
      }

      if (src.content) {
        const hits = searchDocumentText(src.content, query, 3);
        checkedSources.push({
          id: src.id,
          title: src.title,
          type: src.type,
          mode: 'document_search',
          hits: hits.length,
        });
        for (const hit of hits) {
          matches.push({
            sourceId: src.id,
            sourceTitle: src.title,
            sourceType: src.type,
            mode: 'document_excerpt',
            score: hit.score,
            snippet: hit.snippet,
          });
        }
      }
    } catch (err) {
      checkedSources.push({
        id: src.id,
        title: src.title,
        type: src.type,
        mode: 'error',
        hits: 0,
        error: err instanceof Error ? err.message : 'Lookup failed',
      });
    }
  }

  matches.sort((a, b) => b.score - a.score);

  return {
    query,
    sourcesChecked: enabledSources.length,
    matchCount: matches.length,
    matches: matches.slice(0, maxMatches),
    checkedSources,
  };
}

// ---------------------------------------------------------------------------
// Voice Agent System Prompt Context Builder
// ---------------------------------------------------------------------------

export function getEnabledKnowledgeSources(agentId: string): AgentKnowledgeSource[] {
  try {
    return listAgentKnowledgeSources(agentId).filter((s) => s.enabled);
  } catch {
    return [];
  }
}

export function buildKnowledgeSystemContext(agentId: string): string {
  const sources = getEnabledKnowledgeSources(agentId);
  if (sources.length === 0) return '';

  const lines: string[] = [
    'Connected Agent Knowledge Base Sources (LIVE ACCESS via queryKnowledgeBase tool):',
    'Whenever a caller asks for their current order status, support ticket status, booking/enquiry status, pricing, policy, or any fact covered by the sources below, IMMEDIATELY call the queryKnowledgeBase tool using their name, phone number, order/ticket ID, or question, then answer accurately from the returned data. Never guess or fabricate a status.',
  ];

  const inlineSnippets: string[] = [];
  let inlineBudget = 3500;

  for (const src of sources) {
    if (src.type === 'database') {
      lines.push(
        `- [Live Database — ${src.dbEngine?.toUpperCase()}] "${src.title}" (table: ${src.dbTable}; columns: ${(src.dbColumns ?? []).join(', ')})${src.description ? ` — ${src.description}` : ''}`
      );
    } else if (src.type === 'google_sheets') {
      lines.push(
        `- [Google Sheet] "${src.title}" (tab: ${src.sheetName}; columns: ${(src.sheetHeaders ?? []).join(', ')}; ${src.sheetRowCount ?? 0} rows)${src.description ? ` — ${src.description}` : ''}`
      );
    } else if (src.type === 'excel') {
      lines.push(
        `- [Excel / CSV File] "${src.title}" (file: ${src.fileName ?? 'spreadsheet'}; sheet: ${src.sheetName ?? 'Sheet1'}; columns: ${(src.sheetHeaders ?? []).slice(0, 20).join(', ')}; ${src.sheetRowCount ?? 0} rows)${src.description ? ` — ${src.description}` : ''}`
      );
    } else if (src.type === 'pdf') {
      lines.push(
        `- [PDF Document] "${src.title}" (${src.pageCount ?? 1} pages, ${src.charCount} chars)${src.description ? ` — ${src.description}` : ''}`
      );
      if (src.content && inlineBudget > 250) {
        const excerpt = src.content.slice(0, Math.min(900, inlineBudget));
        inlineSnippets.push(`[PDF: ${src.title}]\n${excerpt}`);
        inlineBudget -= excerpt.length;
      }
    } else if (src.type === 'url') {
      lines.push(
        `- [Website URL] "${src.title}" (${src.url})${src.description ? ` — ${src.description}` : ''}`
      );
      if (src.content && inlineBudget > 250) {
        const excerpt = src.content.slice(0, Math.min(900, inlineBudget));
        inlineSnippets.push(`[URL: ${src.title}]\n${excerpt}`);
        inlineBudget -= excerpt.length;
      }
    } else if (src.type === 'text_note') {
      lines.push(`- [Text Note] "${src.title}"${src.description ? ` — ${src.description}` : ''}`);
      if (src.content && inlineBudget > 250) {
        const excerpt = src.content.slice(0, Math.min(1200, inlineBudget));
        inlineSnippets.push(`[Note: ${src.title}]\n${excerpt}`);
        inlineBudget -= excerpt.length;
      }
    }
  }

  if (inlineSnippets.length > 0) {
    lines.push('\nKey Knowledge Excerpts (call queryKnowledgeBase for full search or live status records):\n' + inlineSnippets.join('\n\n'));
  }

  return lines.join('\n');
}
