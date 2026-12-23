import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import path from 'path';
import type {
  CustomerLead,
  LeadSyncConfig,
  LeadSyncDeliveryResult,
  LeadSyncTargetType,
} from '../src/types/agent';
import { patchStoredLead } from './leadStore';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const SYNC_CONFIG_FILE = path.join(DATA_DIR, 'lead-sync.json');

interface PersistedSyncConfig {
  enabled: boolean;
  targetType: LeadSyncTargetType;
  webhookUrl: string;
  autoSyncOnCapture: boolean;
  customHeaderName: string;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestStatus: number | null;
  lastTestMessage: string | null;
}

const DEFAULT_SYNC_CONFIG: PersistedSyncConfig = {
  enabled: false,
  targetType: 'google_sheets',
  webhookUrl: '',
  autoSyncOnCapture: true,
  customHeaderName: 'X-Webhook-Secret',
  lastTestAt: null,
  lastTestOk: null,
  lastTestStatus: null,
  lastTestMessage: null,
};

const FORBIDDEN_HEADER_NAMES = new Set([
  'host',
  'content-length',
  'content-type',
  'connection',
  'transfer-encoding',
  'cookie',
  'origin',
  'referer',
]);

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readPersistedConfig(): PersistedSyncConfig {
  try {
    ensureDataDir();
    if (!fs.existsSync(SYNC_CONFIG_FILE)) return { ...DEFAULT_SYNC_CONFIG };
    const raw = fs.readFileSync(SYNC_CONFIG_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedSyncConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      targetType:
        parsed.targetType === 'crm_webhook' || parsed.targetType === 'zapier_make'
          ? parsed.targetType
          : 'google_sheets',
      webhookUrl: typeof parsed.webhookUrl === 'string' ? parsed.webhookUrl.trim() : '',
      autoSyncOnCapture: parsed.autoSyncOnCapture !== false,
      customHeaderName: sanitizeHeaderName(parsed.customHeaderName),
      lastTestAt: typeof parsed.lastTestAt === 'string' ? parsed.lastTestAt : null,
      lastTestOk: typeof parsed.lastTestOk === 'boolean' ? parsed.lastTestOk : null,
      lastTestStatus: typeof parsed.lastTestStatus === 'number' ? parsed.lastTestStatus : null,
      lastTestMessage:
        typeof parsed.lastTestMessage === 'string' ? parsed.lastTestMessage : null,
    };
  } catch (err) {
    console.error('Failed to read lead sync config:', err);
    return { ...DEFAULT_SYNC_CONFIG };
  }
}

function writePersistedConfig(config: PersistedSyncConfig): void {
  ensureDataDir();
  const tmpFile = `${SYNC_CONFIG_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(config, null, 2), 'utf8');
  fs.renameSync(tmpFile, SYNC_CONFIG_FILE);
}

export function sanitizeHeaderName(raw: unknown): string {
  const candidate = typeof raw === 'string' ? raw.trim() : '';
  if (
    candidate.length >= 2 &&
    candidate.length <= 64 &&
    /^[A-Za-z0-9-]+$/.test(candidate) &&
    !FORBIDDEN_HEADER_NAMES.has(candidate.toLowerCase())
  ) {
    return candidate;
  }
  return 'X-Webhook-Secret';
}

export function getLeadSyncConfig(): LeadSyncConfig {
  const persisted = readPersistedConfig();
  return {
    ...persisted,
    hasSecretEnv: Boolean(process.env.LEAD_WEBHOOK_SECRET?.trim()),
  };
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const ipVersion = net.isIP(ip);
  if (ipVersion === 4) {
    return isPrivateOrReservedIpv4(ip);
  }
  if (ipVersion === 6) {
    const normalized = ip.toLowerCase();
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // unique local
    if (
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    ) {
      return true; // link-local
    }
    if (normalized.startsWith('::ffff:')) {
      const mappedV4 = normalized.slice('::ffff:'.length);
      if (net.isIP(mappedV4) === 4) {
        return isPrivateOrReservedIpv4(mappedV4);
      }
    }
    return false;
  }
  return true;
}

/**
 * Validates that an outbound webhook URL is a safe public HTTPS endpoint
 * (blocking loopback, link-local metadata, private LAN ranges, and unsafe schemes).
 */
export async function validateSafeWebhookUrl(rawUrl: string): Promise<URL> {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new Error('Enter a valid HTTPS webhook URL (max 2,048 characters).');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Webhook URL is not a valid URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Webhook URL must use HTTPS (https://...).');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Webhook URL must not include embedded credentials.');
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
    throw new Error('Private, localhost, and internal network webhook URLs are not allowed.');
  }

  if (net.isIP(host) !== 0) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Private or loopback IP addresses are not allowed for webhook sync.');
    }
    return parsed;
  }

  let resolved: { address: string }[];
  try {
    resolved = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`Unable to resolve webhook hostname "${host}".`);
  }

  if (!resolved.length || resolved.some((entry) => isPrivateOrReservedIp(entry.address))) {
    throw new Error('Webhook hostname resolves to a restricted private or loopback network.');
  }

  return parsed;
}

export async function saveLeadSyncConfig(input: {
  enabled?: unknown;
  targetType?: unknown;
  webhookUrl?: unknown;
  autoSyncOnCapture?: unknown;
  customHeaderName?: unknown;
}): Promise<LeadSyncConfig> {
  const current = readPersistedConfig();
  const webhookUrl =
    typeof input.webhookUrl === 'string' ? input.webhookUrl.trim() : current.webhookUrl;
  const enabled = typeof input.enabled === 'boolean' ? input.enabled : current.enabled;

  if (webhookUrl) {
    await validateSafeWebhookUrl(webhookUrl);
  } else if (enabled) {
    throw new Error('Provide an HTTPS webhook URL before enabling external sync.');
  }

  const targetType: LeadSyncTargetType =
    input.targetType === 'crm_webhook' || input.targetType === 'zapier_make'
      ? input.targetType
      : input.targetType === 'google_sheets'
      ? 'google_sheets'
      : current.targetType;

  const updated: PersistedSyncConfig = {
    ...current,
    enabled,
    targetType,
    webhookUrl,
    autoSyncOnCapture:
      typeof input.autoSyncOnCapture === 'boolean'
        ? input.autoSyncOnCapture
        : current.autoSyncOnCapture,
    customHeaderName:
      input.customHeaderName !== undefined
        ? sanitizeHeaderName(input.customHeaderName)
        : current.customHeaderName,
  };

  writePersistedConfig(updated);
  return getLeadSyncConfig();
}

async function postWebhookSafe(
  webhookUrl: string,
  customHeaderName: string,
  payload: Record<string, unknown>
): Promise<LeadSyncDeliveryResult> {
  const startedAt = Date.now();
  const syncedAt = new Date().toISOString();

  let currentUrl = (await validateSafeWebhookUrl(webhookUrl)).toString();
  const bodyStr = JSON.stringify(payload);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'Cadence-LeadSync/1.0',
  };

  const secret = process.env.LEAD_WEBHOOK_SECRET?.trim();
  if (secret) {
    const safeHeader = sanitizeHeaderName(customHeaderName);
    if (safeHeader.toLowerCase() === 'authorization') {
      headers.Authorization = secret.toLowerCase().startsWith('bearer ')
        ? secret
        : `Bearer ${secret}`;
    } else {
      headers[safeHeader] = secret;
    }
  }

  // Follow up to 2 validated HTTPS redirects (required for Google Sheets Apps Script Web Apps)
  const maxRedirects = 2;
  let finalResponse: Response | null = null;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const method = hop === 0 ? 'POST' : 'GET';
      const res = await fetch(currentUrl, {
        method,
        headers: method === 'POST' ? headers : { 'User-Agent': 'Cadence-LeadSync/1.0' },
        body: method === 'POST' ? bodyStr : undefined,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location || hop === maxRedirects) {
          finalResponse = res;
          break;
        }
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = (await validateSafeWebhookUrl(nextUrl)).toString();
        continue;
      }

      finalResponse = res;
      break;
    } finally {
      clearTimeout(timeout);
    }
  }

  const latencyMs = Date.now() - startedAt;
  if (!finalResponse) {
    return {
      ok: false,
      status: null,
      latencyMs,
      message: 'No response received from webhook endpoint.',
      syncedAt,
    };
  }

  let preview = '';
  try {
    preview = (await finalResponse.text()).replace(/\s+/g, ' ').trim().slice(0, 220);
  } catch {
    preview = '';
  }

  const ok = finalResponse.status >= 200 && finalResponse.status < 300;
  return {
    ok,
    status: finalResponse.status,
    latencyMs,
    message: ok
      ? `Delivered (HTTP ${finalResponse.status})${preview ? ` · ${preview.slice(0, 90)}` : ''}`
      : `Webhook responded with HTTP ${finalResponse.status}${preview ? `: ${preview.slice(0, 120)}` : ''}`,
    syncedAt,
  };
}

export function buildLeadWebhookPayload(
  lead: CustomerLead,
  event: 'lead.captured' | 'lead.updated' | 'lead.manual_sync'
): Record<string, unknown> {
  return {
    event,
    sentAt: new Date().toISOString(),
    source: 'Cadence AI Voice Agent',
    lead: {
      id: lead.id,
      referenceCode: lead.referenceCode,
      customerName: lead.customerName,
      phoneNumber: lead.phoneNumber,
      whatsappNumber: lead.whatsappNumber,
      location: lead.location,
      preferredLanguage: lead.preferredLanguage,
      eventType: lead.eventType,
      eventDate: lead.eventDate,
      requiredDeliveryDate: lead.requiredDeliveryDate,
      productInterest: lead.productInterest,
      productCode: lead.productCode,
      quantity: lead.quantity,
      budgetInr: lead.budgetInr,
      printingRequirements: lead.printingRequirements,
      pipelineStage: lead.pipelineStage,
      priority: lead.priority,
      bantScore: lead.bantScore,
      callOutcome: lead.callOutcome,
      callbackDateTime: lead.callbackDateTime,
      nextAction: lead.nextAction,
      optedOut: lead.optedOut,
      summary: lead.summary,
      sourceChannel: lead.sourceChannel,
      sourceCallId: lead.sourceCallId,
      agentName: lead.agentName,
      createdAt: lead.createdAt,
      updatedAt: lead.updatedAt,
    },
  };
}

export async function syncLeadToExternalWebhook(
  lead: CustomerLead,
  event: 'lead.captured' | 'lead.updated' | 'lead.manual_sync' = 'lead.captured',
  options?: { force?: boolean }
): Promise<{ lead: CustomerLead; result: LeadSyncDeliveryResult | null }> {
  const config = readPersistedConfig();
  if (!config.webhookUrl || (!options?.force && (!config.enabled || !config.autoSyncOnCapture))) {
    return { lead, result: null };
  }

  try {
    const payload = buildLeadWebhookPayload(lead, event);
    const result = await postWebhookSafe(config.webhookUrl, config.customHeaderName, payload);
    const updated =
      patchStoredLead(lead.id, {
        syncStatus: result.ok ? 'synced' : 'failed',
        lastSyncedAt: result.ok ? result.syncedAt : lead.lastSyncedAt,
        lastSyncHttpStatus: result.status,
        lastSyncError: result.ok ? null : result.message,
      }) ?? lead;
    return { lead: updated, result };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'External webhook delivery failed.';
    const updated =
      patchStoredLead(lead.id, {
        syncStatus: 'failed',
        lastSyncHttpStatus: null,
        lastSyncError: message,
      }) ?? lead;
    return {
      lead: updated,
      result: {
        ok: false,
        status: null,
        latencyMs: 0,
        message,
        syncedAt: new Date().toISOString(),
      },
    };
  }
}

export async function sendTestWebhookDelivery(): Promise<{
  config: LeadSyncConfig;
  result: LeadSyncDeliveryResult;
}> {
  const current = readPersistedConfig();
  if (!current.webhookUrl) {
    throw new Error('Save an HTTPS webhook URL first before testing.');
  }

  const samplePayload: Record<string, unknown> = {
    event: 'lead.test',
    sentAt: new Date().toISOString(),
    source: 'Cadence AI Voice Agent',
    lead: {
      id: 'lead_test_sample',
      referenceCode: 'SPP-LD-TEST',
      customerName: 'Test Customer (Sri Padmavathi Press)',
      phoneNumber: '+91 98765 43210',
      whatsappNumber: '+91 98765 43210',
      location: 'Vellore, Tamil Nadu',
      preferredLanguage: 'Tamil',
      eventType: 'Wedding',
      eventDate: '2026-02-18',
      requiredDeliveryDate: '2026-02-01',
      productInterest: 'Traditional Kanchipuram Silk Border Wedding Card',
      productCode: 'SPP-T102',
      quantity: 500,
      budgetInr: '₹35 per card',
      printingRequirements: 'Tamil + English gold foil printing',
      pipelineStage: 'Quotation Requested',
      priority: 'Hot',
      bantScore: 85,
      callOutcome: 'Quotation Requested',
      callbackDateTime: 'Tomorrow 11:00 AM IST',
      nextAction: 'Share final quotation on WhatsApp',
      optedOut: false,
      summary: 'Sample test payload from Cadence Live Operations & Leads Sync.',
      sourceChannel: 'web',
      sourceCallId: null,
      agentName: 'Priya',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  };

  let result: LeadSyncDeliveryResult;
  try {
    result = await postWebhookSafe(
      current.webhookUrl,
      current.customHeaderName,
      samplePayload
    );
  } catch (err) {
    result = {
      ok: false,
      status: null,
      latencyMs: 0,
      message: err instanceof Error ? err.message : 'Test delivery failed.',
      syncedAt: new Date().toISOString(),
    };
  }

  const updated: PersistedSyncConfig = {
    ...current,
    lastTestAt: result.syncedAt,
    lastTestOk: result.ok,
    lastTestStatus: result.status,
    lastTestMessage: result.message,
  };
  writePersistedConfig(updated);

  return {
    config: getLeadSyncConfig(),
    result,
  };
}
