import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Briefcase,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Database,
  FileSpreadsheet,
  Filter,
  FormInput,
  GitBranch,
  Globe,
  History,
  Loader2,
  LogOut,
  Megaphone,
  PhoneCall,
  Play,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  Sparkles,
  Table2,
  Trash2,
  UserPlus,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  AgentAutomationWorkflow,
  AgentSourcesStatus,
  AutomationNode,
  AutomationNodeType,
  AutomationRunLog,
  AutomationTriggerType,
  CallSessionRecord,
  ConditionOperator,
  CustomerLead,
  VoiceAgent,
} from '../types/agent';
import {
  getGoogleSheetsAccessToken,
  getGoogleSheetsUser,
  initGoogleSheetsAuth,
  signInWithGoogleSheets,
  signOutGoogleSheets,
} from '../lib/googleSheetsAuth';
import {
  createAgentSpreadsheet,
  fetchSpreadsheetMetadata,
  GoogleSpreadsheetMetadata,
  parseSpreadsheetId,
  readSheetRows,
  SheetReadResult,
} from '../lib/googleSheetsApi';
import {
  analyzeWorkflowMutations,
  executeAgentWorkflow,
} from '../lib/automationRunner';
import { AutomationSourceConnectorCard } from './AutomationSourceConnectorCard';

interface AgentAutomationsTabProps {
  agent: VoiceAgent;
  isCallActive: boolean;
  latestCapturedLead?: CustomerLead | null;
  latestCompletedCall?: CallSessionRecord | null;
  onDismissLeadEvent?: () => void;
  onDismissCallEvent?: () => void;
  onLeadsMutated?: () => void;
}

type NodeRunState = 'idle' | 'running' | 'success' | 'skipped' | 'failed';

interface NodeMeta {
  type: AutomationNodeType;
  label: string;
  shortDesc: string;
  category: 'Sources' | 'Logic' | 'Voice & CRM' | 'External';
  accentClass: string;
}

const NODE_CATALOG: NodeMeta[] = [
  {
    type: 'sheets_read',
    label: 'Read Google Sheet',
    shortDesc: 'Fetch matching rows from your connected Google Sheet tab',
    category: 'Sources',
    accentClass: 'border-emerald-200 bg-emerald-50/60 text-emerald-700',
  },
  {
    type: 'zoho_read',
    label: 'Read Zoho CRM',
    shortDesc: 'Fetch Leads, Contacts, or Deals from Zoho CRM',
    category: 'Sources',
    accentClass: 'border-blue-200 bg-blue-50/60 text-blue-700',
  },
  {
    type: 'zoho_upsert',
    label: 'Create / Update Zoho CRM',
    shortDesc: 'Write call status or new leads back into Zoho CRM',
    category: 'Sources',
    accentClass: 'border-blue-200 bg-blue-50/60 text-blue-700',
  },
  {
    type: 'db_read',
    label: 'Read SQL Database',
    shortDesc: 'Query rows from MySQL, MSSQL, or SQLite table',
    category: 'Sources',
    accentClass: 'border-indigo-200 bg-indigo-50/60 text-indigo-700',
  },
  {
    type: 'db_insert',
    label: 'Insert SQL Row',
    shortDesc: 'Insert a parameterized row into MySQL, MSSQL, or SQLite',
    category: 'Sources',
    accentClass: 'border-indigo-200 bg-indigo-50/60 text-indigo-700',
  },
  {
    type: 'db_update',
    label: 'Update SQL Row',
    shortDesc: 'Update matched row status in MySQL, MSSQL, or SQLite',
    category: 'Sources',
    accentClass: 'border-indigo-200 bg-indigo-50/60 text-indigo-700',
  },
  {
    type: 'meta_leads_read',
    label: 'Read Meta Lead Form',
    shortDesc: 'Pull pending Facebook & Instagram Lead Ads submissions',
    category: 'Sources',
    accentClass: 'border-sky-200 bg-sky-50/60 text-sky-700',
  },
  {
    type: 'google_leads_read',
    label: 'Read Google Lead Form',
    shortDesc: 'Pull pending Google Ads Lead Form webhook submissions',
    category: 'Sources',
    accentClass: 'border-emerald-200 bg-emerald-50/60 text-emerald-700',
  },
  {
    type: 'condition',
    label: 'IF Condition',
    shortDesc: 'Filter rows or leads before continuing down the workflow',
    category: 'Logic',
    accentClass: 'border-amber-200 bg-amber-50/60 text-amber-700',
  },
  {
    type: 'telecmi_call',
    label: 'Outbound AI Call',
    shortDesc: 'Dial the row phone number via TeleCMI using this agent',
    category: 'Voice & CRM',
    accentClass: 'border-blue-200 bg-blue-50/60 text-blue-700',
  },
  {
    type: 'save_lead',
    label: 'Save to Leads CRM',
    shortDesc: 'Create or update a record in Leads & Enquiries',
    category: 'Voice & CRM',
    accentClass: 'border-indigo-200 bg-indigo-50/60 text-indigo-700',
  },
  {
    type: 'sheets_append',
    label: 'Append Sheet Row',
    shortDesc: 'Add a new row to the bottom of the selected Sheet tab',
    category: 'Sources',
    accentClass: 'border-emerald-200 bg-emerald-50/60 text-emerald-700',
  },
  {
    type: 'sheets_update',
    label: 'Update Sheet Row',
    shortDesc: 'Write status/timestamps back into the matched Sheet row',
    category: 'Sources',
    accentClass: 'border-teal-200 bg-teal-50/60 text-teal-700',
  },
  {
    type: 'delay',
    label: 'Wait / Pace Delay',
    shortDesc: 'Pause between rows to space out calls or API writes',
    category: 'Logic',
    accentClass: 'border-slate-200 bg-slate-100 text-slate-700',
  },
  {
    type: 'http_webhook',
    label: 'HTTPS Webhook POST',
    shortDesc: 'Forward step data to an external HTTPS CRM/ERP endpoint',
    category: 'External',
    accentClass: 'border-purple-200 bg-purple-50/60 text-purple-700',
  },
];

const TRIGGER_META: Record<
  AutomationTriggerType,
  { label: string; description: string }
> = {
  sheet_pending_rows: {
    label: 'Google Sheet Pending Rows',
    description: 'Pulls matching rows from this agent’s Google Sheet and runs each row through the flow.',
  },
  zoho_crm_records: {
    label: 'Zoho CRM Records',
    description: 'Pulls matching Leads, Contacts, or Deals from this agent’s Zoho CRM connection.',
  },
  database_rows: {
    label: 'SQL Database Rows (MySQL / MSSQL / SQLite)',
    description: 'Reads pending rows from your connected MySQL, SQL Server, or SQLite table.',
  },
  meta_lead_form: {
    label: 'Meta Lead Ads Form Submission',
    description: 'Processes pending Facebook & Instagram Lead Ads captured for this agent.',
  },
  google_lead_form: {
    label: 'Google Ads Lead Form Submission',
    description: 'Processes pending Google Ads Lead Form webhook submissions for this agent.',
  },
  lead_captured: {
    label: 'When This Agent Captures a Lead',
    description: 'Prepares a one-click confirmed run whenever this agent saves a customer lead on a call.',
  },
  call_completed: {
    label: 'When This Agent Finishes a Call',
    description: 'Prepares a one-click confirmed run with transcript summary, duration, and caller details.',
  },
  manual_batch: {
    label: 'Manual On-Demand Run',
    description: 'Run this workflow whenever you choose directly from this tab.',
  },
};

const CONDITION_OPERATORS: { value: ConditionOperator; label: string }[] = [
  { value: 'is_not_empty', label: 'is not empty' },
  { value: 'is_empty', label: 'is empty' },
  { value: 'equals', label: 'equals' },
  { value: 'not_equals', label: 'does not equal' },
  { value: 'contains', label: 'contains' },
  { value: 'gte', label: 'greater or equal (>=)' },
  { value: 'lte', label: 'less or equal (<=)' },
];

const DEFAULT_SHEET_HEADERS = [
  'Timestamp',
  'Reference',
  'Customer Name',
  'Phone',
  'Location',
  'Event Type',
  'Product Code',
  'Quantity',
  'Budget INR',
  'Pipeline Stage',
  'Call Status',
  'Opted Out',
  'Callback Time',
  'Summary',
  'Last Updated',
];

function createDefaultNode(type: AutomationNodeType): AutomationNode {
  const id = `node_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  switch (type) {
    case 'sheets_read':
      return {
        id,
        type,
        title: 'Read Pending Sheet Rows',
        enabled: true,
        config: {
          filterColumn: 'Call Status',
          filterValue: 'Pending',
          includeEmptyFilter: true,
          limit: 5,
        },
      };
    case 'zoho_read':
      return {
        id,
        type,
        title: 'Read Zoho CRM Leads',
        enabled: true,
        config: {
          moduleName: 'Leads',
          filterField: 'Lead_Status',
          filterValue: 'Not Contacted',
          limit: 10,
        },
      };
    case 'zoho_upsert':
      return {
        id,
        type,
        title: 'Update Zoho CRM Record',
        enabled: true,
        config: {
          moduleName: 'Leads',
          updateMatchedRecord: true,
          fieldsJson: JSON.stringify({
            Lead_Status: 'Contacted',
            Description: 'Dialed by {{agentName}} at {{now}}',
          }),
        },
      };
    case 'db_read':
      return {
        id,
        type,
        title: 'Read Pending Database Rows',
        enabled: true,
        config: {
          engine: 'sqlite',
          table: 'agent_enquiries',
          filterColumn: 'call_status',
          filterValue: 'Pending',
          limit: 10,
        },
      };
    case 'db_insert':
      return {
        id,
        type,
        title: 'Insert Row into SQL Database',
        enabled: true,
        config: {
          engine: 'sqlite',
          table: 'agent_enquiries',
          valuesJson: JSON.stringify({
            agent_id: '{{agentId}}',
            customer_name: '{{Customer Name}}',
            phone: '{{Phone}}',
            email: '{{Email}}',
            location: '{{City}}',
            call_status: 'Pending',
            created_at: '{{isoNow}}',
            updated_at: '{{isoNow}}',
          }),
        },
      };
    case 'db_update':
      return {
        id,
        type,
        title: 'Update SQL Database Row',
        enabled: true,
        config: {
          engine: 'sqlite',
          table: 'agent_enquiries',
          updatesJson: JSON.stringify({
            call_status: 'Dialed',
            updated_at: '{{isoNow}}',
          }),
        },
      };
    case 'meta_leads_read':
      return {
        id,
        type,
        title: 'Read Pending Meta Lead Ads',
        enabled: true,
        config: {
          formId: '',
          onlyPending: true,
          limit: 10,
        },
      };
    case 'google_leads_read':
      return {
        id,
        type,
        title: 'Read Pending Google Ads Leads',
        enabled: true,
        config: {
          formId: '',
          onlyPending: true,
          limit: 10,
        },
      };
    case 'condition':
      return {
        id,
        type,
        title: 'IF Phone Present',
        enabled: true,
        config: {
          field: 'Phone',
          operator: 'is_not_empty',
          value: '',
          secondaryField: '',
          secondaryOperator: 'not_equals',
          secondaryValue: '',
        },
      };
    case 'telecmi_call':
      return {
        id,
        type,
        title: 'Dial Customer via TeleCMI',
        enabled: true,
        config: {
          phoneTemplate: '{{Phone}}',
          region: 'ind',
          voiceQuality: '16000',
        },
      };
    case 'save_lead':
      return {
        id,
        type,
        title: 'Save to Leads & Enquiries',
        enabled: true,
        config: {
          customerName: '{{Customer Name}}',
          phoneNumber: '{{Phone}}',
          eventType: '{{Event Type}}',
          pipelineStage: 'Contacted',
          summary: '{{Summary}}',
        },
      };
    case 'sheets_append':
      return {
        id,
        type,
        title: 'Append Row to Google Sheet',
        enabled: true,
        config: {
          columnsTemplate:
            '{{now}}, {{referenceCode}}, {{customerName}}, {{phoneNumber}}, {{location}}, {{eventType}}, {{productCode}}, {{quantity}}, {{budgetInr}}, {{pipelineStage}}, Captured, No, {{callbackDateTime}}, {{summary}}, {{now}}',
        },
      };
    case 'sheets_update':
      return {
        id,
        type,
        title: 'Update Sheet Row Status',
        enabled: true,
        config: {
          updatesJson: JSON.stringify({
            'Call Status': 'Dialed',
            'Last Updated': '{{now}}',
          }),
        },
      };
    case 'delay':
      return {
        id,
        type,
        title: 'Wait 3s Between Rows',
        enabled: true,
        config: {
          seconds: 3,
        },
      };
    case 'http_webhook':
      return {
        id,
        type,
        title: 'Send HTTPS Webhook',
        enabled: true,
        config: {
          url: '',
        },
      };
  }
}

type StarterBlueprintKey =
  | 'sheet_outbound'
  | 'zoho_outbound'
  | 'db_outbound'
  | 'meta_lead_dial'
  | 'google_lead_dial'
  | 'lead_to_sheet'
  | 'call_log';

function buildStarterTemplate(
  agent: VoiceAgent,
  template: StarterBlueprintKey
): Partial<AgentAutomationWorkflow> {
  if (template === 'zoho_outbound') {
    return {
      name: `${agent.name}: Zoho CRM → Outbound Call`,
      description: `Pulls pending Zoho CRM leads, dials them as ${agent.name} via TeleCMI, and updates their Zoho Lead Status.`,
      enabled: false,
      sourceType: 'zoho_crm',
      sourceConfig: { zohoModule: 'Leads' },
      triggerType: 'zoho_crm_records',
      nodes: [
        createDefaultNode('zoho_read'),
        createDefaultNode('condition'),
        createDefaultNode('telecmi_call'),
        createDefaultNode('zoho_upsert'),
        createDefaultNode('delay'),
      ],
    };
  }
  if (template === 'db_outbound') {
    return {
      name: `${agent.name}: SQL Database → Outbound Call`,
      description: `Reads pending contacts from SQLite, MySQL, or MSSQL, dials them as ${agent.name}, and updates the row status.`,
      enabled: false,
      sourceType: 'database',
      sourceConfig: {
        dbEngine: 'sqlite',
        dbTable: 'agent_enquiries',
        dbPrimaryKey: 'id',
      },
      triggerType: 'database_rows',
      nodes: [
        createDefaultNode('db_read'),
        createDefaultNode('condition'),
        createDefaultNode('save_lead'),
        createDefaultNode('telecmi_call'),
        createDefaultNode('db_update'),
      ],
    };
  }
  if (template === 'meta_lead_dial') {
    return {
      name: `${agent.name}: Meta Lead Ads → CRM & Dial`,
      description: `Reads pending Facebook & Instagram Lead Form submissions for ${agent.name}, saves them to Leads CRM, and dials via TeleCMI.`,
      enabled: false,
      sourceType: 'meta_lead_form',
      sourceConfig: {},
      triggerType: 'meta_lead_form',
      nodes: [
        createDefaultNode('meta_leads_read'),
        createDefaultNode('condition'),
        createDefaultNode('save_lead'),
        createDefaultNode('telecmi_call'),
      ],
    };
  }
  if (template === 'google_lead_dial') {
    return {
      name: `${agent.name}: Google Ads Lead Form → CRM & Dial`,
      description: `Reads pending Google Ads Lead Form webhook submissions for ${agent.name}, saves them to CRM, and places an outbound call.`,
      enabled: false,
      sourceType: 'google_lead_form',
      sourceConfig: {},
      triggerType: 'google_lead_form',
      nodes: [
        createDefaultNode('google_leads_read'),
        createDefaultNode('condition'),
        createDefaultNode('save_lead'),
        createDefaultNode('telecmi_call'),
      ],
    };
  }
  if (template === 'sheet_outbound') {
    return {
      name: `${agent.name}: Sheet → Outbound Call`,
      description: `Reads pending contacts from a Google Sheet, dials them as ${agent.name} via TeleCMI, and marks each row as Dialed.`,
      enabled: false,
      sourceType: 'google_sheets',
      triggerType: 'sheet_pending_rows',
      nodes: [
        createDefaultNode('sheets_read'),
        {
          ...createDefaultNode('condition'),
          title: 'IF Phone Present & Not Opted Out',
          config: {
            field: 'Phone',
            operator: 'is_not_empty',
            value: '',
            secondaryField: 'Opted Out',
            secondaryOperator: 'not_equals',
            secondaryValue: 'Yes',
          },
        },
        createDefaultNode('telecmi_call'),
        {
          ...createDefaultNode('sheets_update'),
          config: {
            updatesJson: JSON.stringify({
              'Call Status': `Dialed by ${agent.name}`,
              'Last Updated': '{{now}}',
            }),
          },
        },
        createDefaultNode('delay'),
      ],
    };
  }
  if (template === 'lead_to_sheet') {
    return {
      name: `${agent.name}: Lead Captured → Google Sheet`,
      description: `Appends newly captured leads from ${agent.name} directly into your connected Google Sheet.`,
      enabled: false,
      sourceType: 'google_sheets',
      triggerType: 'lead_captured',
      nodes: [
        {
          ...createDefaultNode('condition'),
          title: 'IF Customer Name Captured',
          config: {
            field: 'customerName',
            operator: 'is_not_empty',
            value: '',
          },
        },
        createDefaultNode('sheets_append'),
      ],
    };
  }
  return {
    name: `${agent.name}: Call Completed → Log Sheet`,
    description: `Logs finished call duration, caller info, and summary from ${agent.name} into a Google Sheet tab.`,
    enabled: false,
    sourceType: 'google_sheets',
    triggerType: 'call_completed',
    nodes: [
      {
        ...createDefaultNode('sheets_append'),
        title: 'Append Call Summary Row',
        config: {
          columnsTemplate:
            '{{now}}, {{callId}}, {{agentName}}, {{durationSeconds}}s, {{channel}}, {{summary}}',
        },
      },
    ],
  };
}

function getNodeIcon(type: AutomationNodeType) {
  switch (type) {
    case 'sheets_read':
      return Table2;
    case 'zoho_read':
    case 'zoho_upsert':
      return Briefcase;
    case 'db_read':
    case 'db_insert':
    case 'db_update':
      return Database;
    case 'meta_leads_read':
      return Megaphone;
    case 'google_leads_read':
      return FormInput;
    case 'condition':
      return GitBranch;
    case 'telecmi_call':
      return PhoneCall;
    case 'save_lead':
      return UserPlus;
    case 'sheets_append':
      return FileSpreadsheet;
    case 'sheets_update':
      return RefreshCw;
    case 'delay':
      return Clock;
    case 'http_webhook':
      return Globe;
  }
}

function summarizeNode(node: AutomationNode): string {
  const c = node.config;
  switch (node.type) {
    case 'sheets_read': {
      const col = String(c.filterColumn || '').trim();
      const val = String(c.filterValue || '').trim();
      const limit = Number(c.limit || 5);
      return col && val
        ? `Where "${col}" = "${val}" · max ${limit} rows`
        : `All rows · max ${limit} rows`;
    }
    case 'zoho_read':
      return `${String(c.moduleName || 'Leads')} · max ${Number(c.limit || 10)} records`;
    case 'zoho_upsert':
      return `${c.updateMatchedRecord !== false ? 'Upsert' : 'Create'} in Zoho ${String(
        c.moduleName || 'Leads'
      )}`;
    case 'db_read':
      return `${String(c.engine || 'sqlite').toUpperCase()} · ${String(
        c.table || 'agent_enquiries'
      )} (max ${Number(c.limit || 10)})`;
    case 'db_insert':
      return `INSERT into ${String(c.engine || 'sqlite').toUpperCase()} · ${String(
        c.table || 'agent_enquiries'
      )}`;
    case 'db_update':
      return `UPDATE ${String(c.engine || 'sqlite').toUpperCase()} · ${String(
        c.table || 'agent_enquiries'
      )}`;
    case 'meta_leads_read':
      return `Meta Lead Ads · ${c.onlyPending !== false ? 'Pending only' : 'All'} (max ${Number(
        c.limit || 10
      )})`;
    case 'google_leads_read':
      return `Google Ads Lead Form · ${
        c.onlyPending !== false ? 'Pending only' : 'All'
      } (max ${Number(c.limit || 10)})`;
    case 'condition': {
      const primary = `${String(c.field || 'Field')} ${String(
        c.operator || 'is_not_empty'
      )} ${String(c.value || '')}`.trim();
      const sec = String(c.secondaryField || '').trim();
      return sec
        ? `${primary} AND ${sec} ${String(c.secondaryOperator || 'not_equals')} ${String(
            c.secondaryValue || ''
          )}`
        : primary;
    }
    case 'telecmi_call':
      return `Dial ${String(c.phoneTemplate || '{{Phone}}')} (${String(
        c.region || 'ind'
      ).toUpperCase()})`;
    case 'save_lead':
      return `Save ${String(c.customerName || '{{Customer Name}}')} · ${String(
        c.pipelineStage || 'Contacted'
      )}`;
    case 'sheets_append':
      return `Append ${String(c.columnsTemplate || '').split(',').length} mapped columns`;
    case 'sheets_update': {
      try {
        const parsed = JSON.parse(String(c.updatesJson || '{}')) as Record<string, string>;
        const keys = Object.keys(parsed);
        return keys.length > 0 ? `Update ${keys.join(', ')}` : 'No columns mapped yet';
      } catch {
        return 'Update matched row cells';
      }
    }
    case 'delay':
      return `Pause ${Number(c.seconds || 0)}s between rows`;
    case 'http_webhook':
      return String(c.url || '').trim() || 'Configure HTTPS endpoint URL';
  }
}

function parseUpdatesRecord(rawJson: unknown): { key: string; value: string }[] {
  try {
    const parsed = JSON.parse(String(rawJson ?? '{}'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.entries(parsed).map(([key, value]) => ({
        key,
        value: String(value ?? ''),
      }));
    }
  } catch {
    // ignore malformed json
  }
  return [];
}

function buildLeadContext(lead: CustomerLead): Record<string, string> {
  return {
    leadId: lead.id,
    referenceCode: lead.referenceCode || '',
    customerName: lead.customerName || '',
    phoneNumber: lead.phoneNumber || '',
    Phone: lead.phoneNumber || '',
    whatsappNumber: lead.whatsappNumber || '',
    location: lead.location || '',
    preferredLanguage: lead.preferredLanguage || '',
    eventType: lead.eventType || '',
    eventDate: lead.eventDate || '',
    requiredDeliveryDate: lead.requiredDeliveryDate || '',
    productInterest: lead.productInterest || '',
    productCode: lead.productCode || '',
    quantity: lead.quantity !== null && lead.quantity !== undefined ? String(lead.quantity) : '',
    budgetInr: lead.budgetInr || '',
    pipelineStage: lead.pipelineStage || '',
    callOutcome: lead.callOutcome || '',
    priority: lead.priority || '',
    bantScore: String(lead.bantScore ?? ''),
    callbackDateTime: lead.callbackDateTime || '',
    nextAction: lead.nextAction || '',
    summary: lead.summary || '',
  };
}

function buildCallContext(call: CallSessionRecord): Record<string, string> {
  const transcriptSummary =
    call.overview?.summary ||
    call.transcript
      .slice(-4)
      .map((t) => `${t.role}: ${t.text}`)
      .join(' | ')
      .slice(0, 300);
  const callerPhone =
    call.overview?.customerDetails?.phone || call.from || call.to || '';
  return {
    callId: call.id,
    agentId: call.agentId,
    agentName: call.agentName,
    durationSeconds: String(call.durationSeconds),
    channel: call.channel || 'web',
    callerNumber: callerPhone,
    Phone: callerPhone,
    startedAt: call.startedAt,
    endedAt: call.endedAt || '',
    summary: transcriptSummary || 'Voice call completed',
    outcome: call.overview?.outcome || '',
  };
}

/**
 * Official Google Sign-In button following Google Identity branding guidelines.
 */
function GoogleSignInButton({
  loading,
  onClick,
  label = 'Sign in with Google',
}: {
  loading: boolean;
  onClick: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      disabled={loading}
      onClick={onClick}
      className="inline-flex items-center gap-2.5 h-9 px-3.5 rounded-md bg-white border border-[#747775] text-[#1F1F1F] text-xs font-medium hover:bg-[#F8FAFF] hover:shadow-xs disabled:opacity-50 transition-all whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
    >
      {loading ? (
        <Loader2 className="w-4 h-4 animate-spin text-[#4285F4] shrink-0" />
      ) : (
        <svg
          width="16"
          height="16"
          viewBox="0 0 48 48"
          aria-hidden="true"
          className="shrink-0"
        >
          <path
            fill="#EA4335"
            d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
          />
          <path
            fill="#4285F4"
            d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
          />
          <path
            fill="#FBBC05"
            d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
          />
          <path
            fill="#34A853"
            d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
          />
        </svg>
      )}
      <span>{label}</span>
    </button>
  );
}

export function AgentAutomationsTab({
  agent,
  isCallActive,
  latestCapturedLead,
  latestCompletedCall,
  onDismissLeadEvent,
  onDismissCallEvent,
  onLeadsMutated,
}: AgentAutomationsTabProps) {
  // Google Sheets OAuth state (strictly in-memory access token)
  const [googleUser, setGoogleUser] = useState<User | null>(() =>
    getGoogleSheetsUser()
  );
  const [accessToken, setAccessToken] = useState<string | null>(() =>
    getGoogleSheetsAccessToken()
  );
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Per-agent workflows & run logs
  const [workflows, setWorkflows] = useState<AgentAutomationWorkflow[]>([]);
  const [runs, setRuns] = useState<AutomationRunLog[]>([]);
  const [loadingWorkflows, setLoadingWorkflows] = useState(true);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null);
  const [draft, setDraft] = useState<AgentAutomationWorkflow | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [savingWorkflow, setSavingWorkflow] = useState(false);
  const [saveToast, setSaveToast] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Selected node & palette state
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [showAddStepMenu, setShowAddStepMenu] = useState(false);
  const [showNewWorkflowMenu, setShowNewWorkflowMenu] = useState(false);
  const [confirmDeleteWfId, setConfirmDeleteWfId] = useState<string | null>(null);

  // Connected Google Sheet metadata & row preview
  const [sheetUrlInput, setSheetUrlInput] = useState('');
  const [sheetMeta, setSheetMeta] = useState<GoogleSpreadsheetMetadata | null>(null);
  const [loadingSheetMeta, setLoadingSheetMeta] = useState(false);
  const [sheetPreview, setSheetPreview] = useState<SheetReadResult | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [showPreviewTable, setShowPreviewTable] = useState(false);

  // Create New Google Sheet Confirmation Modal
  const [showCreateSheetModal, setShowCreateSheetModal] = useState(false);
  const [newSheetTitle, setNewSheetTitle] = useState('');
  const [newSheetTabName, setNewSheetTabName] = useState('Enquiries');
  const [creatingSheet, setCreatingSheet] = useState(false);

  // Mandatory Workflow Execution Confirmation Modal
  const [pendingRunRequest, setPendingRunRequest] = useState<{
    workflow: AgentAutomationWorkflow;
    triggeredBy: 'manual' | 'lead_captured' | 'call_completed';
    initialContext?: Record<string, string>;
    eventSummary?: string;
  } | null>(null);
  const [runningWorkflow, setRunningWorkflow] = useState(false);
  const [nodeRunStates, setNodeRunStates] = useState<Record<string, NodeRunState>>({});
  const [lastRunResult, setLastRunResult] = useState<AutomationRunLog | null>(null);

  // Run History drawer toggle
  const [showRunHistory, setShowRunHistory] = useState(false);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);

  // Multi-source connector status (Zoho CRM, MySQL/MSSQL/SQLite, Meta Lead Form, Google Lead Form)
  const [sourceStatus, setSourceStatus] = useState<AgentSourcesStatus | null>(null);
  const [discoveredColumns, setDiscoveredColumns] = useState<string[]>([]);

  const fetchSourceStatus = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/agents/${encodeURIComponent(agent.id)}/sources/status`
      );
      if (res.ok) {
        const data = (await res.json()) as AgentSourcesStatus;
        setSourceStatus(data);
      }
    } catch {
      // ignore transient network errors
    }
  }, [agent.id]);

  // Subscribe to Firebase Auth for Google Sheets
  useEffect(() => {
    const unsubscribe = initGoogleSheetsAuth(
      (user, token) => {
        setGoogleUser(user);
        setAccessToken(token);
        setAuthError(null);
      },
      () => {
        setGoogleUser(getGoogleSheetsUser());
        setAccessToken(getGoogleSheetsAccessToken());
      }
    );
    return unsubscribe;
  }, []);

  // Load agent-specific workflows whenever agent.id changes
  const fetchAgentAutomations = useCallback(async () => {
    setLoadingWorkflows(true);
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/agents/${encodeURIComponent(agent.id)}/automations`
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load automations for this agent.');
      }
      const list = Array.isArray(data.workflows)
        ? (data.workflows as AgentAutomationWorkflow[])
        : [];
      const runList = Array.isArray(data.runs)
        ? (data.runs as AutomationRunLog[])
        : [];
      setWorkflows(list);
      setRuns(runList);

      if (list.length > 0) {
        setSelectedWorkflowId((prev) => {
          const stillExists = list.some((w) => w.id === prev);
          const nextId = stillExists ? prev! : list[0].id;
          const nextWf = list.find((w) => w.id === nextId) ?? list[0];
          setDraft(nextWf);
          setSheetUrlInput(nextWf.spreadsheetId || '');
          setSelectedNodeId(nextWf.nodes[0]?.id ?? null);
          setIsDirty(false);
          return nextId;
        });
      } else {
        setSelectedWorkflowId(null);
        setDraft(null);
        setSheetUrlInput('');
        setSelectedNodeId(null);
        setIsDirty(false);
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Could not load agent workflows.'
      );
    } finally {
      setLoadingWorkflows(false);
    }
  }, [agent.id]);

  useEffect(() => {
    setSheetMeta(null);
    setSheetPreview(null);
    setShowPreviewTable(false);
    setNodeRunStates({});
    setLastRunResult(null);
    setConfirmDeleteWfId(null);
    setDiscoveredColumns([]);
    void fetchAgentAutomations();
    void fetchSourceStatus();
  }, [fetchAgentAutomations, fetchSourceStatus]);

  // Auto-load spreadsheet metadata when token & draft spreadsheetId exist
  useEffect(() => {
    if (!accessToken || !draft?.spreadsheetId) {
      return;
    }
    if (sheetMeta?.spreadsheetId === draft.spreadsheetId) {
      return;
    }
    let cancelled = false;
    setLoadingSheetMeta(true);
    fetchSpreadsheetMetadata(draft.spreadsheetId, accessToken)
      .then((meta) => {
        if (cancelled) return;
        setSheetMeta(meta);
        if (!draft.sheetName && meta.sheets.length > 0) {
          setDraft((prev) =>
            prev
              ? {
                  ...prev,
                  spreadsheetTitle: meta.title,
                  sheetName: meta.sheets[0].title,
                }
              : prev
          );
          setIsDirty(true);
        }
      })
      .catch(() => {
        // user can click Load Sheet manually to see explicit error
      })
      .finally(() => {
        if (!cancelled) setLoadingSheetMeta(false);
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, draft?.spreadsheetId, draft?.sheetName, sheetMeta?.spreadsheetId]);

  const handleSelectWorkflow = (wf: AgentAutomationWorkflow) => {
    setSelectedWorkflowId(wf.id);
    setDraft(wf);
    setSheetUrlInput(wf.spreadsheetId || '');
    setSelectedNodeId(wf.nodes[0]?.id ?? null);
    setIsDirty(false);
    setNodeRunStates({});
    setLastRunResult(null);
    setSheetPreview(null);
    setShowPreviewTable(false);
    setErrorBanner(null);
    if (sheetMeta && sheetMeta.spreadsheetId !== wf.spreadsheetId) {
      setSheetMeta(null);
    }
  };

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      const { user, accessToken: token } = await signInWithGoogleSheets();
      setGoogleUser(user);
      setAccessToken(token);
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'Google Sheets sign-in was cancelled or failed.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await signOutGoogleSheets();
    setGoogleUser(null);
    setAccessToken(null);
    setSheetMeta(null);
    setSheetPreview(null);
  };

  const updateDraft = (updater: (prev: AgentAutomationWorkflow) => AgentAutomationWorkflow) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return updater(prev);
    });
    setIsDirty(true);
  };

  const handleSaveWorkflow = async (
    overrideWf?: AgentAutomationWorkflow
  ): Promise<AgentAutomationWorkflow | null> => {
    const target = overrideWf ?? draft;
    if (!target) return null;
    setSavingWorkflow(true);
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/agents/${encodeURIComponent(agent.id)}/automations`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(target),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not save workflow.');
      }
      const saved = data.workflow as AgentAutomationWorkflow;
      setWorkflows((prev) => {
        const exists = prev.some((w) => w.id === saved.id);
        return exists ? prev.map((w) => (w.id === saved.id ? saved : w)) : [saved, ...prev];
      });
      setDraft(saved);
      setSelectedWorkflowId(saved.id);
      setIsDirty(false);
      setSaveToast('Saved');
      window.setTimeout(() => setSaveToast(null), 1800);
      return saved;
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Failed to save workflow.'
      );
      return null;
    } finally {
      setSavingWorkflow(false);
    }
  };

  const handleCreateWorkflow = async (template: StarterBlueprintKey) => {
    setShowNewWorkflowMenu(false);
    setSavingWorkflow(true);
    setErrorBanner(null);
    try {
      const payload = buildStarterTemplate(agent, template);
      const res = await fetch(
        `/api/agents/${encodeURIComponent(agent.id)}/automations`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not create workflow.');
      }
      const created = data.workflow as AgentAutomationWorkflow;
      setWorkflows((prev) => [created, ...prev]);
      handleSelectWorkflow(created);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Could not create workflow.'
      );
    } finally {
      setSavingWorkflow(false);
    }
  };

  const handleDeleteWorkflow = async (workflowId: string) => {
    setErrorBanner(null);
    try {
      const res = await fetch(
        `/api/agents/${encodeURIComponent(agent.id)}/automations/${encodeURIComponent(
          workflowId
        )}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Could not delete workflow.');
      }
      const nextList = workflows.filter((w) => w.id !== workflowId);
      setWorkflows(nextList);
      setConfirmDeleteWfId(null);
      if (selectedWorkflowId === workflowId) {
        if (nextList.length > 0) {
          handleSelectWorkflow(nextList[0]);
        } else {
          setSelectedWorkflowId(null);
          setDraft(null);
          setSelectedNodeId(null);
        }
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Could not delete workflow.'
      );
    }
  };

  const handleLoadSheet = async () => {
    if (!accessToken) {
      setAuthError('Sign in with Google Sheets first to load a spreadsheet.');
      return;
    }
    const id = parseSpreadsheetId(sheetUrlInput);
    if (!id) {
      setErrorBanner(
        'Paste a valid Google Sheets URL (docs.google.com/spreadsheets/d/...) or Spreadsheet ID.'
      );
      return;
    }
    setLoadingSheetMeta(true);
    setErrorBanner(null);
    try {
      const meta = await fetchSpreadsheetMetadata(id, accessToken);
      setSheetMeta(meta);
      const chosenTab =
        draft?.sheetName && meta.sheets.some((s) => s.title === draft.sheetName)
          ? draft.sheetName
          : meta.sheets[0]?.title || '';
      updateDraft((prev) => ({
        ...prev,
        spreadsheetId: meta.spreadsheetId,
        spreadsheetTitle: meta.title,
        sheetName: chosenTab,
      }));
      setSheetUrlInput(meta.spreadsheetId);
      if (chosenTab) {
        const preview = await readSheetRows(meta.spreadsheetId, chosenTab, accessToken);
        setSheetPreview(preview);
        setShowPreviewTable(true);
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Failed to load Google Sheet.'
      );
    } finally {
      setLoadingSheetMeta(false);
    }
  };

  const handleRefreshPreview = async (tabOverride?: string) => {
    if (!accessToken || !draft?.spreadsheetId) return;
    const targetTab = tabOverride ?? draft.sheetName;
    if (!targetTab) return;
    setLoadingPreview(true);
    setErrorBanner(null);
    try {
      const preview = await readSheetRows(
        draft.spreadsheetId,
        targetTab,
        accessToken
      );
      setSheetPreview(preview);
      setShowPreviewTable(true);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Failed to preview sheet rows.'
      );
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleConfirmCreateSheet = async () => {
    if (!accessToken || !draft) return;
    const title = newSheetTitle.trim() || `${agent.name} — Voice Automation Sheet`;
    const tab = newSheetTabName.trim() || 'Enquiries';
    setCreatingSheet(true);
    setErrorBanner(null);
    try {
      const created = await createAgentSpreadsheet(
        title,
        tab,
        DEFAULT_SHEET_HEADERS,
        accessToken
      );
      setSheetMeta(created);
      setSheetUrlInput(created.spreadsheetId);
      const updatedWf: AgentAutomationWorkflow = {
        ...draft,
        spreadsheetId: created.spreadsheetId,
        spreadsheetTitle: created.title,
        sheetName: created.sheets[0]?.title || tab,
      };
      setDraft(updatedWf);
      setShowCreateSheetModal(false);
      await handleSaveWorkflow(updatedWf);
      const preview = await readSheetRows(
        created.spreadsheetId,
        updatedWf.sheetName,
        accessToken
      );
      setSheetPreview(preview);
      setShowPreviewTable(true);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Could not create Google Sheet.'
      );
    } finally {
      setCreatingSheet(false);
    }
  };

  // Node mutations
  const handleAddNode = (type: AutomationNodeType) => {
    if (!draft) return;
    const newNode = createDefaultNode(type);
    updateDraft((prev) => ({
      ...prev,
      nodes: [...prev.nodes, newNode],
    }));
    setSelectedNodeId(newNode.id);
    setShowAddStepMenu(false);
  };

  const handleMoveNode = (index: number, direction: -1 | 1) => {
    if (!draft) return;
    const nextIdx = index + direction;
    if (nextIdx < 0 || nextIdx >= draft.nodes.length) return;
    updateDraft((prev) => {
      const copy = [...prev.nodes];
      const [item] = copy.splice(index, 1);
      copy.splice(nextIdx, 0, item);
      return { ...prev, nodes: copy };
    });
  };

  const handleToggleNode = (nodeId: string) => {
    updateDraft((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) =>
        n.id === nodeId ? { ...n, enabled: !n.enabled } : n
      ),
    }));
  };

  const handleDeleteNode = (nodeId: string) => {
    updateDraft((prev) => ({
      ...prev,
      nodes: prev.nodes.filter((n) => n.id !== nodeId),
    }));
    if (selectedNodeId === nodeId) {
      setSelectedNodeId(null);
    }
  };

  const updateSelectedNode = (
    updater: (node: AutomationNode) => AutomationNode
  ) => {
    if (!selectedNodeId) return;
    updateDraft((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => (n.id === selectedNodeId ? updater(n) : n)),
    }));
  };

  // Execution flow (ALWAYS prompts confirmation modal before executing)
  const requestRunWorkflow = async (
    targetWorkflow: AgentAutomationWorkflow,
    triggeredBy: 'manual' | 'lead_captured' | 'call_completed',
    initialContext?: Record<string, string>,
    eventSummary?: string
  ) => {
    setErrorBanner(null);

    // Save unsaved edits first if running the active draft
    let wfToRun = targetWorkflow;
    if (draft && targetWorkflow.id === draft.id && isDirty) {
      const saved = await handleSaveWorkflow(draft);
      if (!saved) return;
      wfToRun = saved;
    }

    const activeNodes = wfToRun.nodes.filter((n) => n.enabled);
    if (activeNodes.length === 0) {
      setErrorBanner('Enable at least one workflow step before running.');
      return;
    }

    const needsSheets = activeNodes.some(
      (n) =>
        n.type === 'sheets_read' ||
        n.type === 'sheets_append' ||
        n.type === 'sheets_update'
    );
    if (needsSheets && !accessToken) {
      setAuthError('Sign in with Google Sheets before running this workflow.');
      return;
    }
    if (needsSheets && (!wfToRun.spreadsheetId || !wfToRun.sheetName)) {
      setErrorBanner(
        'Connect a Google Sheet and select a sheet tab for this workflow first.'
      );
      return;
    }

    setPendingRunRequest({
      workflow: wfToRun,
      triggeredBy,
      initialContext,
      eventSummary,
    });
  };

  const handleConfirmExecuteWorkflow = async () => {
    if (!pendingRunRequest) return;
    const { workflow: wf, triggeredBy, initialContext } = pendingRunRequest;
    setPendingRunRequest(null);
    setRunningWorkflow(true);
    setErrorBanner(null);
    setNodeRunStates({});
    setLastRunResult(null);

    try {
      const runLog = await executeAgentWorkflow({
        workflow: wf,
        agent,
        accessToken,
        triggeredBy,
        initialContext,
        onNodeProgress: (nodeId, status) => {
          setNodeRunStates((prev) => ({ ...prev, [nodeId]: status }));
        },
      });
      setLastRunResult(runLog);
      setRuns((prev) => [runLog, ...prev].slice(0, 50));
      setWorkflows((prev) =>
        prev.map((w) =>
          w.id === wf.id
            ? { ...w, lastRunAt: runLog.finishedAt, lastRunStatus: runLog.status }
            : w
        )
      );
      if (wf.nodes.some((n) => n.enabled && n.type === 'save_lead')) {
        onLeadsMutated?.();
      }
      if (triggeredBy === 'lead_captured') {
        onDismissLeadEvent?.();
      } else if (triggeredBy === 'call_completed') {
        onDismissCallEvent?.();
      }
      if (showPreviewTable && wf.spreadsheetId && wf.sheetName && accessToken) {
        void handleRefreshPreview(wf.sheetName);
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Workflow execution failed.'
      );
    } finally {
      setRunningWorkflow(false);
    }
  };

  // Matching enabled workflows for live events scoped strictly to THIS agent
  const matchingLeadWorkflows = useMemo(() => {
    if (!latestCapturedLead) return [];
    if (latestCapturedLead.agentId && latestCapturedLead.agentId !== agent.id) {
      return [];
    }
    return workflows.filter(
      (w) => w.enabled && w.triggerType === 'lead_captured'
    );
  }, [agent.id, latestCapturedLead, workflows]);

  const matchingCallWorkflows = useMemo(() => {
    if (!latestCompletedCall) return [];
    if (latestCompletedCall.agentId !== agent.id) return [];
    return workflows.filter(
      (w) => w.enabled && w.triggerType === 'call_completed'
    );
  }, [agent.id, latestCompletedCall, workflows]);

  const selectedNode = useMemo(
    () => draft?.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [draft, selectedNodeId]
  );

  const availableTokens = useMemo(() => {
    const base = [
      'now',
      'isoNow',
      'agentName',
      'customerName',
      'phoneNumber',
      'email',
      'referenceCode',
      'location',
      'eventType',
      'productCode',
      'quantity',
      'budgetInr',
      'pipelineStage',
      'summary',
    ];
    const sheetCols = sheetPreview?.headers ?? [];
    return Array.from(new Set([...discoveredColumns, ...sheetCols, ...base]));
  }, [discoveredColumns, sheetPreview?.headers]);

  const pendingMutationSummary = useMemo(
    () =>
      pendingRunRequest
        ? analyzeWorkflowMutations(pendingRunRequest.workflow)
        : null,
    [pendingRunRequest]
  );

  return (
    <div className="space-y-5">
      {/* Agent-scoped header + Google Sheets Auth Connection Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Workflow className="w-4 h-4 text-[#2563EB] shrink-0" />
              <h3 className="text-sm font-semibold text-slate-900">
                Agent Automations · {agent.name}
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Visual workflows scoped exclusively to <span className="font-medium text-slate-700">{agent.name}</span>. Connect Google Sheets, Zoho CRM, MySQL/MSSQL/SQLite databases, Meta Lead Ads, or Google Ads Lead Forms directly inside this agent.
            </p>
          </div>

          {/* Google Account Connection Control */}
          <div className="flex items-center gap-2.5 shrink-0">
            {accessToken && googleUser ? (
              <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50/60">
                <span className="w-2 h-2 rounded-full bg-[#16A34A] shrink-0" />
                <div className="text-xs min-w-0">
                  <div className="font-medium text-slate-900 truncate max-w-[180px]">
                    {googleUser.email || googleUser.displayName || 'Google Sheets Connected'}
                  </div>
                  <div className="text-[11px] text-emerald-700">
                    Google Sheets Ready
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleGoogleSignOut()}
                  title="Disconnect Google Sheets"
                  className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-white transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <GoogleSignInButton
                loading={signingIn}
                onClick={() => void handleGoogleSignIn()}
                label="Sign in with Google"
              />
            )}
          </div>
        </div>

        {authError && (
          <div className="flex items-start gap-2 px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="flex-1">{authError}</span>
            <button
              type="button"
              onClick={() => setAuthError(null)}
              className="text-red-500 hover:text-red-800"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {errorBanner && (
          <div className="flex items-start gap-2 px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="flex-1">{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="text-red-500 hover:text-red-800"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Pending Live Event Triggers (Requires Explicit User Review & Confirmation) */}
      {matchingLeadWorkflows.length > 0 && latestCapturedLead && (
        <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <Zap className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
            <div className="text-xs min-w-0">
              <div className="font-semibold text-slate-900">
                New Lead Captured by {agent.name}: {latestCapturedLead.customerName || 'Caller'}
                {latestCapturedLead.phoneNumber ? ` (${latestCapturedLead.phoneNumber})` : ''}
              </div>
              <div className="text-slate-600 mt-0.5">
                {matchingLeadWorkflows.length} enabled workflow{matchingLeadWorkflows.length > 1 ? 's' : ''} ready to review &amp; run against Google Sheets.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {matchingLeadWorkflows.map((wf) => (
              <button
                key={wf.id}
                type="button"
                disabled={runningWorkflow}
                onClick={() =>
                  void requestRunWorkflow(
                    wf,
                    'lead_captured',
                    buildLeadContext(latestCapturedLead),
                    `Captured lead "${latestCapturedLead.customerName || latestCapturedLead.phoneNumber}"`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap"
              >
                <Play className="w-3 h-3" />
                Review &amp; Run: {wf.name}
              </button>
            ))}
            <button
              type="button"
              onClick={onDismissLeadEvent}
              className="px-2 py-1.5 text-xs text-slate-500 hover:text-slate-900"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {matchingCallWorkflows.length > 0 && latestCompletedCall && (
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <PhoneCall className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
            <div className="text-xs min-w-0">
              <div className="font-semibold text-slate-900">
                Call Completed by {agent.name} ({latestCompletedCall.durationSeconds}s)
              </div>
              <div className="text-slate-600 mt-0.5">
                Ready to review &amp; log call outcome via your enabled workflow.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {matchingCallWorkflows.map((wf) => (
              <button
                key={wf.id}
                type="button"
                disabled={runningWorkflow}
                onClick={() =>
                  void requestRunWorkflow(
                    wf,
                    'call_completed',
                    buildCallContext(latestCompletedCall),
                    `Completed call (${latestCompletedCall.durationSeconds}s)`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#16A34A] text-white hover:bg-[#15803D] disabled:opacity-50 whitespace-nowrap"
              >
                <Play className="w-3 h-3" />
                Review &amp; Run: {wf.name}
              </button>
            ))}
            <button
              type="button"
              onClick={onDismissCallEvent}
              className="px-2 py-1.5 text-xs text-slate-500 hover:text-slate-900"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Agent Workflow Selector Strip */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              {agent.name}’s Workflows
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              ({workflows.length})
            </span>
          </div>

          <div className="flex items-center gap-2 relative">
            <button
              type="button"
              onClick={() => setShowRunHistory((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                showRunHistory
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Run History ({runs.length})
            </button>

            <div className="relative">
              <button
                type="button"
                disabled={savingWorkflow}
                onClick={() => setShowNewWorkflowMenu((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                New Workflow
              </button>

              {showNewWorkflowMenu && (
                <div className="absolute right-0 mt-1.5 w-80 bg-white border border-slate-200 rounded-lg shadow-lg p-1.5 z-20 space-y-1 max-h-96 overflow-y-auto">
                  <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Choose a Data Source Blueprint
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCreateWorkflow('sheet_outbound')}
                    className="w-full text-left px-2.5 py-2 rounded-md hover:bg-slate-50 transition-colors"
                  >
                    <div className="text-xs font-medium text-slate-900">
                      Google Sheet → Outbound AI Call
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Read pending rows, filter, dial via TeleCMI, update status
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateWorkflow('zoho_outbound')}
                    className="w-full text-left px-2.5 py-2 rounded-md hover:bg-slate-50 transition-colors"
                  >
                    <div className="text-xs font-medium text-slate-900">
                      Zoho CRM Leads → Outbound AI Call
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Fetch Zoho Leads/Contacts, dial, and update Lead Status
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateWorkflow('db_outbound')}
                    className="w-full text-left px-2.5 py-2 rounded-md hover:bg-slate-50 transition-colors"
                  >
                    <div className="text-xs font-medium text-slate-900">
                      SQL Database (MySQL/MSSQL/SQLite) → Dial
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Read table rows, save CRM lead, dial, and update DB row
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateWorkflow('meta_lead_dial')}
                    className="w-full text-left px-2.5 py-2 rounded-md hover:bg-slate-50 transition-colors"
                  >
                    <div className="text-xs font-medium text-slate-900">
                      Meta Lead Form → Save CRM &amp; Dial
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Process Facebook &amp; Instagram Lead Ads submissions
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateWorkflow('google_lead_dial')}
                    className="w-full text-left px-2.5 py-2 rounded-md hover:bg-slate-50 transition-colors"
                  >
                    <div className="text-xs font-medium text-slate-900">
                      Google Ads Lead Form → Save CRM &amp; Dial
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Process Google Ads Lead Form webhook submissions
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateWorkflow('lead_to_sheet')}
                    className="w-full text-left px-2.5 py-2 rounded-md hover:bg-slate-50 transition-colors"
                  >
                    <div className="text-xs font-medium text-slate-900">
                      Lead Captured → Append Google Sheet
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Push live captured leads straight into your Sheet tab
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateWorkflow('call_log')}
                    className="w-full text-left px-2.5 py-2 rounded-md hover:bg-slate-50 transition-colors"
                  >
                    <div className="text-xs font-medium text-slate-900">
                      Call Completed → Log Call Summary
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Append call duration, caller, and AI summary to Sheet
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {loadingWorkflows ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading workflows for {agent.name}...
          </div>
        ) : workflows.length === 0 ? (
          <div className="py-8 px-4 text-center border border-dashed border-slate-200 rounded-lg bg-[#F8F9FA] space-y-3">
            <Workflow className="w-6 h-6 text-slate-400 mx-auto" />
            <div>
              <div className="text-sm font-medium text-slate-900">
                No automations configured for {agent.name} yet
              </div>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                Build a visual Google Sheets workflow specifically for {agent.name} — dial pending enquiry rows, log captured leads, or trigger webhooks.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void handleCreateWorkflow('sheet_outbound')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-[#2563EB] text-white hover:bg-[#1D4ED8]"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Sheet → Outbound Call
              </button>
              <button
                type="button"
                onClick={() => void handleCreateWorkflow('lead_to_sheet')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Lead → Google Sheet
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {workflows.map((wf) => {
              const selected = wf.id === draft?.id;
              return (
                <button
                  key={wf.id}
                  type="button"
                  onClick={() => handleSelectWorkflow(wf)}
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-left transition-colors max-w-full ${
                    selected
                      ? 'border-[#2563EB] bg-blue-50/50 text-slate-900'
                      : 'border-slate-200 bg-[#F8F9FA] text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      wf.enabled ? 'bg-[#16A34A]' : 'bg-slate-300'
                    }`}
                  />
                  <span className="text-xs font-medium truncate max-w-[220px]">
                    {wf.name}
                  </span>
                  <span className="text-[11px] font-mono text-slate-400 shrink-0">
                    {wf.nodes.length} steps
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Collapsible Per-Agent Run History */}
      {showRunHistory && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Execution History · {agent.name}
            </h4>
            <button
              type="button"
              onClick={() => void fetchAgentAutomations()}
              className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900"
            >
              <RefreshCw className="w-3 h-3" />
              Refresh
            </button>
          </div>

          {runs.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No workflow runs recorded for {agent.name} yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
              {runs.slice(0, 15).map((run) => {
                const expanded = expandedRunId === run.id;
                return (
                  <div key={run.id} className="bg-white">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedRunId(expanded ? null : run.id)
                      }
                      className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {expanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )}
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded capitalize shrink-0 ${
                            run.status === 'success'
                              ? 'bg-emerald-50 text-emerald-700'
                              : run.status === 'failed'
                              ? 'bg-red-50 text-red-700'
                              : run.status === 'partial'
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {run.status}
                        </span>
                        <span className="text-xs font-medium text-slate-900 truncate">
                          {run.workflowName}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                        <span>{run.itemsProcessed} item(s)</span>
                        <span>{run.durationMs}ms</span>
                        <span className="hidden sm:inline">
                          {new Date(run.startedAt).toLocaleString()}
                        </span>
                      </div>
                    </button>
                    {expanded && (
                      <div className="px-4 pb-3 pt-1 bg-[#F8F9FA] border-t border-slate-100 space-y-1.5">
                        {run.stepLogs.map((s, idx) => (
                          <div
                            key={`${run.id}-${idx}`}
                            className="flex items-start justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <span
                                className={`font-medium mr-2 ${
                                  s.status === 'success'
                                    ? 'text-emerald-700'
                                    : s.status === 'failed'
                                    ? 'text-red-700'
                                    : 'text-slate-500'
                                }`}
                              >
                                [{s.status}]
                              </span>
                              <span className="font-medium text-slate-800">
                                {s.nodeTitle}:
                              </span>{' '}
                              <span className="text-slate-600">{s.detail}</span>
                            </div>
                            <span className="text-[11px] font-mono text-slate-400 shrink-0">
                              {s.durationMs}ms
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Selected Workflow Editor */}
      {draft && (
        <div className="space-y-5">
          {/* Workflow Metadata & Action Toolbar */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex-1 min-w-[220px] space-y-2">
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) =>
                    updateDraft((p) => ({ ...p, name: e.target.value }))
                  }
                  placeholder="Workflow name"
                  className="w-full text-sm font-semibold text-slate-900 bg-transparent border-b border-transparent hover:border-slate-200 focus:border-[#2563EB] focus:outline-none pb-0.5"
                />
                <input
                  type="text"
                  value={draft.description}
                  onChange={(e) =>
                    updateDraft((p) => ({ ...p, description: e.target.value }))
                  }
                  placeholder="Short description of what this workflow automates for this agent..."
                  className="w-full text-xs text-slate-600 bg-transparent border-b border-transparent hover:border-slate-200 focus:border-[#2563EB] focus:outline-none pb-0.5"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {/* Active Toggle */}
                <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-slate-200 bg-[#F8F9FA] text-xs font-medium text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={draft.enabled}
                    onChange={(e) =>
                      updateDraft((p) => ({ ...p, enabled: e.target.checked }))
                    }
                    className="rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                  />
                  <span>{draft.enabled ? 'Active' : 'Paused'}</span>
                </label>

                <button
                  type="button"
                  disabled={savingWorkflow || !isDirty}
                  onClick={() => void handleSaveWorkflow()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap"
                >
                  {savingWorkflow ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : saveToast ? (
                    <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  {saveToast || 'Save Flow'}
                </button>

                <button
                  type="button"
                  disabled={runningWorkflow || isCallActive}
                  onClick={() => void requestRunWorkflow(draft, 'manual')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap"
                >
                  {runningWorkflow ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Running...
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      Run Workflow
                    </>
                  )}
                </button>

                {confirmDeleteWfId === draft.id ? (
                  <div className="flex items-center gap-1.5 pl-1">
                    <button
                      type="button"
                      onClick={() => void handleDeleteWorkflow(draft.id)}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-md bg-[#DC2626] text-white hover:bg-[#B91C1C]"
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteWfId(null)}
                      className="px-2 py-1.5 text-xs text-slate-500 hover:text-slate-900"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteWfId(draft.id)}
                    title="Delete workflow"
                    className="p-1.5 rounded-md text-slate-400 hover:text-[#DC2626] hover:bg-red-50 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Multi-Source Data Connector (Google Sheets, Zoho CRM, MySQL/MSSQL/SQLite, Meta Lead Form, Google Lead Form) */}
            <AutomationSourceConnectorCard
              agent={agent}
              draft={draft}
              sourceStatus={sourceStatus}
              onRefreshSourceStatus={() => void fetchSourceStatus()}
              onUpdateDraft={updateDraft}
              onDiscoveredColumns={setDiscoveredColumns}
              googleUser={googleUser}
              googleAccessToken={accessToken}
              signingInGoogle={signingIn}
              onGoogleSignIn={() => void handleGoogleSignIn()}
              onGoogleSignOut={() => void handleGoogleSignOut()}
              sheetUrlInput={sheetUrlInput}
              onChangeSheetUrlInput={setSheetUrlInput}
              sheetMeta={sheetMeta}
              loadingSheetMeta={loadingSheetMeta}
              onLoadSheet={() => void handleLoadSheet()}
              onOpenCreateSheetModal={() => {
                setNewSheetTitle(`${agent.name} — Enquiries & Call Automation`);
                setNewSheetTabName('Enquiries');
                setShowCreateSheetModal(true);
              }}
              sheetPreview={sheetPreview}
              loadingSheetPreview={loadingPreview}
              showSheetPreview={showPreviewTable}
              onToggleSheetPreview={() => {
                if (showPreviewTable && sheetPreview) {
                  setShowPreviewTable(false);
                } else {
                  void handleRefreshPreview();
                }
              }}
              onRefreshSheetPreview={(tab) => void handleRefreshPreview(tab)}
            />
          </div>

          {/* Last Run Summary Banner */}
          {lastRunResult && (
            <div
              className={`rounded-lg border p-4 space-y-2 ${
                lastRunResult.status === 'success'
                  ? 'bg-emerald-50/60 border-emerald-200'
                  : lastRunResult.status === 'failed'
                  ? 'bg-red-50/60 border-red-200'
                  : 'bg-amber-50/60 border-amber-200'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
                  <span>
                    Last Run: <span className="capitalize">{lastRunResult.status}</span> ·{' '}
                    {lastRunResult.itemsProcessed} item(s) processed in {lastRunResult.durationMs}ms
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setLastRunResult(null)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="space-y-1">
                {lastRunResult.stepLogs.map((s, idx) => (
                  <div key={idx} className="text-xs text-slate-700 flex items-center gap-2">
                    <span
                      className={`font-mono text-[11px] ${
                        s.status === 'success'
                          ? 'text-emerald-700'
                          : s.status === 'failed'
                          ? 'text-red-700'
                          : 'text-slate-500'
                      }`}
                    >
                      [{s.status}]
                    </span>
                    <span className="font-medium">{s.nodeTitle}:</span>
                    <span className="text-slate-600 truncate">{s.detail}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* n8n-Style Two-Column Visual Flow Canvas + Node Inspector */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* LEFT: Visual Connected Node Flow */}
            <div className="lg:col-span-7 bg-[#F1F5F9]/70 border border-slate-200 rounded-lg p-5 space-y-0">
              {/* Trigger Node */}
              <div className="bg-white border-2 border-slate-900 rounded-lg p-4 shadow-xs space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-md bg-slate-900 text-white flex items-center justify-center shrink-0">
                      <Zap className="w-3.5 h-3.5" />
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Trigger · {agent.name}
                      </div>
                      <div className="text-xs font-semibold text-slate-900">
                        {TRIGGER_META[draft.triggerType].label}
                      </div>
                    </div>
                  </div>
                  <select
                    value={draft.triggerType}
                    onChange={(e) =>
                      updateDraft((p) => ({
                        ...p,
                        triggerType: e.target.value as AutomationTriggerType,
                      }))
                    }
                    className="px-2.5 py-1.5 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-[#2563EB]"
                  >
                    {(
                      Object.keys(TRIGGER_META) as AutomationTriggerType[]
                    ).map((key) => (
                      <option key={key} value={key}>
                        {TRIGGER_META[key].label}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="text-[11px] text-slate-500">
                  {TRIGGER_META[draft.triggerType].description}
                </p>
              </div>

              {/* Connected Step Nodes */}
              {draft.nodes.map((node, index) => {
                const Icon = getNodeIcon(node.type);
                const meta = NODE_CATALOG.find((m) => m.type === node.type);
                const isSelected = node.id === selectedNodeId;
                const runState = nodeRunStates[node.id] ?? 'idle';

                return (
                  <div key={node.id} className="flex flex-col items-center">
                    {/* Vertical Wire Connector */}
                    <div className="w-px h-6 bg-slate-300 relative">
                      <div className="w-1.5 h-1.5 rounded-full bg-slate-400 absolute -bottom-0.5 -left-[2.5px]" />
                    </div>

                    {/* Node Card */}
                    <div
                      onClick={() => setSelectedNodeId(node.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedNodeId(node.id);
                        }
                      }}
                      className={`w-full rounded-lg border bg-white p-3.5 transition-all cursor-pointer ${
                        isSelected
                          ? 'border-[#2563EB] ring-2 ring-[#2563EB]/15'
                          : 'border-slate-200 hover:border-slate-300'
                      } ${!node.enabled ? 'opacity-55' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div
                            className={`w-8 h-8 rounded-md border flex items-center justify-center shrink-0 ${
                              meta?.accentClass ?? 'border-slate-200 bg-slate-50 text-slate-700'
                            }`}
                          >
                            <Icon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] font-mono text-slate-400">
                                #{index + 1}
                              </span>
                              <span className="text-xs font-semibold text-slate-900 truncate">
                                {node.title}
                              </span>
                              {runState !== 'idle' && (
                                <span
                                  className={`text-[10px] font-medium px-1.5 py-0.5 rounded capitalize ${
                                    runState === 'running'
                                      ? 'bg-blue-50 text-blue-700'
                                      : runState === 'success'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : runState === 'failed'
                                      ? 'bg-red-50 text-red-700'
                                      : 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  {runState}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                              {summarizeNode(node)}
                            </div>
                          </div>
                        </div>

                        {/* Node Quick Controls */}
                        <div
                          className="flex items-center gap-1 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            disabled={index === 0}
                            onClick={() => handleMoveNode(index, -1)}
                            title="Move up"
                            className="p-1 rounded text-slate-400 hover:text-slate-800 hover:bg-slate-100 disabled:opacity-25"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={index === draft.nodes.length - 1}
                            onClick={() => handleMoveNode(index, 1)}
                            title="Move down"
                            className="p-1 rounded text-slate-400 hover:text-slate-800 hover:bg-slate-100 disabled:opacity-25"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleNode(node.id)}
                            title={node.enabled ? 'Disable step' : 'Enable step'}
                            className={`px-1.5 py-0.5 text-[10px] font-medium rounded border ${
                              node.enabled
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-slate-200 bg-slate-50 text-slate-500'
                            }`}
                          >
                            {node.enabled ? 'ON' : 'OFF'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteNode(node.id)}
                            title="Remove step"
                            className="p-1 rounded text-slate-400 hover:text-[#DC2626] hover:bg-red-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Add Step Wire & Palette */}
              <div className="flex flex-col items-center">
                <div className="w-px h-6 bg-slate-300" />
                <button
                  type="button"
                  onClick={() => setShowAddStepMenu((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-dashed border-slate-300 bg-white text-slate-700 hover:border-[#2563EB] hover:text-[#2563EB] transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Step Node
                </button>

                {showAddStepMenu && (
                  <div className="w-full mt-3 bg-white border border-slate-200 rounded-lg p-3 shadow-xs grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {NODE_CATALOG.map((item) => {
                      const ItemIcon = getNodeIcon(item.type);
                      return (
                        <button
                          key={item.type}
                          type="button"
                          onClick={() => handleAddNode(item.type)}
                          className="flex items-start gap-2.5 p-2.5 rounded-md border border-slate-200 hover:border-[#2563EB] hover:bg-blue-50/30 text-left transition-colors"
                        >
                          <div
                            className={`w-7 h-7 rounded-md border flex items-center justify-center shrink-0 ${item.accentClass}`}
                          >
                            <ItemIcon className="w-3.5 h-3.5" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-slate-900">
                              {item.label}
                            </div>
                            <div className="text-[11px] text-slate-500 leading-snug mt-0.5">
                              {item.shortDesc}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* RIGHT: Node Configuration Inspector */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              {!selectedNode ? (
                <div className="py-10 text-center space-y-2">
                  <Filter className="w-5 h-5 text-slate-300 mx-auto" />
                  <div className="text-xs font-medium text-slate-700">
                    Select any node in the flow
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Click a step on the left to edit its Google Sheet columns, condition rules, or TeleCMI call parameters.
                  </p>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Step Inspector
                      </div>
                      <div className="text-xs font-semibold text-slate-900 mt-0.5">
                        {NODE_CATALOG.find((m) => m.type === selectedNode.type)?.label}
                      </div>
                    </div>
                    <span className="text-[11px] font-mono text-slate-400">
                      {selectedNode.type}
                    </span>
                  </div>

                  {/* Step Title */}
                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700">
                      Step Title
                    </label>
                    <input
                      type="text"
                      value={selectedNode.title}
                      onChange={(e) =>
                        updateSelectedNode((n) => ({ ...n, title: e.target.value }))
                      }
                      className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                    />
                  </div>

                  {/* Type-specific Config Editors */}
                  {selectedNode.type === 'sheets_read' && (
                    <div className="space-y-3">
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-700">
                          Filter Column Name (optional)
                        </label>
                        <input
                          type="text"
                          value={String(selectedNode.config.filterColumn ?? '')}
                          onChange={(e) =>
                            updateSelectedNode((n) => ({
                              ...n,
                              config: { ...n.config, filterColumn: e.target.value },
                            }))
                          }
                          placeholder="e.g., Call Status"
                          className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB] focus:bg-white"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-700">
                          Match Value
                        </label>
                        <input
                          type="text"
                          value={String(selectedNode.config.filterValue ?? '')}
                          onChange={(e) =>
                            updateSelectedNode((n) => ({
                              ...n,
                              config: { ...n.config, filterValue: e.target.value },
                            }))
                          }
                          placeholder="e.g., Pending"
                          className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB] focus:bg-white"
                        />
                      </div>
                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedNode.config.includeEmptyFilter)}
                          onChange={(e) =>
                            updateSelectedNode((n) => ({
                              ...n,
                              config: {
                                ...n.config,
                                includeEmptyFilter: e.target.checked,
                              },
                            }))
                          }
                          className="rounded border-slate-300 text-[#2563EB]"
                        />
                        Also include rows where the filter column is blank
                      </label>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-700">
                          Max Rows Per Run (1–25)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={25}
                          value={Number(selectedNode.config.limit ?? 5)}
                          onChange={(e) =>
                            updateSelectedNode((n) => ({
                              ...n,
                              config: {
                                ...n.config,
                                limit: Math.max(1, Math.min(25, Number(e.target.value) || 1)),
                              },
                            }))
                          }
                          className="w-28 px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB] focus:bg-white"
                        />
                      </div>
                    </div>
                  )}

                  {selectedNode.type === 'condition' && (
                    <div className="space-y-3">
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-700">
                          Primary Column / Field
                        </label>
                        <input
                          type="text"
                          value={String(selectedNode.config.field ?? '')}
                          onChange={(e) =>
                            updateSelectedNode((n) => ({
                              ...n,
                              config: { ...n.config, field: e.target.value },
                            }))
                          }
                          placeholder="e.g., Phone or customerName"
                          className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB] focus:bg-white"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-700">
                            Operator
                          </label>
                          <select
                            value={String(selectedNode.config.operator ?? 'is_not_empty')}
                            onChange={(e) =>
                              updateSelectedNode((n) => ({
                                ...n,
                                config: { ...n.config, operator: e.target.value },
                              }))
                            }
                            className="w-full px-2.5 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB] focus:bg-white"
                          >
                            {CONDITION_OPERATORS.map((op) => (
                              <option key={op.value} value={op.value}>
                                {op.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-700">
                            Compare Value
                          </label>
                          <input
                            type="text"
                            value={String(selectedNode.config.value ?? '')}
                            onChange={(e) =>
                              updateSelectedNode((n) => ({
                                ...n,
                                config: { ...n.config, value: e.target.value },
                              }))
                            }
                            placeholder="(optional)"
                            className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB] focus:bg-white"
                          />
                        </div>
                      </div>

                      <div className="pt-2 border-t border-slate-100 space-y-2">
                        <div className="text-[11px] font-medium text-slate-500">
                          Optional AND Condition
                        </div>
                        <input
                          type="text"
                          value={String(selectedNode.config.secondaryField ?? '')}
                          onChange={(e) =>
                            updateSelectedNode((n) => ({
                              ...n,
                              config: { ...n.config, secondaryField: e.target.value },
                            }))
                          }
                          placeholder="Second field (e.g., Opted Out)"
                          className="w-full px-3 py-1.5 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB] focus:bg-white"
                        />
                        {String(selectedNode.config.secondaryField ?? '').trim() && (
                          <div className="grid grid-cols-2 gap-2">
                            <select
                              value={String(
                                selectedNode.config.secondaryOperator ?? 'not_equals'
                              )}
                              onChange={(e) =>
                                updateSelectedNode((n) => ({
                                  ...n,
                                  config: {
                                    ...n.config,
                                    secondaryOperator: e.target.value,
                                  },
                                }))
                              }
                              className="px-2.5 py-1.5 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md"
                            >
                              {CONDITION_OPERATORS.map((op) => (
                                <option key={op.value} value={op.value}>
                                  {op.label}
                                </option>
                              ))}
                            </select>
                            <input
                              type="text"
                              value={String(selectedNode.config.secondaryValue ?? '')}
                              onChange={(e) =>
                                updateSelectedNode((n) => ({
                                  ...n,
                                  config: {
                                    ...n.config,
                                    secondaryValue: e.target.value,
                                  },
                                }))
                              }
                              placeholder="e.g., Yes"
                              className="px-2.5 py-1.5 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {selectedNode.type === 'telecmi_call' && (
                    <div className="space-y-3">
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-700">
                          Destination Phone Template
                        </label>
                        <input
                          type="text"
                          value={String(selectedNode.config.phoneTemplate ?? '{{Phone}}')}
                          onChange={(e) =>
                            updateSelectedNode((n) => ({
                              ...n,
                              config: { ...n.config, phoneTemplate: e.target.value },
                            }))
                          }
                          placeholder="{{Phone}}"
                          className="w-full px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB] focus:bg-white"
                        />
                        <p className="text-[11px] text-slate-500">
                          Include country code digits (e.g., 919876543210). Calls use <span className="font-medium text-slate-700">{agent.name}</span>’s persona &amp; voice.
                        </p>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-700">
                            TeleCMI Region
                          </label>
                          <select
                            value={String(selectedNode.config.region ?? 'ind')}
                            onChange={(e) =>
                              updateSelectedNode((n) => ({
                                ...n,
                                config: { ...n.config, region: e.target.value },
                              }))
                            }
                            className="w-full px-2.5 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md"
                          >
                            <option value="ind">India (ind)</option>
                            <option value="global">Global</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-700">
                            Audio Rate
                          </label>
                          <select
                            value={String(selectedNode.config.voiceQuality ?? '16000')}
                            onChange={(e) =>
                              updateSelectedNode((n) => ({
                                ...n,
                                config: { ...n.config, voiceQuality: e.target.value },
                              }))
                            }
                            className="w-full px-2.5 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md"
                          >
                            <option value="16000">16 kHz HD</option>
                            <option value="8000">8 kHz Standard</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  )}

                  {selectedNode.type === 'save_lead' && (
                    <div className="space-y-2.5">
                      {(
                        [
                          ['customerName', 'Customer Name', '{{Customer Name}}'],
                          ['phoneNumber', 'Phone Number', '{{Phone}}'],
                          ['eventType', 'Event / Enquiry Type', '{{Event Type}}'],
                          ['pipelineStage', 'Pipeline Stage', 'Contacted'],
                          ['summary', 'Summary Note', '{{Summary}}'],
                        ] as const
                      ).map(([key, label, ph]) => (
                        <div key={key} className="space-y-1">
                          <label className="block text-xs font-medium text-slate-700">
                            {label}
                          </label>
                          <input
                            type="text"
                            value={String(selectedNode.config[key] ?? '')}
                            onChange={(e) =>
                              updateSelectedNode((n) => ({
                                ...n,
                                config: { ...n.config, [key]: e.target.value },
                              }))
                            }
                            placeholder={ph}
                            className="w-full px-3 py-1.5 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB] focus:bg-white"
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  {selectedNode.type === 'sheets_append' && (
                    <div className="space-y-2.5">
                      <label className="block text-xs font-medium text-slate-700">
                        Row Columns Template (comma-separated)
                      </label>
                      <textarea
                        rows={4}
                        value={String(selectedNode.config.columnsTemplate ?? '')}
                        onChange={(e) =>
                          updateSelectedNode((n) => ({
                            ...n,
                            config: { ...n.config, columnsTemplate: e.target.value },
                          }))
                        }
                        placeholder="{{now}}, {{customerName}}, {{phoneNumber}}, {{summary}}"
                        className="w-full px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB] focus:bg-white"
                      />
                      <div className="space-y-1">
                        <div className="text-[11px] text-slate-500">
                          Click to insert variable:
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {availableTokens.slice(0, 12).map((token) => (
                            <button
                              key={token}
                              type="button"
                              onClick={() =>
                                updateSelectedNode((n) => {
                                  const cur = String(n.config.columnsTemplate ?? '').trim();
                                  const next = cur
                                    ? `${cur}, {{${token}}}`
                                    : `{{${token}}}`;
                                  return {
                                    ...n,
                                    config: { ...n.config, columnsTemplate: next },
                                  };
                                })
                              }
                              className="px-1.5 py-0.5 text-[11px] font-mono rounded border border-slate-200 bg-slate-50 text-slate-700 hover:border-[#2563EB] hover:text-[#2563EB]"
                            >
                              {`{{${token}}}`}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {selectedNode.type === 'sheets_update' && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-medium text-slate-700">
                          Columns to Update on Matched Row
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const pairs = parseUpdatesRecord(
                              selectedNode.config.updatesJson
                            );
                            pairs.push({ key: 'Call Status', value: 'Completed' });
                            const obj: Record<string, string> = {};
                            for (const p of pairs) {
                              if (p.key.trim()) obj[p.key.trim()] = p.value;
                            }
                            updateSelectedNode((n) => ({
                              ...n,
                              config: { ...n.config, updatesJson: JSON.stringify(obj) },
                            }));
                          }}
                          className="text-xs text-[#2563EB] hover:underline inline-flex items-center gap-0.5"
                        >
                          <Plus className="w-3 h-3" />
                          Add Column
                        </button>
                      </div>

                      <div className="space-y-2">
                        {parseUpdatesRecord(selectedNode.config.updatesJson).map(
                          (entry, idx, list) => (
                            <div key={idx} className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={entry.key}
                                onChange={(e) => {
                                  const nextList = list.map((it, i) =>
                                    i === idx ? { ...it, key: e.target.value } : it
                                  );
                                  const obj: Record<string, string> = {};
                                  for (const p of nextList) {
                                    if (p.key.trim()) obj[p.key.trim()] = p.value;
                                  }
                                  updateSelectedNode((n) => ({
                                    ...n,
                                    config: {
                                      ...n.config,
                                      updatesJson: JSON.stringify(obj),
                                    },
                                  }));
                                }}
                                placeholder="Column Header"
                                className="w-1/2 px-2.5 py-1.5 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md"
                              />
                              <input
                                type="text"
                                value={entry.value}
                                onChange={(e) => {
                                  const nextList = list.map((it, i) =>
                                    i === idx ? { ...it, value: e.target.value } : it
                                  );
                                  const obj: Record<string, string> = {};
                                  for (const p of nextList) {
                                    if (p.key.trim()) obj[p.key.trim()] = p.value;
                                  }
                                  updateSelectedNode((n) => ({
                                    ...n,
                                    config: {
                                      ...n.config,
                                      updatesJson: JSON.stringify(obj),
                                    },
                                  }));
                                }}
                                placeholder="New Value / {{now}}"
                                className="w-1/2 px-2.5 py-1.5 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-md"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const nextList = list.filter((_, i) => i !== idx);
                                  const obj: Record<string, string> = {};
                                  for (const p of nextList) {
                                    if (p.key.trim()) obj[p.key.trim()] = p.value;
                                  }
                                  updateSelectedNode((n) => ({
                                    ...n,
                                    config: {
                                      ...n.config,
                                      updatesJson: JSON.stringify(obj),
                                    },
                                  }));
                                }}
                                className="p-1 text-slate-400 hover:text-red-600"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )
                        )}
                      </div>
                    </div>
                  )}

                  {selectedNode.type === 'delay' && (
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-slate-700">
                        Wait Duration Between Items (seconds, max 30)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={30}
                        value={Number(selectedNode.config.seconds ?? 3)}
                        onChange={(e) =>
                          updateSelectedNode((n) => ({
                            ...n,
                            config: {
                              ...n.config,
                              seconds: Math.max(0, Math.min(30, Number(e.target.value) || 0)),
                            },
                          }))
                        }
                        className="w-28 px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-md"
                      />
                    </div>
                  )}

                  {selectedNode.type === 'zoho_read' && (
                    <div className="space-y-3">
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-700">
                          Zoho CRM Module
                        </label>
                        <select
                          value={String(selectedNode.config.moduleName ?? 'Leads')}
                          onChange={(e) =>
                            updateSelectedNode((n) => ({
                              ...n,
                              config: { ...n.config, moduleName: e.target.value },
                            }))
                          }
                          className="w-full px-2.5 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md"
                        >
                          <option value="Leads">Leads</option>
                          <option value="Contacts">Contacts</option>
                          <option value="Deals">Deals</option>
                          <option value="Accounts">Accounts</option>
                        </select>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-700">
                            Filter Field (optional)
                          </label>
                          <input
                            type="text"
                            value={String(selectedNode.config.filterField ?? '')}
                            onChange={(e) =>
                              updateSelectedNode((n) => ({
                                ...n,
                                config: { ...n.config, filterField: e.target.value },
                              }))
                            }
                            placeholder="Lead_Status"
                            className="w-full px-2.5 py-1.5 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-700">
                            Match Value
                          </label>
                          <input
                            type="text"
                            value={String(selectedNode.config.filterValue ?? '')}
                            onChange={(e) =>
                              updateSelectedNode((n) => ({
                                ...n,
                                config: { ...n.config, filterValue: e.target.value },
                              }))
                            }
                            placeholder="Not Contacted"
                            className="w-full px-2.5 py-1.5 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md"
                          />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-700">
                          Max Records (1–25)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={25}
                          value={Number(selectedNode.config.limit ?? 10)}
                          onChange={(e) =>
                            updateSelectedNode((n) => ({
                              ...n,
                              config: {
                                ...n.config,
                                limit: Math.max(1, Math.min(25, Number(e.target.value) || 1)),
                              },
                            }))
                          }
                          className="w-28 px-3 py-1.5 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-md"
                        />
                      </div>
                    </div>
                  )}

                  {selectedNode.type === 'zoho_upsert' && (
                    <div className="space-y-3">
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-700">
                          Zoho CRM Module
                        </label>
                        <select
                          value={String(selectedNode.config.moduleName ?? 'Leads')}
                          onChange={(e) =>
                            updateSelectedNode((n) => ({
                              ...n,
                              config: { ...n.config, moduleName: e.target.value },
                            }))
                          }
                          className="w-full px-2.5 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md"
                        >
                          <option value="Leads">Leads</option>
                          <option value="Contacts">Contacts</option>
                          <option value="Deals">Deals</option>
                          <option value="Accounts">Accounts</option>
                        </select>
                      </div>
                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedNode.config.updateMatchedRecord !== false}
                          onChange={(e) =>
                            updateSelectedNode((n) => ({
                              ...n,
                              config: { ...n.config, updateMatchedRecord: e.target.checked },
                            }))
                          }
                          className="rounded border-slate-300 text-[#2563EB]"
                        />
                        Update matched Zoho record if read earlier (otherwise create new)
                      </label>
                      <KeyValueJsonEditor
                        label="Zoho Field Mapping (API Field → Value / {{Token}})"
                        jsonValue={selectedNode.config.fieldsJson}
                        defaultKey="Lead_Status"
                        defaultVal="Contacted"
                        onChange={(nextJson) =>
                          updateSelectedNode((n) => ({
                            ...n,
                            config: { ...n.config, fieldsJson: nextJson },
                          }))
                        }
                      />
                    </div>
                  )}

                  {(selectedNode.type === 'db_read' ||
                    selectedNode.type === 'db_insert' ||
                    selectedNode.type === 'db_update') && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-700">
                            Engine
                          </label>
                          <select
                            value={String(selectedNode.config.engine ?? 'sqlite')}
                            onChange={(e) =>
                              updateSelectedNode((n) => ({
                                ...n,
                                config: { ...n.config, engine: e.target.value },
                              }))
                            }
                            className="w-full px-2.5 py-1.5 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md"
                          >
                            <option value="sqlite">SQLite</option>
                            <option value="mysql">MySQL</option>
                            <option value="mssql">MSSQL</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-700">
                            Table Name
                          </label>
                          <input
                            type="text"
                            value={String(selectedNode.config.table ?? 'agent_enquiries')}
                            onChange={(e) =>
                              updateSelectedNode((n) => ({
                                ...n,
                                config: { ...n.config, table: e.target.value },
                              }))
                            }
                            placeholder="agent_enquiries"
                            className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-md"
                          />
                        </div>
                      </div>

                      {selectedNode.type === 'db_read' && (
                        <>
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <label className="block text-xs font-medium text-slate-700">
                                Filter Column
                              </label>
                              <input
                                type="text"
                                value={String(selectedNode.config.filterColumn ?? '')}
                                onChange={(e) =>
                                  updateSelectedNode((n) => ({
                                    ...n,
                                    config: { ...n.config, filterColumn: e.target.value },
                                  }))
                                }
                                placeholder="call_status"
                                className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-md"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="block text-xs font-medium text-slate-700">
                                Match Value
                              </label>
                              <input
                                type="text"
                                value={String(selectedNode.config.filterValue ?? '')}
                                onChange={(e) =>
                                  updateSelectedNode((n) => ({
                                    ...n,
                                    config: { ...n.config, filterValue: e.target.value },
                                  }))
                                }
                                placeholder="Pending"
                                className="w-full px-2.5 py-1.5 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md"
                              />
                            </div>
                          </div>
                          <div className="space-y-1">
                            <label className="block text-xs font-medium text-slate-700">
                              Max Rows (1–25)
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={25}
                              value={Number(selectedNode.config.limit ?? 10)}
                              onChange={(e) =>
                                updateSelectedNode((n) => ({
                                  ...n,
                                  config: {
                                    ...n.config,
                                    limit: Math.max(
                                      1,
                                      Math.min(25, Number(e.target.value) || 1)
                                    ),
                                  },
                                }))
                              }
                              className="w-28 px-3 py-1.5 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-md"
                            />
                          </div>
                        </>
                      )}

                      {selectedNode.type === 'db_insert' && (
                        <KeyValueJsonEditor
                          label="Column Values to Insert"
                          jsonValue={selectedNode.config.valuesJson}
                          defaultKey="customer_name"
                          defaultVal="{{Customer Name}}"
                          onChange={(nextJson) =>
                            updateSelectedNode((n) => ({
                              ...n,
                              config: { ...n.config, valuesJson: nextJson },
                            }))
                          }
                        />
                      )}

                      {selectedNode.type === 'db_update' && (
                        <KeyValueJsonEditor
                          label="Column Values to Update on Matched Row"
                          jsonValue={selectedNode.config.updatesJson}
                          defaultKey="call_status"
                          defaultVal="Dialed"
                          onChange={(nextJson) =>
                            updateSelectedNode((n) => ({
                              ...n,
                              config: { ...n.config, updatesJson: nextJson },
                            }))
                          }
                        />
                      )}
                    </div>
                  )}

                  {(selectedNode.type === 'meta_leads_read' ||
                    selectedNode.type === 'google_leads_read') && (
                    <div className="space-y-3">
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-700">
                          Filter by Form ID (optional)
                        </label>
                        <input
                          type="text"
                          value={String(selectedNode.config.formId ?? '')}
                          onChange={(e) =>
                            updateSelectedNode((n) => ({
                              ...n,
                              config: { ...n.config, formId: e.target.value },
                            }))
                          }
                          placeholder="Leave blank for all forms"
                          className="w-full px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-md"
                        />
                      </div>
                      <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedNode.config.onlyPending !== false}
                          onChange={(e) =>
                            updateSelectedNode((n) => ({
                              ...n,
                              config: { ...n.config, onlyPending: e.target.checked },
                            }))
                          }
                          className="rounded border-slate-300 text-[#2563EB]"
                        />
                        Only process Pending (uncalled) leads
                      </label>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-700">
                          Max Leads Per Run (1–25)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={25}
                          value={Number(selectedNode.config.limit ?? 10)}
                          onChange={(e) =>
                            updateSelectedNode((n) => ({
                              ...n,
                              config: {
                                ...n.config,
                                limit: Math.max(1, Math.min(25, Number(e.target.value) || 1)),
                              },
                            }))
                          }
                          className="w-28 px-3 py-1.5 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-md"
                        />
                      </div>
                    </div>
                  )}

                  {selectedNode.type === 'http_webhook' && (
                    <div className="space-y-1.5">
                      <label className="block text-xs font-medium text-slate-700">
                        Public HTTPS Endpoint URL
                      </label>
                      <input
                        type="url"
                        value={String(selectedNode.config.url ?? '')}
                        onChange={(e) =>
                          updateSelectedNode((n) => ({
                            ...n,
                            config: { ...n.config, url: e.target.value },
                          }))
                        }
                        placeholder="https://your-crm.example.com/hooks/leads"
                        className="w-full px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB] focus:bg-white"
                      />
                      <p className="text-[11px] text-slate-500">
                        Posts JSON payload with workflow, agent, and row data. Only public HTTPS URLs are permitted.
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MANDATORY CONFIRMATION MODAL: Create New Google Sheet */}
      {showCreateSheetModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-[#16A34A]" />
                <h4 className="text-sm font-semibold text-slate-900">
                  Confirm New Google Sheet Creation
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateSheetModal(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              This will create a new Google Spreadsheet in your signed-in Google account ({googleUser?.email || 'connected account'}) and link it to <span className="font-medium text-slate-900">{agent.name}</span>’s workflow with pre-configured enquiry &amp; call columns.
            </p>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">
                  Spreadsheet Title
                </label>
                <input
                  type="text"
                  value={newSheetTitle}
                  onChange={(e) => setNewSheetTitle(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700">
                  Initial Tab Name
                </label>
                <input
                  type="text"
                  value={newSheetTabName}
                  onChange={(e) => setNewSheetTabName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={creatingSheet}
                onClick={() => setShowCreateSheetModal(false)}
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={creatingSheet}
                onClick={() => void handleConfirmCreateSheet()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md bg-[#16A34A] text-white hover:bg-[#15803D] disabled:opacity-50"
              >
                {creatingSheet && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Confirm &amp; Create Sheet
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MANDATORY CONFIRMATION MODAL: Execute Workflow */}
      {pendingRunRequest && pendingMutationSummary && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-lg w-full p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-[#2563EB]" />
                <h4 className="text-sm font-semibold text-slate-900">
                  Confirm Workflow Execution
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setPendingRunRequest(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-slate-600 space-y-1.5">
              <div>
                <span className="font-medium text-slate-900">Agent:</span> {agent.name}
              </div>
              <div>
                <span className="font-medium text-slate-900">Workflow:</span>{' '}
                {pendingRunRequest.workflow.name}
              </div>
              {pendingRunRequest.eventSummary && (
                <div>
                  <span className="font-medium text-slate-900">Trigger Data:</span>{' '}
                  {pendingRunRequest.eventSummary}
                </div>
              )}
              {pendingRunRequest.workflow.spreadsheetId && (
                <div>
                  <span className="font-medium text-slate-900">Google Sheet:</span>{' '}
                  {pendingRunRequest.workflow.spreadsheetTitle ||
                    pendingRunRequest.workflow.spreadsheetId}{' '}
                  ({pendingRunRequest.workflow.sheetName || 'selected tab'})
                </div>
              )}
            </div>

            <div className="rounded-lg bg-[#F8F9FA] border border-slate-200 p-3.5 space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Actions This Run Will Perform
              </div>
              <ul className="space-y-1 text-xs text-slate-700">
                {pendingMutationSummary.summaryLines.map((line, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="text-[#2563EB] font-bold">·</span>
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </div>

            {(pendingMutationSummary.mutatesSheets ||
              pendingMutationSummary.mutatesZoho ||
              pendingMutationSummary.mutatesDatabase ||
              pendingMutationSummary.placesTelecmiCalls) && (
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                This run will execute live external actions (
                {[
                  pendingMutationSummary.placesTelecmiCalls && 'TeleCMI outbound calls',
                  pendingMutationSummary.mutatesSheets && 'Google Sheets writes',
                  pendingMutationSummary.mutatesZoho && 'Zoho CRM writes',
                  pendingMutationSummary.mutatesDatabase && 'SQL Database writes',
                ]
                  .filter(Boolean)
                  .join(', ')}
                ). Review the actions above before confirming.
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setPendingRunRequest(null)}
                className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmExecuteWorkflow()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-md bg-[#2563EB] text-white hover:bg-[#1D4ED8]"
              >
                <Play className="w-3.5 h-3.5" />
                Confirm &amp; Run Now
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function KeyValueJsonEditor({
  label,
  jsonValue,
  defaultKey,
  defaultVal,
  onChange,
}: {
  label: string;
  jsonValue: unknown;
  defaultKey: string;
  defaultVal: string;
  onChange: (nextJson: string) => void;
}) {
  const entries = parseUpdatesRecord(jsonValue);

  const commit = (list: { key: string; value: string }[]) => {
    const obj: Record<string, string> = {};
    for (const item of list) {
      if (item.key.trim()) obj[item.key.trim()] = item.value;
    }
    onChange(JSON.stringify(obj));
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="text-xs font-medium text-slate-700">{label}</label>
        <button
          type="button"
          onClick={() => commit([...entries, { key: defaultKey, value: defaultVal }])}
          className="text-xs text-[#2563EB] hover:underline inline-flex items-center gap-0.5"
        >
          <Plus className="w-3 h-3" />
          Add Field
        </button>
      </div>
      <div className="space-y-1.5">
        {entries.map((entry, idx) => (
          <div key={idx} className="flex items-center gap-1.5">
            <input
              type="text"
              value={entry.key}
              onChange={(e) =>
                commit(
                  entries.map((it, i) =>
                    i === idx ? { ...it, key: e.target.value } : it
                  )
                )
              }
              placeholder="Field / Column"
              className="w-1/2 px-2.5 py-1.5 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-md"
            />
            <input
              type="text"
              value={entry.value}
              onChange={(e) =>
                commit(
                  entries.map((it, i) =>
                    i === idx ? { ...it, value: e.target.value } : it
                  )
                )
              }
              placeholder="Value / {{Token}}"
              className="w-1/2 px-2.5 py-1.5 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-md"
            />
            <button
              type="button"
              onClick={() => commit(entries.filter((_, i) => i !== idx))}
              className="p-1 text-slate-400 hover:text-red-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
