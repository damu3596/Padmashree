import {
  AgentAutomationWorkflow,
  AutomationNode,
  AutomationRunLog,
  AutomationStepLog,
  ConditionOperator,
  DatabaseEngineType,
  SourceLeadInboxItem,
  VoiceAgent,
} from '../types/agent';
import {
  appendSheetRow,
  interpolateTemplate,
  readSheetRows,
  SheetRowRecord,
  updateSheetCellByHeader,
} from './googleSheetsApi';

export interface WorkflowExecutionOptions {
  workflow: AgentAutomationWorkflow;
  agent: VoiceAgent;
  accessToken: string | null;
  triggeredBy: 'manual' | 'lead_captured' | 'call_completed';
  initialContext?: Record<string, string>;
  onNodeProgress?: (
    nodeId: string,
    status: 'running' | 'success' | 'skipped' | 'failed'
  ) => void;
}

export interface WorkflowMutationSummary {
  mutatesSheets: boolean;
  mutatesZoho: boolean;
  mutatesDatabase: boolean;
  placesTelecmiCalls: boolean;
  callsExternalWebhooks: boolean;
  writesLocalCrm: boolean;
  summaryLines: string[];
}

export function analyzeWorkflowMutations(
  workflow: AgentAutomationWorkflow
): WorkflowMutationSummary {
  const activeNodes = workflow.nodes.filter((n) => n.enabled);
  const mutatesSheets = activeNodes.some(
    (n) => n.type === 'sheets_append' || n.type === 'sheets_update'
  );
  const mutatesZoho = activeNodes.some((n) => n.type === 'zoho_upsert');
  const mutatesDatabase = activeNodes.some(
    (n) => n.type === 'db_insert' || n.type === 'db_update'
  );
  const placesTelecmiCalls = activeNodes.some((n) => n.type === 'telecmi_call');
  const callsExternalWebhooks = activeNodes.some((n) => n.type === 'http_webhook');
  const writesLocalCrm = activeNodes.some((n) => n.type === 'save_lead');

  const summaryLines: string[] = [];
  const sheetLabel = workflow.spreadsheetTitle
    ? `"${workflow.spreadsheetTitle}" (${workflow.sheetName || 'selected tab'})`
    : 'your connected Google Sheet';
  const zohoMod = workflow.sourceConfig?.zohoModule || 'Leads';
  const dbEngine = (workflow.sourceConfig?.dbEngine || 'sqlite').toUpperCase();
  const dbTable = workflow.sourceConfig?.dbTable || 'agent_enquiries';

  for (const node of activeNodes) {
    switch (node.type) {
      case 'sheets_read':
        summaryLines.push(`Read rows from ${sheetLabel}`);
        break;
      case 'sheets_append':
        summaryLines.push(`Append new row(s) into ${sheetLabel}`);
        break;
      case 'sheets_update':
        summaryLines.push(`Update existing row cells in ${sheetLabel}`);
        break;
      case 'zoho_read':
        summaryLines.push(
          `Read records from Zoho CRM module "${String(node.config.moduleName || zohoMod)}"`
        );
        break;
      case 'zoho_upsert':
        summaryLines.push(
          `Create or update record(s) in Zoho CRM module "${String(node.config.moduleName || zohoMod)}"`
        );
        break;
      case 'db_read':
        summaryLines.push(
          `Read rows from ${String(node.config.engine || dbEngine).toUpperCase()} table "${String(
            node.config.table || dbTable
          )}"`
        );
        break;
      case 'db_insert':
        summaryLines.push(
          `Insert new row(s) into ${String(node.config.engine || dbEngine).toUpperCase()} table "${String(
            node.config.table || dbTable
          )}"`
        );
        break;
      case 'db_update':
        summaryLines.push(
          `Update matched row(s) in ${String(node.config.engine || dbEngine).toUpperCase()} table "${String(
            node.config.table || dbTable
          )}"`
        );
        break;
      case 'meta_leads_read':
        summaryLines.push(`Read pending Meta Lead Ads submissions for ${workflow.name}`);
        break;
      case 'google_leads_read':
        summaryLines.push(`Read pending Google Ads Lead Form submissions for ${workflow.name}`);
        break;
      case 'telecmi_call':
        summaryLines.push(`Place real outbound TeleCMI phone call(s) using this agent`);
        break;
      case 'save_lead':
        summaryLines.push(`Save or update lead record(s) in Leads & Enquiries`);
        break;
      case 'http_webhook':
        summaryLines.push(
          `Send HTTPS POST payload to ${String(node.config.url || 'configured URL')}`
        );
        break;
      default:
        break;
    }
  }

  return {
    mutatesSheets,
    mutatesZoho,
    mutatesDatabase,
    placesTelecmiCalls,
    callsExternalWebhooks,
    writesLocalCrm,
    summaryLines,
  };
}

function evaluateCondition(
  actualRaw: string,
  operator: ConditionOperator,
  expectedRaw: string
): boolean {
  const actual = actualRaw.trim();
  const expected = expectedRaw.trim();
  switch (operator) {
    case 'is_not_empty':
      return actual.length > 0;
    case 'is_empty':
      return actual.length === 0;
    case 'equals':
      return actual.toLowerCase() === expected.toLowerCase();
    case 'not_equals':
      return actual.toLowerCase() !== expected.toLowerCase();
    case 'contains':
      return actual.toLowerCase().includes(expected.toLowerCase());
    case 'gte': {
      const a = Number(actual.replace(/[^\d.-]/g, ''));
      const b = Number(expected.replace(/[^\d.-]/g, ''));
      return Number.isFinite(a) && Number.isFinite(b) && a >= b;
    }
    case 'lte': {
      const a = Number(actual.replace(/[^\d.-]/g, ''));
      const b = Number(expected.replace(/[^\d.-]/g, ''));
      return Number.isFinite(a) && Number.isFinite(b) && a <= b;
    }
    default:
      return true;
  }
}

function lookupFieldCaseInsensitive(
  ctx: Record<string, string>,
  fieldName: string
): string {
  if (!fieldName) return '';
  if (ctx[fieldName] !== undefined) return ctx[fieldName];
  const target = fieldName.trim().toLowerCase();
  for (const [k, v] of Object.entries(ctx)) {
    if (k.trim().toLowerCase() === target) return v;
  }
  return '';
}

function splitCsvTemplateRow(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseJsonMapInterpolated(
  rawJson: unknown,
  context: Record<string, string>
): Record<string, string> {
  const parsed = JSON.parse(String(rawJson ?? '{}'));
  const out: Record<string, string> = {};
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    for (const [k, v] of Object.entries(parsed)) {
      out[k] = interpolateTemplate(String(v ?? ''), context);
    }
  }
  return out;
}

const SOURCE_READ_TYPES = new Set([
  'sheets_read',
  'zoho_read',
  'db_read',
  'meta_leads_read',
  'google_leads_read',
]);

export async function executeAgentWorkflow(
  options: WorkflowExecutionOptions
): Promise<AutomationRunLog> {
  const { workflow, agent, accessToken, triggeredBy, initialContext, onNodeProgress } =
    options;
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  const stepLogs: AutomationStepLog[] = [];

  const activeNodes = workflow.nodes.filter((n) => n.enabled);
  const needsSheets = activeNodes.some(
    (n) =>
      n.type === 'sheets_read' ||
      n.type === 'sheets_append' ||
      n.type === 'sheets_update'
  );

  if (needsSheets) {
    if (!accessToken) {
      throw new Error(
        'Sign in with Google Sheets first before running a workflow that accesses a spreadsheet.'
      );
    }
    if (!workflow.spreadsheetId || !workflow.sheetName) {
      throw new Error(
        'Connect a Google Sheet and select a sheet tab for this workflow first.'
      );
    }
  }

  interface ExecutionItem {
    context: Record<string, string>;
    rowNumber?: number;
    dbRowId?: string;
    dbPrimaryKey?: string;
    zohoRecordId?: string;
    inboxLeadId?: string;
  }

  let sheetHeaders: string[] = [];
  let items: ExecutionItem[] = [
    {
      context: {
        now: new Date().toLocaleString(),
        isoNow: new Date().toISOString(),
        agentName: agent.name,
        agentId: agent.id,
        ...(initialContext ?? {}),
      },
    },
  ];

  let anyFailed = false;
  let anySucceeded = false;

  const firstReadIdx = activeNodes.findIndex((n) => SOURCE_READ_TYPES.has(n.type));
  let postReadNodes: AutomationNode[] = activeNodes;

  // Hydrate batch items from whichever source read node is first in the flow
  if (firstReadIdx >= 0) {
    const readNode = activeNodes[firstReadIdx];
    const nodeStart = Date.now();
    onNodeProgress?.(readNode.id, 'running');

    try {
      if (readNode.type === 'sheets_read') {
        const readRes = await readSheetRows(
          workflow.spreadsheetId,
          workflow.sheetName,
          accessToken!
        );
        sheetHeaders = readRes.headers;

        const filterCol = String(readNode.config.filterColumn ?? '').trim();
        const filterVal = String(readNode.config.filterValue ?? '').trim().toLowerCase();
        const includeEmpty = Boolean(readNode.config.includeEmptyFilter);
        const limit = Math.max(1, Math.min(25, Number(readNode.config.limit ?? 5) || 5));

        let matchedRows: SheetRowRecord[] = readRes.rows;
        if (filterCol && filterVal) {
          matchedRows = readRes.rows.filter((r) => {
            const cell = lookupFieldCaseInsensitive(r.values, filterCol).trim().toLowerCase();
            if (includeEmpty && cell === '') return true;
            return cell === filterVal;
          });
        }

        matchedRows = matchedRows.slice(0, limit);
        items = matchedRows.map((row) => ({
          rowNumber: row.rowNumber,
          context: {
            now: new Date().toLocaleString(),
            isoNow: new Date().toISOString(),
            agentName: agent.name,
            agentId: agent.id,
            rowNumber: String(row.rowNumber),
            ...row.values,
          },
        }));

        stepLogs.push({
          nodeId: readNode.id,
          nodeTitle: readNode.title,
          nodeType: readNode.type,
          status: items.length > 0 ? 'success' : 'skipped',
          detail:
            items.length > 0
              ? `Loaded ${items.length} matching row(s) from Google Sheet "${workflow.sheetName}".`
              : `No rows matched filter in Google Sheet "${workflow.sheetName}".`,
          durationMs: Date.now() - nodeStart,
        });
      } else if (readNode.type === 'zoho_read') {
        const moduleName =
          String(readNode.config.moduleName || workflow.sourceConfig?.zohoModule || 'Leads');
        const res = await fetch('/api/sources/zoho/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            agentId: agent.id,
            moduleName,
            filterField: String(readNode.config.filterField ?? ''),
            filterValue: String(readNode.config.filterValue ?? ''),
            limit: Number(readNode.config.limit ?? 10) || 10,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Could not read Zoho CRM records.');
        }
        const rows = Array.isArray(data.rows)
          ? (data.rows as { rowId: string; values: Record<string, string> }[])
          : [];
        items = rows.map((row) => ({
          zohoRecordId: row.rowId,
          context: {
            now: new Date().toLocaleString(),
            isoNow: new Date().toISOString(),
            agentName: agent.name,
            agentId: agent.id,
            zohoRecordId: row.rowId,
            ...row.values,
          },
        }));
        stepLogs.push({
          nodeId: readNode.id,
          nodeTitle: readNode.title,
          nodeType: readNode.type,
          status: items.length > 0 ? 'success' : 'skipped',
          detail:
            items.length > 0
              ? `Loaded ${items.length} record(s) from Zoho CRM (${moduleName}).`
              : `No matching records found in Zoho CRM (${moduleName}).`,
          durationMs: Date.now() - nodeStart,
        });
      } else if (readNode.type === 'db_read') {
        const engine = (String(
          readNode.config.engine || workflow.sourceConfig?.dbEngine || 'sqlite'
        ) as DatabaseEngineType);
        const table = String(
          readNode.config.table || workflow.sourceConfig?.dbTable || 'agent_enquiries'
        );
        const res = await fetch('/api/sources/database/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            engine,
            table,
            filterColumn: String(readNode.config.filterColumn ?? ''),
            filterValue: String(readNode.config.filterValue ?? ''),
            limit: Number(readNode.config.limit ?? 10) || 10,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Could not read database rows.');
        }
        const rows = Array.isArray(data.rows)
          ? (data.rows as { rowId: string; values: Record<string, string> }[])
          : [];
        const pk = String(data.primaryKey || workflow.sourceConfig?.dbPrimaryKey || 'id');
        items = rows.map((row) => ({
          dbRowId: row.rowId,
          dbPrimaryKey: pk,
          context: {
            now: new Date().toLocaleString(),
            isoNow: new Date().toISOString(),
            agentName: agent.name,
            agentId: agent.id,
            rowId: row.rowId,
            ...row.values,
          },
        }));
        stepLogs.push({
          nodeId: readNode.id,
          nodeTitle: readNode.title,
          nodeType: readNode.type,
          status: items.length > 0 ? 'success' : 'skipped',
          detail:
            items.length > 0
              ? `Loaded ${items.length} row(s) from ${engine.toUpperCase()} table "${table}".`
              : `No matching rows found in ${engine.toUpperCase()} table "${table}".`,
          durationMs: Date.now() - nodeStart,
        });
      } else if (
        readNode.type === 'meta_leads_read' ||
        readNode.type === 'google_leads_read'
      ) {
        const source =
          readNode.type === 'meta_leads_read' ? 'meta_lead_form' : 'google_lead_form';
        const formId =
          String(
            readNode.config.formId ||
              (source === 'meta_lead_form'
                ? workflow.sourceConfig?.metaFormId
                : workflow.sourceConfig?.googleFormId) ||
              ''
          ).trim();
        const onlyPending = readNode.config.onlyPending !== false;
        const limit = Math.max(1, Math.min(25, Number(readNode.config.limit ?? 10) || 10));

        const params = new URLSearchParams({
          source,
          onlyPending: String(onlyPending),
          limit: String(limit),
        });
        if (formId) params.set('formId', formId);

        const res = await fetch(
          `/api/agents/${encodeURIComponent(agent.id)}/sources/inbox?${params.toString()}`
        );
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Could not load lead form inbox.');
        }
        const leads = Array.isArray(data.items)
          ? (data.items as SourceLeadInboxItem[])
          : [];
        items = leads.map((lead) => ({
          inboxLeadId: lead.id,
          context: {
            now: new Date().toLocaleString(),
            isoNow: new Date().toISOString(),
            agentName: agent.name,
            agentId: agent.id,
            externalLeadId: lead.externalLeadId,
            formId: lead.formId,
            campaignName: lead.campaignName,
            adName: lead.adName,
            customerName: lead.fullName,
            'Customer Name': lead.fullName,
            phoneNumber: lead.phoneNumber,
            Phone: lead.phoneNumber,
            email: lead.email,
            Email: lead.email,
            location: lead.city,
            City: lead.city,
            ...lead.fields,
          },
        }));
        const label =
          source === 'meta_lead_form' ? 'Meta Lead Form' : 'Google Ads Lead Form';
        stepLogs.push({
          nodeId: readNode.id,
          nodeTitle: readNode.title,
          nodeType: readNode.type,
          status: items.length > 0 ? 'success' : 'skipped',
          detail:
            items.length > 0
              ? `Loaded ${items.length} lead(s) from ${label} inbox.`
              : `No ${onlyPending ? 'pending ' : ''}leads in ${label} inbox.`,
          durationMs: Date.now() - nodeStart,
        });
      }

      onNodeProgress?.(readNode.id, items.length > 0 ? 'success' : 'skipped');
      if (items.length > 0) anySucceeded = true;
    } catch (err) {
      anyFailed = true;
      const msg = err instanceof Error ? err.message : 'Failed to read source data.';
      stepLogs.push({
        nodeId: readNode.id,
        nodeTitle: readNode.title,
        nodeType: readNode.type,
        status: 'failed',
        detail: msg,
        durationMs: Date.now() - nodeStart,
      });
      onNodeProgress?.(readNode.id, 'failed');
      items = [];
    }

    postReadNodes = activeNodes.filter((_, idx) => idx !== firstReadIdx);
  }

  let processedItems = 0;
  const processedInboxIds: string[] = [];

  for (let itemIdx = 0; itemIdx < items.length; itemIdx++) {
    const item = items[itemIdx];
    let itemHalted = false;
    let itemFailed = false;
    processedItems += 1;

    for (const node of postReadNodes) {
      if (itemHalted) break;
      const nodeStart = Date.now();
      onNodeProgress?.(node.id, 'running');

      try {
        switch (node.type) {
          case 'condition': {
            const field = String(node.config.field ?? '');
            const op = (String(node.config.operator ?? 'is_not_empty') ||
              'is_not_empty') as ConditionOperator;
            const expected = String(node.config.value ?? '');
            const actual = lookupFieldCaseInsensitive(item.context, field);
            let passed = evaluateCondition(actual, op, expected);

            const secField = String(node.config.secondaryField ?? '').trim();
            if (passed && secField) {
              const secOp = (String(node.config.secondaryOperator ?? 'not_equals') ||
                'not_equals') as ConditionOperator;
              const secExpected = String(node.config.secondaryValue ?? '');
              const secActual = lookupFieldCaseInsensitive(item.context, secField);
              passed = evaluateCondition(secActual, secOp, secExpected);
            }

            if (!passed) {
              itemHalted = true;
              stepLogs.push({
                nodeId: node.id,
                nodeTitle: node.title,
                nodeType: node.type,
                status: 'skipped',
                detail: `Item #${itemIdx + 1} skipped (condition "${field}" ${op} "${expected}" was false).`,
                durationMs: Date.now() - nodeStart,
              });
              onNodeProgress?.(node.id, 'skipped');
            } else {
              anySucceeded = true;
              stepLogs.push({
                nodeId: node.id,
                nodeTitle: node.title,
                nodeType: node.type,
                status: 'success',
                detail: `Item #${itemIdx + 1} passed condition ("${field}" = "${actual || 'empty'}").`,
                durationMs: Date.now() - nodeStart,
              });
              onNodeProgress?.(node.id, 'success');
            }
            break;
          }

          case 'telecmi_call': {
            const rawPhone = interpolateTemplate(
              String(node.config.phoneTemplate ?? '{{Phone}}'),
              item.context
            );
            const digits = rawPhone.replace(/[^\d]/g, '');
            if (digits.length < 7) {
              throw new Error(
                `Item #${itemIdx + 1}: destination phone "${rawPhone}" is missing or invalid.`
              );
            }
            const region = node.config.region === 'global' ? 'global' : 'ind';
            const voiceQuality =
              String(node.config.voiceQuality) === '8000' ? '8000' : '16000';

            const res = await fetch('/api/telecmi/outbound', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                to: digits,
                region,
                voiceQuality,
                agent,
              }),
            });
            const data = await res.json();
            if (!res.ok) {
              throw new Error(
                data.error || `TeleCMI outbound call failed (HTTP ${res.status}).`
              );
            }
            item.context.telecmiRequestId = String(data.requestId ?? '');
            anySucceeded = true;
            stepLogs.push({
              nodeId: node.id,
              nodeTitle: node.title,
              nodeType: node.type,
              status: 'success',
              detail: `Dialed +${digits} as ${agent.name} (Request ${String(
                data.requestId ?? 'OK'
              )}).`,
              durationMs: Date.now() - nodeStart,
            });
            onNodeProgress?.(node.id, 'success');
            break;
          }

          case 'save_lead': {
            const customerName = interpolateTemplate(
              String(node.config.customerName ?? '{{Customer Name}}'),
              item.context
            );
            const phoneNumber = interpolateTemplate(
              String(node.config.phoneNumber ?? '{{Phone}}'),
              item.context
            );
            const summary = interpolateTemplate(
              String(node.config.summary ?? '{{Summary}}'),
              item.context
            );
            const pipelineStage = interpolateTemplate(
              String(node.config.pipelineStage ?? 'Contacted'),
              item.context
            );
            const res = await fetch('/api/leads', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                customerName: customerName || 'Automation Contact',
                phoneNumber,
                eventType: interpolateTemplate(
                  String(node.config.eventType ?? '{{Event Type}}'),
                  item.context
                ),
                pipelineStage: pipelineStage || 'Contacted',
                summary: summary || `Imported by ${workflow.name}`,
                agentId: agent.id,
                agentName: agent.name,
              }),
            });
            const data = await res.json();
            if (!res.ok) {
              throw new Error(data.error || 'Could not save lead.');
            }
            item.context.referenceCode = String(data.lead?.referenceCode ?? '');
            anySucceeded = true;
            stepLogs.push({
              nodeId: node.id,
              nodeTitle: node.title,
              nodeType: node.type,
              status: 'success',
              detail: `Saved lead ${String(
                data.lead?.referenceCode ?? ''
              )} (${customerName || phoneNumber}) to Leads & Enquiries.`,
              durationMs: Date.now() - nodeStart,
            });
            onNodeProgress?.(node.id, 'success');
            break;
          }

          case 'zoho_upsert': {
            const moduleName = String(
              node.config.moduleName || workflow.sourceConfig?.zohoModule || 'Leads'
            );
            const fields = parseJsonMapInterpolated(node.config.fieldsJson, item.context);
            const useMatchedId = node.config.updateMatchedRecord !== false;
            const recordId = useMatchedId ? item.zohoRecordId : undefined;
            const res = await fetch('/api/sources/zoho/upsert', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                agentId: agent.id,
                moduleName,
                recordId,
                fields,
              }),
            });
            const data = await res.json();
            if (!res.ok) {
              throw new Error(data.error || 'Zoho CRM upsert failed.');
            }
            item.context.zohoRecordId = String(data.id ?? '');
            anySucceeded = true;
            stepLogs.push({
              nodeId: node.id,
              nodeTitle: node.title,
              nodeType: node.type,
              status: 'success',
              detail: `${data.action === 'updated' ? 'Updated' : 'Created'} Zoho CRM ${moduleName} record (${data.id}).`,
              durationMs: Date.now() - nodeStart,
            });
            onNodeProgress?.(node.id, 'success');
            break;
          }

          case 'db_insert': {
            const engine = String(
              node.config.engine || workflow.sourceConfig?.dbEngine || 'sqlite'
            ) as DatabaseEngineType;
            const table = String(
              node.config.table || workflow.sourceConfig?.dbTable || 'agent_enquiries'
            );
            const values = parseJsonMapInterpolated(node.config.valuesJson, item.context);
            const res = await fetch('/api/sources/database/insert', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ engine, table, values }),
            });
            const data = await res.json();
            if (!res.ok) {
              throw new Error(data.error || 'Database insert failed.');
            }
            anySucceeded = true;
            stepLogs.push({
              nodeId: node.id,
              nodeTitle: node.title,
              nodeType: node.type,
              status: 'success',
              detail: `Inserted row into ${engine.toUpperCase()} table "${table}".`,
              durationMs: Date.now() - nodeStart,
            });
            onNodeProgress?.(node.id, 'success');
            break;
          }

          case 'db_update': {
            if (!item.dbRowId) {
              stepLogs.push({
                nodeId: node.id,
                nodeTitle: node.title,
                nodeType: node.type,
                status: 'skipped',
                detail: 'Skipped DB update because no database row was read earlier in this run.',
                durationMs: Date.now() - nodeStart,
              });
              onNodeProgress?.(node.id, 'skipped');
              break;
            }
            const engine = String(
              node.config.engine || workflow.sourceConfig?.dbEngine || 'sqlite'
            ) as DatabaseEngineType;
            const table = String(
              node.config.table || workflow.sourceConfig?.dbTable || 'agent_enquiries'
            );
            const updates = parseJsonMapInterpolated(node.config.updatesJson, item.context);
            const res = await fetch('/api/sources/database/update', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                engine,
                table,
                primaryKey: item.dbPrimaryKey || workflow.sourceConfig?.dbPrimaryKey,
                rowId: item.dbRowId,
                updates,
              }),
            });
            const data = await res.json();
            if (!res.ok) {
              throw new Error(data.error || 'Database update failed.');
            }
            anySucceeded = true;
            stepLogs.push({
              nodeId: node.id,
              nodeTitle: node.title,
              nodeType: node.type,
              status: 'success',
              detail: `Updated ${data.updatedRows ?? 1} row(s) in ${engine.toUpperCase()} table "${table}" (ID ${item.dbRowId}).`,
              durationMs: Date.now() - nodeStart,
            });
            onNodeProgress?.(node.id, 'success');
            break;
          }

          case 'sheets_append': {
            const template = String(
              node.config.columnsTemplate ??
                '{{now}}, {{customerName}}, {{phoneNumber}}, {{pipelineStage}}, {{summary}}'
            );
            const resolvedCols = splitCsvTemplateRow(template).map((cellTpl) =>
              interpolateTemplate(cellTpl, item.context)
            );
            const appended = await appendSheetRow(
              workflow.spreadsheetId,
              workflow.sheetName,
              resolvedCols,
              accessToken!
            );
            anySucceeded = true;
            stepLogs.push({
              nodeId: node.id,
              nodeTitle: node.title,
              nodeType: node.type,
              status: 'success',
              detail: `Appended row to ${appended.updatedRange}.`,
              durationMs: Date.now() - nodeStart,
            });
            onNodeProgress?.(node.id, 'success');
            break;
          }

          case 'sheets_update': {
            if (!item.rowNumber) {
              stepLogs.push({
                nodeId: node.id,
                nodeTitle: node.title,
                nodeType: node.type,
                status: 'skipped',
                detail:
                  'Skipped row update because no Google Sheet row was read earlier in this run.',
                durationMs: Date.now() - nodeStart,
              });
              onNodeProgress?.(node.id, 'skipped');
              break;
            }

            if (sheetHeaders.length === 0) {
              const metaRead = await readSheetRows(
                workflow.spreadsheetId,
                workflow.sheetName,
                accessToken!
              );
              sheetHeaders = metaRead.headers;
            }

            let rawUpdates: Record<string, string> = {};
            try {
              rawUpdates = parseJsonMapInterpolated(node.config.updatesJson, item.context);
            } catch {
              throw new Error('Update columns JSON is invalid.');
            }

            const upd = await updateSheetCellByHeader(
              workflow.spreadsheetId,
              workflow.sheetName,
              sheetHeaders,
              item.rowNumber,
              rawUpdates,
              accessToken!
            );
            anySucceeded = true;
            stepLogs.push({
              nodeId: node.id,
              nodeTitle: node.title,
              nodeType: node.type,
              status: upd.updatedCells > 0 ? 'success' : 'skipped',
              detail:
                upd.updatedCells > 0
                  ? `Updated ${upd.updatedCells} cell(s) on row ${item.rowNumber}.`
                  : `No matching header columns found in "${workflow.sheetName}" for row ${item.rowNumber}.`,
              durationMs: Date.now() - nodeStart,
            });
            onNodeProgress?.(node.id, upd.updatedCells > 0 ? 'success' : 'skipped');
            break;
          }

          case 'delay': {
            const seconds = Math.max(
              0,
              Math.min(30, Number(node.config.seconds ?? 2) || 0)
            );
            if (seconds > 0 && itemIdx < items.length - 1) {
              await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
            }
            anySucceeded = true;
            stepLogs.push({
              nodeId: node.id,
              nodeTitle: node.title,
              nodeType: node.type,
              status: 'success',
              detail:
                itemIdx < items.length - 1
                  ? `Waited ${seconds}s before next item.`
                  : `Delay step completed (last item in batch).`,
              durationMs: Date.now() - nodeStart,
            });
            onNodeProgress?.(node.id, 'success');
            break;
          }

          case 'http_webhook': {
            const url = String(node.config.url ?? '').trim();
            if (!url) {
              throw new Error('HTTP Webhook node has no HTTPS URL configured.');
            }
            const res = await fetch('/api/automations/http-step', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                url,
                payload: {
                  workflowId: workflow.id,
                  workflowName: workflow.name,
                  agentId: agent.id,
                  agentName: agent.name,
                  triggeredBy,
                  data: item.context,
                },
              }),
            });
            const data = await res.json();
            if (!res.ok || !data.ok) {
              throw new Error(
                data.error || data.message || `Webhook returned HTTP ${res.status}`
              );
            }
            anySucceeded = true;
            stepLogs.push({
              nodeId: node.id,
              nodeTitle: node.title,
              nodeType: node.type,
              status: 'success',
              detail: `Webhook delivered (HTTP ${data.status ?? 200}).`,
              durationMs: Date.now() - nodeStart,
            });
            onNodeProgress?.(node.id, 'success');
            break;
          }

          default:
            break;
        }
      } catch (err) {
        anyFailed = true;
        itemFailed = true;
        itemHalted = true;
        const msg = err instanceof Error ? err.message : 'Step execution failed.';
        stepLogs.push({
          nodeId: node.id,
          nodeTitle: node.title,
          nodeType: node.type,
          status: 'failed',
          detail: msg,
          durationMs: Date.now() - nodeStart,
        });
        onNodeProgress?.(node.id, 'failed');
      }
    }

    if (item.inboxLeadId && !itemFailed && !itemHalted) {
      processedInboxIds.push(item.inboxLeadId);
    }
  }

  // Mark successfully processed Meta / Google Lead Form inbox items as Processed
  if (processedInboxIds.length > 0) {
    try {
      await fetch(
        `/api/agents/${encodeURIComponent(agent.id)}/sources/inbox/mark`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: processedInboxIds, status: 'Processed' }),
        }
      );
    } catch {
      // non-fatal
    }
  }

  const finishedAtMs = Date.now();
  const status: AutomationRunLog['status'] = anyFailed
    ? anySucceeded
      ? 'partial'
      : 'failed'
    : anySucceeded
    ? 'success'
    : 'skipped';

  const runLogPayload: Omit<AutomationRunLog, 'id'> = {
    workflowId: workflow.id,
    workflowName: workflow.name,
    agentId: agent.id,
    triggeredBy,
    status,
    startedAt,
    finishedAt: new Date(finishedAtMs).toISOString(),
    durationMs: finishedAtMs - startedAtMs,
    itemsProcessed: processedItems,
    stepLogs,
  };

  try {
    const saveRes = await fetch(
      `/api/agents/${encodeURIComponent(agent.id)}/automations/${encodeURIComponent(
        workflow.id
      )}/runs`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(runLogPayload),
      }
    );
    if (saveRes.ok) {
      const saved = await saveRes.json();
      if (saved.run) {
        return saved.run as AutomationRunLog;
      }
    }
  } catch {
    // fallback to local log
  }

  return {
    id: `run_${Date.now()}`,
    ...runLogPayload,
  };
}
