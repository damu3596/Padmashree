import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  CustomerLead,
  LeadPipelineStage,
  LeadPriority,
  LeadSyncStatus,
  LeadToolEvent,
} from '../src/types/agent';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const LEADS_FILE = path.join(DATA_DIR, 'leads.json');
const MAX_STORED_LEADS = 1000;

export const ALLOWED_PIPELINE_STAGES: readonly LeadPipelineStage[] = [
  'New Lead',
  'Contacted',
  'Qualified',
  'Catalogue Shared',
  'Quotation Requested',
  'Quotation Shared',
  'Callback Scheduled',
  'Order Requested',
  'Order Confirmed',
  'Complaint',
  'Not Interested',
  'Do Not Contact',
  'Closed',
] as const;

const PIPELINE_STAGE_SET = new Set<string>(ALLOWED_PIPELINE_STAGES);

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function isValidLeadId(id: string): boolean {
  return /^lead_[a-zA-Z0-9_-]{4,64}$/.test(id);
}

function cleanString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function cleanLongText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).trim().slice(0, maxLen);
}

export function normalizePhoneKey(raw: string): string {
  const digits = raw.replace(/[^\d]/g, '');
  if (digits.length >= 10) {
    return digits.slice(-10);
  }
  return digits;
}

export function normalizePipelineStage(
  raw: unknown,
  fallback: LeadPipelineStage = 'New Lead'
): LeadPipelineStage {
  const str = cleanString(raw, 60);
  if (!str) return fallback;
  if (PIPELINE_STAGE_SET.has(str)) {
    return str as LeadPipelineStage;
  }
  const lower = str.toLowerCase();
  if (lower.includes('do not contact') || lower.includes('opt out') || lower.includes('opt-out')) {
    return 'Do Not Contact';
  }
  if (lower.includes('complaint')) return 'Complaint';
  if (lower.includes('not interested') || lower.includes('lost')) return 'Not Interested';
  if (lower.includes('order confirm')) return 'Order Confirmed';
  if (lower.includes('order request')) return 'Order Requested';
  if (lower.includes('quotation shar') || lower.includes('quote shar')) return 'Quotation Shared';
  if (lower.includes('quotation') || lower.includes('quote')) return 'Quotation Requested';
  if (lower.includes('catalogue') || lower.includes('catalog')) return 'Catalogue Shared';
  if (lower.includes('callback') || lower.includes('appointment') || lower.includes('visit')) {
    return 'Callback Scheduled';
  }
  if (lower.includes('qualif')) return 'Qualified';
  if (lower.includes('contact')) return 'Contacted';
  if (lower.includes('closed') || lower.includes('deliver')) return 'Closed';
  return fallback;
}

export function deriveLeadPriority(
  bantScore: number | null,
  stage: LeadPipelineStage
): LeadPriority {
  if (bantScore !== null && Number.isFinite(bantScore)) {
    if (bantScore >= 80) return 'Hot';
    if (bantScore >= 50) return 'Warm';
    return 'Cold';
  }
  if (
    stage === 'Order Confirmed' ||
    stage === 'Order Requested' ||
    stage === 'Quotation Requested' ||
    stage === 'Quotation Shared'
  ) {
    return 'Hot';
  }
  if (stage === 'Qualified' || stage === 'Catalogue Shared' || stage === 'Callback Scheduled') {
    return 'Warm';
  }
  if (stage === 'Not Interested' || stage === 'Do Not Contact') {
    return 'Cold';
  }
  return 'Unscored';
}

function parseOptionalInt(value: unknown, min: number, max: number): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  const rounded = Math.round(num);
  return Math.max(min, Math.min(max, rounded));
}

function writeLeadsFile(leads: CustomerLead[]): void {
  ensureDataDir();
  const trimmed = leads
    .slice()
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .slice(0, MAX_STORED_LEADS);
  const tmpFile = `${LEADS_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(trimmed, null, 2), 'utf8');
  fs.renameSync(tmpFile, LEADS_FILE);
}

export function loadStoredLeads(): CustomerLead[] {
  try {
    ensureDataDir();
    if (!fs.existsSync(LEADS_FILE)) return [];
    const raw = fs.readFileSync(LEADS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CustomerLead[]) : [];
  } catch (err) {
    console.error('Failed to read stored leads:', err);
    return [];
  }
}

export function getStoredLead(id: string): CustomerLead | null {
  if (!isValidLeadId(id)) return null;
  const leads = loadStoredLeads();
  return leads.find((l) => l.id === id) ?? null;
}

export function findLeadByPhoneOrName(
  phoneNumber?: string,
  customerName?: string
): CustomerLead | null {
  const leads = loadStoredLeads();
  const phoneKey = normalizePhoneKey(phoneNumber ?? '');
  if (phoneKey.length >= 7) {
    const byPhone = leads.find(
      (l) =>
        normalizePhoneKey(l.phoneNumber) === phoneKey ||
        normalizePhoneKey(l.whatsappNumber) === phoneKey
    );
    if (byPhone) return byPhone;
  }
  const cleanName = cleanString(customerName, 100).toLowerCase();
  if (cleanName.length >= 2) {
    const byName = leads.find((l) => l.customerName.toLowerCase() === cleanName);
    if (byName) return byName;
  }
  return null;
}

export interface UpsertLeadInput {
  id?: string;
  customerName?: unknown;
  phoneNumber?: unknown;
  whatsappNumber?: unknown;
  location?: unknown;
  preferredLanguage?: unknown;
  eventType?: unknown;
  eventDate?: unknown;
  requiredDeliveryDate?: unknown;
  productInterest?: unknown;
  productCode?: unknown;
  quantity?: unknown;
  budgetInr?: unknown;
  printingRequirements?: unknown;
  pipelineStage?: unknown;
  callOutcome?: unknown;
  bantScore?: unknown;
  callbackDateTime?: unknown;
  nextAction?: unknown;
  summary?: unknown;
  optedOut?: unknown;
  sourceChannel?: 'web' | 'telecmi' | 'manual';
  sourceCallId?: string | null;
  agentId?: string;
  agentName?: string;
  toolEvent?: Omit<LeadToolEvent, 'id' | 'timestamp'>;
  defaultSyncStatus?: LeadSyncStatus;
}

function generateReferenceCode(): string {
  const rand = Math.floor(10000 + Math.random() * 89999);
  return `SPP-LD-${rand}`;
}

export function upsertStoredLead(input: UpsertLeadInput): {
  lead: CustomerLead;
  created: boolean;
} {
  const leads = loadStoredLeads();
  const now = new Date().toISOString();

  const incomingPhone = cleanString(input.phoneNumber, 40);
  const incomingWhatsapp = cleanString(input.whatsappNumber, 40);
  const incomingPhoneKey = normalizePhoneKey(incomingPhone || incomingWhatsapp);

  let existingIdx = -1;
  if (input.id && isValidLeadId(input.id)) {
    existingIdx = leads.findIndex((l) => l.id === input.id);
  }
  if (existingIdx < 0 && input.sourceCallId) {
    existingIdx = leads.findIndex((l) => l.sourceCallId === input.sourceCallId);
  }
  if (existingIdx < 0 && incomingPhoneKey.length >= 7) {
    existingIdx = leads.findIndex(
      (l) =>
        normalizePhoneKey(l.phoneNumber) === incomingPhoneKey ||
        normalizePhoneKey(l.whatsappNumber) === incomingPhoneKey
    );
  }

  const existing = existingIdx >= 0 ? leads[existingIdx] : null;

  const customerName =
    cleanString(input.customerName, 120) || existing?.customerName || 'Unnamed Caller';
  const phoneNumber = incomingPhone || existing?.phoneNumber || '';
  const whatsappNumber = incomingWhatsapp || existing?.whatsappNumber || '';
  const location = cleanString(input.location, 120) || existing?.location || '';
  const preferredLanguage =
    cleanString(input.preferredLanguage, 40) || existing?.preferredLanguage || 'Tamil';
  const eventType = cleanString(input.eventType, 80) || existing?.eventType || '';
  const eventDate = cleanString(input.eventDate, 40) || existing?.eventDate || '';
  const requiredDeliveryDate =
    cleanString(input.requiredDeliveryDate, 40) || existing?.requiredDeliveryDate || '';
  const productInterest =
    cleanString(input.productInterest, 140) || existing?.productInterest || '';
  const productCode = cleanString(input.productCode, 60) || existing?.productCode || '';

  const parsedQty = parseOptionalInt(input.quantity, 1, 1000000);
  const quantity = parsedQty !== null ? parsedQty : (existing?.quantity ?? null);

  const budgetInr = cleanString(input.budgetInr, 80) || existing?.budgetInr || '';
  const printingRequirements =
    cleanLongText(input.printingRequirements, 500) || existing?.printingRequirements || '';

  const pipelineStage = normalizePipelineStage(
    input.pipelineStage,
    existing?.pipelineStage ?? 'New Lead'
  );
  const callOutcome =
    cleanString(input.callOutcome, 100) || existing?.callOutcome || 'Interested';

  const parsedBant = parseOptionalInt(input.bantScore, 0, 100);
  const bantScore = parsedBant !== null ? parsedBant : (existing?.bantScore ?? null);
  const priority = deriveLeadPriority(bantScore, pipelineStage);

  const callbackDateTime =
    cleanString(input.callbackDateTime, 80) || existing?.callbackDateTime || '';
  const nextAction = cleanString(input.nextAction, 240) || existing?.nextAction || '';

  const incomingSummary = cleanLongText(input.summary, 2000);
  let summary = existing?.summary ?? '';
  if (incomingSummary) {
    if (!summary || incomingSummary.length >= summary.length) {
      summary = incomingSummary;
    } else if (!summary.includes(incomingSummary)) {
      summary = `${summary}\n${incomingSummary}`.slice(0, 2000);
    }
  }

  const optedOut =
    typeof input.optedOut === 'boolean'
      ? input.optedOut
      : pipelineStage === 'Do Not Contact'
      ? true
      : (existing?.optedOut ?? false);

  const toolEvents: LeadToolEvent[] = existing ? [...existing.toolEvents] : [];
  if (input.toolEvent) {
    toolEvents.unshift({
      id: `evt_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      toolName: cleanString(input.toolEvent.toolName, 60),
      referenceId: cleanString(input.toolEvent.referenceId, 60),
      summary: cleanString(input.toolEvent.summary, 240),
      timestamp: now,
    });
    if (toolEvents.length > 25) {
      toolEvents.length = 25;
    }
  }

  const lead: CustomerLead = {
    id: existing?.id ?? `lead_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    referenceCode: existing?.referenceCode ?? generateReferenceCode(),
    customerName,
    phoneNumber,
    whatsappNumber,
    location,
    preferredLanguage,
    eventType,
    eventDate,
    requiredDeliveryDate,
    productInterest,
    productCode,
    quantity,
    budgetInr,
    printingRequirements,
    pipelineStage,
    callOutcome,
    bantScore,
    priority,
    callbackDateTime,
    nextAction,
    summary,
    optedOut,
    sourceChannel: existing?.sourceChannel ?? input.sourceChannel ?? 'manual',
    sourceCallId: input.sourceCallId ?? existing?.sourceCallId ?? null,
    agentId: input.agentId || existing?.agentId || 'agent-priya-spp',
    agentName: input.agentName || existing?.agentName || 'Priya',
    toolEvents,
    syncStatus: input.defaultSyncStatus ?? existing?.syncStatus ?? 'not_configured',
    lastSyncedAt: existing?.lastSyncedAt ?? null,
    lastSyncHttpStatus: existing?.lastSyncHttpStatus ?? null,
    lastSyncError: existing?.lastSyncError ?? null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  if (existingIdx >= 0) {
    leads[existingIdx] = lead;
  } else {
    leads.unshift(lead);
  }
  writeLeadsFile(leads);

  return { lead, created: existing === null };
}

export function patchStoredLead(
  id: string,
  updates: Partial<{
    customerName: unknown;
    phoneNumber: unknown;
    whatsappNumber: unknown;
    location: unknown;
    preferredLanguage: unknown;
    eventType: unknown;
    eventDate: unknown;
    requiredDeliveryDate: unknown;
    productInterest: unknown;
    productCode: unknown;
    quantity: unknown;
    budgetInr: unknown;
    printingRequirements: unknown;
    pipelineStage: unknown;
    callOutcome: unknown;
    bantScore: unknown;
    callbackDateTime: unknown;
    nextAction: unknown;
    summary: unknown;
    optedOut: unknown;
    syncStatus: LeadSyncStatus;
    lastSyncedAt: string | null;
    lastSyncHttpStatus: number | null;
    lastSyncError: string | null;
  }>
): CustomerLead | null {
  if (!isValidLeadId(id)) return null;
  const leads = loadStoredLeads();
  const idx = leads.findIndex((l) => l.id === id);
  if (idx < 0) return null;

  const current = leads[idx];
  const nextStage =
    updates.pipelineStage !== undefined
      ? normalizePipelineStage(updates.pipelineStage, current.pipelineStage)
      : current.pipelineStage;

  const nextBant =
    updates.bantScore !== undefined
      ? parseOptionalInt(updates.bantScore, 0, 100)
      : current.bantScore;

  const nextQty =
    updates.quantity !== undefined
      ? parseOptionalInt(updates.quantity, 1, 1000000)
      : current.quantity;

  const updated: CustomerLead = {
    ...current,
    customerName:
      updates.customerName !== undefined
        ? cleanString(updates.customerName, 120) || current.customerName
        : current.customerName,
    phoneNumber:
      updates.phoneNumber !== undefined
        ? cleanString(updates.phoneNumber, 40)
        : current.phoneNumber,
    whatsappNumber:
      updates.whatsappNumber !== undefined
        ? cleanString(updates.whatsappNumber, 40)
        : current.whatsappNumber,
    location:
      updates.location !== undefined ? cleanString(updates.location, 120) : current.location,
    preferredLanguage:
      updates.preferredLanguage !== undefined
        ? cleanString(updates.preferredLanguage, 40) || 'Tamil'
        : current.preferredLanguage,
    eventType:
      updates.eventType !== undefined ? cleanString(updates.eventType, 80) : current.eventType,
    eventDate:
      updates.eventDate !== undefined ? cleanString(updates.eventDate, 40) : current.eventDate,
    requiredDeliveryDate:
      updates.requiredDeliveryDate !== undefined
        ? cleanString(updates.requiredDeliveryDate, 40)
        : current.requiredDeliveryDate,
    productInterest:
      updates.productInterest !== undefined
        ? cleanString(updates.productInterest, 140)
        : current.productInterest,
    productCode:
      updates.productCode !== undefined
        ? cleanString(updates.productCode, 60)
        : current.productCode,
    quantity: nextQty,
    budgetInr:
      updates.budgetInr !== undefined ? cleanString(updates.budgetInr, 80) : current.budgetInr,
    printingRequirements:
      updates.printingRequirements !== undefined
        ? cleanLongText(updates.printingRequirements, 500)
        : current.printingRequirements,
    pipelineStage: nextStage,
    callOutcome:
      updates.callOutcome !== undefined
        ? cleanString(updates.callOutcome, 100)
        : current.callOutcome,
    bantScore: nextBant,
    priority: deriveLeadPriority(nextBant, nextStage),
    callbackDateTime:
      updates.callbackDateTime !== undefined
        ? cleanString(updates.callbackDateTime, 80)
        : current.callbackDateTime,
    nextAction:
      updates.nextAction !== undefined
        ? cleanString(updates.nextAction, 240)
        : current.nextAction,
    summary:
      updates.summary !== undefined ? cleanLongText(updates.summary, 2000) : current.summary,
    optedOut:
      typeof updates.optedOut === 'boolean'
        ? updates.optedOut
        : nextStage === 'Do Not Contact'
        ? true
        : current.optedOut,
    syncStatus: updates.syncStatus ?? current.syncStatus,
    lastSyncedAt:
      updates.lastSyncedAt !== undefined ? updates.lastSyncedAt : current.lastSyncedAt,
    lastSyncHttpStatus:
      updates.lastSyncHttpStatus !== undefined
        ? updates.lastSyncHttpStatus
        : current.lastSyncHttpStatus,
    lastSyncError:
      updates.lastSyncError !== undefined ? updates.lastSyncError : current.lastSyncError,
    updatedAt: new Date().toISOString(),
  };

  leads[idx] = updated;
  writeLeadsFile(leads);
  return updated;
}

export function deleteStoredLead(id: string): boolean {
  if (!isValidLeadId(id)) return false;
  const leads = loadStoredLeads();
  const next = leads.filter((l) => l.id !== id);
  if (next.length === leads.length) return false;
  writeLeadsFile(next);
  return true;
}

/**
 * Escapes CSV fields per RFC-4180 and neutralizes spreadsheet formula injection
 * (leading =, +, -, @, tab, CR) so exported files are safe in Excel & Google Sheets.
 */
function csvCell(value: unknown): string {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function exportLeadsToCsv(leads: CustomerLead[]): string {
  const headers = [
    'Reference Code',
    'Customer Name',
    'Phone Number',
    'WhatsApp Number',
    'Location',
    'Preferred Language',
    'Event Type',
    'Event Date',
    'Required Delivery Date',
    'Product Interest',
    'Product Code',
    'Quantity',
    'Budget (INR)',
    'Printing Requirements',
    'Pipeline Stage',
    'Priority',
    'BANT Score',
    'Call Outcome',
    'Callback Date/Time',
    'Next Action',
    'Opted Out',
    'Source Channel',
    'Agent',
    'Call ID',
    'Sync Status',
    'Summary',
    'Created At',
    'Updated At',
  ];

  const rows = leads.map((l) =>
    [
      l.referenceCode,
      l.customerName,
      l.phoneNumber,
      l.whatsappNumber,
      l.location,
      l.preferredLanguage,
      l.eventType,
      l.eventDate,
      l.requiredDeliveryDate,
      l.productInterest,
      l.productCode,
      l.quantity ?? '',
      l.budgetInr,
      l.printingRequirements,
      l.pipelineStage,
      l.priority,
      l.bantScore ?? '',
      l.callOutcome,
      l.callbackDateTime,
      l.nextAction,
      l.optedOut ? 'Yes' : 'No',
      l.sourceChannel,
      l.agentName,
      l.sourceCallId ?? '',
      l.syncStatus,
      l.summary,
      l.createdAt,
      l.updatedAt,
    ]
      .map(csvCell)
      .join(',')
  );

  return `\uFEFF${[headers.map(csvCell).join(','), ...rows].join('\r\n')}`;
}
