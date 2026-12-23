import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  AgentAutomationWorkflow,
  AutomationDataSourceType,
  AutomationNode,
  AutomationNodeType,
  AutomationRunLog,
  AutomationSourceConfig,
  AutomationTriggerType,
  DatabaseEngineType,
} from '../src/types/agent';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const WORKFLOWS_FILE = path.join(DATA_DIR, 'automations.json');
const RUNS_FILE = path.join(DATA_DIR, 'automation-runs.json');
const MAX_WORKFLOWS_PER_AGENT = 30;
const MAX_RUN_LOGS = 300;

const ALLOWED_SOURCES = new Set<AutomationDataSourceType>([
  'google_sheets',
  'zoho_crm',
  'database',
  'meta_lead_form',
  'google_lead_form',
]);

const ALLOWED_DB_ENGINES = new Set<DatabaseEngineType>(['mysql', 'mssql', 'sqlite']);

const ALLOWED_TRIGGERS = new Set<AutomationTriggerType>([
  'sheet_pending_rows',
  'zoho_crm_records',
  'database_rows',
  'meta_lead_form',
  'google_lead_form',
  'lead_captured',
  'call_completed',
  'manual_batch',
]);

const ALLOWED_NODE_TYPES = new Set<AutomationNodeType>([
  'sheets_read',
  'zoho_read',
  'zoho_upsert',
  'db_read',
  'db_insert',
  'db_update',
  'meta_leads_read',
  'google_leads_read',
  'condition',
  'telecmi_call',
  'save_lead',
  'sheets_append',
  'sheets_update',
  'delay',
  'http_webhook',
]);

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function isValidAgentId(agentId: string): boolean {
  return /^[a-zA-Z0-9_-]{2,80}$/.test(agentId);
}

export function isValidWorkflowId(workflowId: string): boolean {
  return /^wf_[a-zA-Z0-9_-]{4,64}$/.test(workflowId);
}

function cleanStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string' && typeof val !== 'number') return '';
  return String(val).trim().slice(0, maxLen);
}

function sanitizeConfig(raw: unknown): Record<string, string | number | boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, string | number | boolean> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 30) break;
    const key = cleanStr(k, 60);
    if (!key) continue;
    if (typeof v === 'boolean') {
      result[key] = v;
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      result[key] = v;
    } else if (typeof v === 'string') {
      result[key] = v.slice(0, 1000);
    }
    count += 1;
  }
  return result;
}

function sanitizeSourceConfig(raw: unknown): AutomationSourceConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: AutomationSourceConfig = {};
  if (typeof obj.zohoModule === 'string') {
    const clean = obj.zohoModule.trim().replace(/[^A-Za-z0-9_]/g, '').slice(0, 48);
    if (clean) out.zohoModule = clean;
  }
  if (ALLOWED_DB_ENGINES.has(obj.dbEngine as DatabaseEngineType)) {
    out.dbEngine = obj.dbEngine as DatabaseEngineType;
  }
  if (typeof obj.dbTable === 'string') {
    const clean = obj.dbTable.trim().replace(/[^A-Za-z0-9_]/g, '').slice(0, 64);
    if (clean) out.dbTable = clean;
  }
  if (typeof obj.dbPrimaryKey === 'string') {
    const clean = obj.dbPrimaryKey.trim().replace(/[^A-Za-z0-9_]/g, '').slice(0, 64);
    if (clean) out.dbPrimaryKey = clean;
  }
  if (typeof obj.metaFormId === 'string') {
    const clean = obj.metaFormId.trim().replace(/[^0-9A-Za-z_-]/g, '').slice(0, 64);
    if (clean) out.metaFormId = clean;
  }
  if (typeof obj.metaPageName === 'string') {
    const clean = cleanStr(obj.metaPageName, 100);
    if (clean) out.metaPageName = clean;
  }
  if (typeof obj.googleFormId === 'string') {
    const clean = obj.googleFormId.trim().replace(/[^0-9A-Za-z_-]/g, '').slice(0, 64);
    if (clean) out.googleFormId = clean;
  }
  if (typeof obj.googleCampaignName === 'string') {
    const clean = cleanStr(obj.googleCampaignName, 100);
    if (clean) out.googleCampaignName = clean;
  }
  return out;
}

function sanitizeNodes(raw: unknown): AutomationNode[] {
  if (!Array.isArray(raw)) return [];
  const nodes: AutomationNode[] = [];
  for (const item of raw.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<AutomationNode>;
    if (!ALLOWED_NODE_TYPES.has(candidate.type as AutomationNodeType)) continue;
    nodes.push({
      id:
        typeof candidate.id === 'string' && /^[a-zA-Z0-9_-]{3,60}$/.test(candidate.id)
          ? candidate.id
          : `node_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      type: candidate.type as AutomationNodeType,
      title: cleanStr(candidate.title, 80) || candidate.type!,
      enabled: candidate.enabled !== false,
      config: sanitizeConfig(candidate.config),
    });
  }
  return nodes;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  ensureDataDir();
  const tmpFile = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpFile, filePath);
}

function loadAllWorkflows(): AgentAutomationWorkflow[] {
  try {
    ensureDataDir();
    if (!fs.existsSync(WORKFLOWS_FILE)) return [];
    const raw = fs.readFileSync(WORKFLOWS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AgentAutomationWorkflow[]) : [];
  } catch (err) {
    console.error('Failed to read automations file:', err);
    return [];
  }
}

function loadAllRuns(): AutomationRunLog[] {
  try {
    ensureDataDir();
    if (!fs.existsSync(RUNS_FILE)) return [];
    const raw = fs.readFileSync(RUNS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AutomationRunLog[]) : [];
  } catch (err) {
    console.error('Failed to read automation runs file:', err);
    return [];
  }
}

function createPriyaStarterWorkflows(): AgentAutomationWorkflow[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'wf_priya_sheet_outbound',
      agentId: 'agent-priya-spp',
      name: 'Google Sheet Enquiries → Outbound AI Call',
      description:
        'Reads pending enquiry rows from your connected Google Sheet, skips opted-out rows, places an outbound TeleCMI call as Priya, and marks the row as Dialed.',
      enabled: false,
      spreadsheetId: '',
      spreadsheetTitle: '',
      sheetName: '',
      triggerType: 'sheet_pending_rows',
      triggerConfig: {
        statusColumn: 'Call Status',
        pendingValue: 'Pending',
        maxRowsPerRun: 5,
      },
      nodes: [
        {
          id: 'node_read_pending',
          type: 'sheets_read',
          title: 'Read Pending Sheet Rows',
          enabled: true,
          config: {
            filterColumn: 'Call Status',
            filterValue: 'Pending',
            includeEmptyFilter: true,
            limit: 5,
          },
        },
        {
          id: 'node_check_phone',
          type: 'condition',
          title: 'IF Phone Present & Not Opted Out',
          enabled: true,
          config: {
            field: 'Phone',
            operator: 'is_not_empty',
            value: '',
            secondaryField: 'Opted Out',
            secondaryOperator: 'not_equals',
            secondaryValue: 'Yes',
          },
        },
        {
          id: 'node_dial_telecmi',
          type: 'telecmi_call',
          title: 'Dial Customer via TeleCMI (Priya)',
          enabled: true,
          config: {
            phoneTemplate: '{{Phone}}',
            region: 'ind',
            voiceQuality: '16000',
          },
        },
        {
          id: 'node_mark_called',
          type: 'sheets_update',
          title: 'Update Sheet Row Status',
          enabled: true,
          config: {
            updatesJson: JSON.stringify({
              'Call Status': 'Dialed by Priya',
              'Last Updated': '{{now}}',
            }),
          },
        },
        {
          id: 'node_pacing_delay',
          type: 'delay',
          title: 'Wait 3s Between Calls',
          enabled: true,
          config: {
            seconds: 3,
          },
        },
      ],
      lastRunAt: null,
      lastRunStatus: null,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'wf_priya_lead_to_sheet',
      agentId: 'agent-priya-spp',
      name: 'Live Captured Lead → Log to Google Sheet',
      description:
        'When Priya captures a customer lead during a voice call, verifies a phone number is present and appends a structured enquiry row into your Google Sheet.',
      enabled: false,
      spreadsheetId: '',
      spreadsheetTitle: '',
      sheetName: '',
      triggerType: 'lead_captured',
      triggerConfig: {},
      nodes: [
        {
          id: 'node_filter_valid',
          type: 'condition',
          title: 'IF Customer Name or Phone Captured',
          enabled: true,
          config: {
            field: 'customerName',
            operator: 'is_not_empty',
            value: '',
          },
        },
        {
          id: 'node_append_lead',
          type: 'sheets_append',
          title: 'Append Lead Row to Google Sheet',
          enabled: true,
          config: {
            columnsTemplate:
              '{{now}}, {{referenceCode}}, {{customerName}}, {{phoneNumber}}, {{location}}, {{eventType}}, {{productCode}}, {{quantity}}, {{budgetInr}}, {{pipelineStage}}, {{priority}}, {{callbackDateTime}}, {{summary}}',
          },
        },
      ],
      lastRunAt: null,
      lastRunStatus: null,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export function getAgentWorkflows(agentId: string): AgentAutomationWorkflow[] {
  if (!isValidAgentId(agentId)) return [];
  const all = loadAllWorkflows();
  const mine = all.filter((w) => w.agentId === agentId);

  // Seed clean draft starter templates once for Priya when no automations file exists yet
  if (mine.length === 0 && agentId === 'agent-priya-spp' && !fs.existsSync(WORKFLOWS_FILE)) {
    const starters = createPriyaStarterWorkflows();
    writeJsonAtomic(WORKFLOWS_FILE, starters);
    return starters;
  }

  return mine.sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

export function upsertAgentWorkflow(
  agentId: string,
  payload: Partial<AgentAutomationWorkflow>
): AgentAutomationWorkflow {
  const all = loadAllWorkflows();
  const now = new Date().toISOString();

  const incomingId =
    typeof payload.id === 'string' && isValidWorkflowId(payload.id)
      ? payload.id
      : `wf_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

  const existingIdx = all.findIndex(
    (w) => w.id === incomingId && w.agentId === agentId
  );
  const existing = existingIdx >= 0 ? all[existingIdx] : null;

  const triggerType: AutomationTriggerType = ALLOWED_TRIGGERS.has(
    payload.triggerType as AutomationTriggerType
  )
    ? (payload.triggerType as AutomationTriggerType)
    : existing?.triggerType ?? 'sheet_pending_rows';

  const sourceType: AutomationDataSourceType = ALLOWED_SOURCES.has(
    payload.sourceType as AutomationDataSourceType
  )
    ? (payload.sourceType as AutomationDataSourceType)
    : existing?.sourceType ?? 'google_sheets';

  const workflow: AgentAutomationWorkflow = {
    id: incomingId,
    agentId,
    name: cleanStr(payload.name, 100) || existing?.name || 'Untitled Workflow',
    description:
      payload.description !== undefined
        ? cleanStr(payload.description, 400)
        : existing?.description ?? '',
    enabled:
      typeof payload.enabled === 'boolean'
        ? payload.enabled
        : existing?.enabled ?? false,
    sourceType,
    sourceConfig:
      payload.sourceConfig !== undefined
        ? sanitizeSourceConfig(payload.sourceConfig)
        : existing?.sourceConfig ?? {},
    spreadsheetId:
      payload.spreadsheetId !== undefined
        ? cleanStr(payload.spreadsheetId, 120)
        : existing?.spreadsheetId ?? '',
    spreadsheetTitle:
      payload.spreadsheetTitle !== undefined
        ? cleanStr(payload.spreadsheetTitle, 160)
        : existing?.spreadsheetTitle ?? '',
    sheetName:
      payload.sheetName !== undefined
        ? cleanStr(payload.sheetName, 120)
        : existing?.sheetName ?? '',
    triggerType,
    triggerConfig:
      payload.triggerConfig !== undefined
        ? sanitizeConfig(payload.triggerConfig)
        : existing?.triggerConfig ?? {},
    nodes:
      payload.nodes !== undefined
        ? sanitizeNodes(payload.nodes)
        : existing?.nodes ?? [],
    lastRunAt: existing?.lastRunAt ?? null,
    lastRunStatus: existing?.lastRunStatus ?? null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  if (existingIdx >= 0) {
    all[existingIdx] = workflow;
  } else {
    const agentCount = all.filter((w) => w.agentId === agentId).length;
    if (agentCount >= MAX_WORKFLOWS_PER_AGENT) {
      throw new Error(`Maximum ${MAX_WORKFLOWS_PER_AGENT} workflows per agent reached.`);
    }
    all.unshift(workflow);
  }

  writeJsonAtomic(WORKFLOWS_FILE, all);
  return workflow;
}

export function deleteAgentWorkflow(agentId: string, workflowId: string): boolean {
  if (!isValidAgentId(agentId) || !isValidWorkflowId(workflowId)) return false;
  const all = loadAllWorkflows();
  const next = all.filter((w) => !(w.agentId === agentId && w.id === workflowId));
  if (next.length === all.length) return false;
  writeJsonAtomic(WORKFLOWS_FILE, next);
  return true;
}

export function getAgentRunLogs(agentId: string): AutomationRunLog[] {
  if (!isValidAgentId(agentId)) return [];
  return loadAllRuns()
    .filter((r) => r.agentId === agentId)
    .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
    .slice(0, 50);
}

export function recordAgentRunLog(
  agentId: string,
  workflowId: string,
  rawLog: Partial<AutomationRunLog>
): AutomationRunLog {
  const runs = loadAllRuns();
  const now = new Date().toISOString();
  const status: AutomationRunLog['status'] =
    rawLog.status === 'success' ||
    rawLog.status === 'partial' ||
    rawLog.status === 'failed' ||
    rawLog.status === 'skipped'
      ? rawLog.status
      : 'success';

  const log: AutomationRunLog = {
    id: `run_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    workflowId,
    workflowName: cleanStr(rawLog.workflowName, 100) || 'Workflow',
    agentId,
    triggeredBy:
      rawLog.triggeredBy === 'lead_captured' || rawLog.triggeredBy === 'call_completed'
        ? rawLog.triggeredBy
        : 'manual',
    status,
    startedAt: typeof rawLog.startedAt === 'string' ? rawLog.startedAt : now,
    finishedAt: typeof rawLog.finishedAt === 'string' ? rawLog.finishedAt : now,
    durationMs:
      typeof rawLog.durationMs === 'number' && Number.isFinite(rawLog.durationMs)
        ? Math.max(0, Math.round(rawLog.durationMs))
        : 0,
    itemsProcessed:
      typeof rawLog.itemsProcessed === 'number' && Number.isFinite(rawLog.itemsProcessed)
        ? Math.max(0, Math.round(rawLog.itemsProcessed))
        : 0,
    stepLogs: Array.isArray(rawLog.stepLogs)
      ? rawLog.stepLogs.slice(0, 50).map((s) => ({
          nodeId: cleanStr(s.nodeId, 60),
          nodeTitle: cleanStr(s.nodeTitle, 100),
          nodeType: s.nodeType,
          status:
            s.status === 'failed' || s.status === 'skipped' ? s.status : 'success',
          detail: cleanStr(s.detail, 300),
          durationMs:
            typeof s.durationMs === 'number' && Number.isFinite(s.durationMs)
              ? Math.max(0, Math.round(s.durationMs))
              : 0,
        }))
      : [],
  };

  runs.unshift(log);
  if (runs.length > MAX_RUN_LOGS) {
    runs.length = MAX_RUN_LOGS;
  }
  writeJsonAtomic(RUNS_FILE, runs);

  // Also update workflow lastRun metadata
  const allWorkflows = loadAllWorkflows();
  const wfIdx = allWorkflows.findIndex(
    (w) => w.id === workflowId && w.agentId === agentId
  );
  if (wfIdx >= 0) {
    allWorkflows[wfIdx] = {
      ...allWorkflows[wfIdx],
      lastRunAt: log.finishedAt,
      lastRunStatus: log.status,
      updatedAt: now,
    };
    writeJsonAtomic(WORKFLOWS_FILE, allWorkflows);
  }

  return log;
}
