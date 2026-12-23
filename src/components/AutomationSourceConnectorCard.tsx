import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  Check,
  Copy,
  Database,
  ExternalLink,
  FileSpreadsheet,
  FormInput,
  Loader2,
  LogOut,
  Megaphone,
  Plus,
  RefreshCw,
  Table2,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AgentAutomationWorkflow,
  AgentSourcesStatus,
  AutomationDataSourceType,
  DatabaseEngineType,
  SourceLeadInboxItem,
  VoiceAgent,
} from '../types/agent';
import type {
  GoogleSpreadsheetMetadata,
  SheetReadResult,
} from '../lib/googleSheetsApi';

interface DatabaseTableSchema {
  name: string;
  columns: string[];
  primaryKey: string;
}

interface AutomationSourceConnectorCardProps {
  agent: VoiceAgent;
  draft: AgentAutomationWorkflow;
  sourceStatus: AgentSourcesStatus | null;
  onRefreshSourceStatus: () => void;
  onUpdateDraft: (
    updater: (prev: AgentAutomationWorkflow) => AgentAutomationWorkflow
  ) => void;
  onDiscoveredColumns: (columns: string[]) => void;
  // Google Sheets props
  googleUser: User | null;
  googleAccessToken: string | null;
  signingInGoogle: boolean;
  onGoogleSignIn: () => void;
  onGoogleSignOut: () => void;
  sheetUrlInput: string;
  onChangeSheetUrlInput: (val: string) => void;
  sheetMeta: GoogleSpreadsheetMetadata | null;
  loadingSheetMeta: boolean;
  onLoadSheet: () => void;
  onOpenCreateSheetModal: () => void;
  sheetPreview: SheetReadResult | null;
  loadingSheetPreview: boolean;
  showSheetPreview: boolean;
  onToggleSheetPreview: () => void;
  onRefreshSheetPreview: (tabOverride?: string) => void;
}

const SOURCE_OPTIONS: {
  id: AutomationDataSourceType;
  label: string;
  sublabel: string;
  icon: typeof FileSpreadsheet;
}[] = [
  {
    id: 'google_sheets',
    label: 'Google Sheets',
    sublabel: 'Live Spreadsheet',
    icon: FileSpreadsheet,
  },
  {
    id: 'zoho_crm',
    label: 'Zoho CRM',
    sublabel: 'Leads & Contacts',
    icon: Briefcase,
  },
  {
    id: 'database',
    label: 'SQL Database',
    sublabel: 'MySQL · MSSQL · SQLite',
    icon: Database,
  },
  {
    id: 'meta_lead_form',
    label: 'Meta Lead Form',
    sublabel: 'Facebook & Instagram',
    icon: Megaphone,
  },
  {
    id: 'google_lead_form',
    label: 'Google Lead Form',
    sublabel: 'Google Ads Webhook',
    icon: FormInput,
  },
];

const ZOHO_MODULES = ['Leads', 'Contacts', 'Deals', 'Accounts'];

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    void navigator.clipboard?.writeText(value);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };
  return (
    <div className="space-y-1">
      <div className="text-[11px] font-medium text-slate-600">{label}</div>
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          readOnly
          value={value}
          className="flex-1 px-2.5 py-1.5 text-[11px] font-mono bg-[#F8F9FA] border border-slate-200 rounded-md text-slate-700 select-all"
        />
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 shrink-0"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-[#16A34A]" />
              Copied
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              Copy
            </>
          )}
        </button>
      </div>
    </div>
  );
}

export function AutomationSourceConnectorCard({
  agent,
  draft,
  sourceStatus,
  onRefreshSourceStatus,
  onUpdateDraft,
  onDiscoveredColumns,
  googleUser,
  googleAccessToken,
  signingInGoogle,
  onGoogleSignIn,
  onGoogleSignOut,
  sheetUrlInput,
  onChangeSheetUrlInput,
  sheetMeta,
  loadingSheetMeta,
  onLoadSheet,
  onOpenCreateSheetModal,
  sheetPreview,
  loadingSheetPreview,
  showSheetPreview,
  onToggleSheetPreview,
  onRefreshSheetPreview,
}: AutomationSourceConnectorCardProps) {
  const activeSource: AutomationDataSourceType = draft.sourceType || 'google_sheets';
  const cfg = draft.sourceConfig ?? {};

  // Shared preview / error state for Zoho, Database, Meta, Google Lead Forms
  const [connectorError, setConnectorError] = useState<string | null>(null);
  const [connectorNotice, setConnectorNotice] = useState<string | null>(null);

  // Zoho state
  const [connectingZoho, setConnectingZoho] = useState(false);
  const [loadingZohoPreview, setLoadingZohoPreview] = useState(false);
  const [zohoPreview, setZohoPreview] = useState<{
    headers: string[];
    rows: { rowId: string; values: Record<string, string> }[];
  } | null>(null);

  // Database state
  const dbEngine: DatabaseEngineType = cfg.dbEngine || 'sqlite';
  const [dbTables, setDbTables] = useState<DatabaseTableSchema[]>([]);
  const [loadingDbTables, setLoadingDbTables] = useState(false);
  const [loadingDbRows, setLoadingDbRows] = useState(false);
  const [seedingSqlite, setSeedingSqlite] = useState(false);
  const [dbPreview, setDbPreview] = useState<{
    headers: string[];
    rows: { rowId: string; values: Record<string, string> }[];
  } | null>(null);

  // Meta / Google Lead Form inbox state
  const [inboxItems, setInboxItems] = useState<SourceLeadInboxItem[]>([]);
  const [loadingInbox, setLoadingInbox] = useState(false);
  const [syncingMeta, setSyncingMeta] = useState(false);

  // Listen for Zoho OAuth popup postMessage
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const origin = event.origin;
      if (
        !origin.endsWith('.run.app') &&
        !origin.includes('localhost') &&
        origin !== window.location.origin
      ) {
        return;
      }
      if (
        event.data?.type === 'ZOHO_OAUTH_SUCCESS' &&
        event.data?.agentId === agent.id
      ) {
        setConnectingZoho(false);
        setConnectorError(null);
        setConnectorNotice('Zoho CRM connected for ' + agent.name);
        onRefreshSourceStatus();
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [agent.id, agent.name, onRefreshSourceStatus]);

  const loadDbTables = useCallback(
    async (engine: DatabaseEngineType) => {
      setLoadingDbTables(true);
      setConnectorError(null);
      try {
        const res = await fetch(
          `/api/sources/database/tables?engine=${encodeURIComponent(engine)}`
        );
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Could not inspect database tables.');
        }
        const tables = Array.isArray(data.tables)
          ? (data.tables as DatabaseTableSchema[])
          : [];
        setDbTables(tables);
        if (tables.length > 0) {
          const matched =
            tables.find((t) => t.name === cfg.dbTable) ?? tables[0];
          onDiscoveredColumns(matched.columns);
          if (!cfg.dbTable || !tables.some((t) => t.name === cfg.dbTable)) {
            onUpdateDraft((p) => ({
              ...p,
              sourceConfig: {
                ...(p.sourceConfig ?? {}),
                dbEngine: engine,
                dbTable: matched.name,
                dbPrimaryKey: matched.primaryKey,
              },
            }));
          }
        }
      } catch (err) {
        setDbTables([]);
        setConnectorError(
          err instanceof Error ? err.message : 'Database connection failed.'
        );
      } finally {
        setLoadingDbTables(false);
      }
    },
    [cfg.dbTable, onDiscoveredColumns, onUpdateDraft]
  );

  const loadInbox = useCallback(
    async (source: 'meta_lead_form' | 'google_lead_form') => {
      setLoadingInbox(true);
      setConnectorError(null);
      try {
        const res = await fetch(
          `/api/agents/${encodeURIComponent(
            agent.id
          )}/sources/inbox?source=${encodeURIComponent(source)}&limit=10`
        );
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not load lead inbox.');
        const list = Array.isArray(data.items)
          ? (data.items as SourceLeadInboxItem[])
          : [];
        setInboxItems(list);
        if (list[0]) {
          onDiscoveredColumns(Object.keys(list[0].fields));
        }
      } catch (err) {
        setConnectorError(
          err instanceof Error ? err.message : 'Failed to load lead form inbox.'
        );
      } finally {
        setLoadingInbox(false);
      }
    },
    [agent.id, onDiscoveredColumns]
  );

  // Auto-load lightweight metadata when switching source panels
  useEffect(() => {
    setConnectorError(null);
    setConnectorNotice(null);
    if (activeSource === 'database' && dbEngine === 'sqlite') {
      void loadDbTables('sqlite');
    } else if (
      activeSource === 'meta_lead_form' ||
      activeSource === 'google_lead_form'
    ) {
      void loadInbox(activeSource);
    }
  }, [activeSource, dbEngine, loadDbTables, loadInbox]);

  const handleConnectZoho = async () => {
    setConnectingZoho(true);
    setConnectorError(null);
    try {
      const res = await fetch(
        `/api/sources/zoho/auth-url?agentId=${encodeURIComponent(agent.id)}`
      );
      const data = await res.json();
      if (!res.ok || !data.url) {
        throw new Error(data.error || 'Could not start Zoho CRM OAuth.');
      }
      const popup = window.open(
        data.url,
        'zoho_oauth_popup',
        'width=600,height=700'
      );
      if (!popup) {
        setConnectingZoho(false);
        setConnectorError(
          'Popup was blocked by your browser. Please allow popups for this site and try again.'
        );
      }
    } catch (err) {
      setConnectingZoho(false);
      setConnectorError(
        err instanceof Error ? err.message : 'Failed to connect Zoho CRM.'
      );
    }
  };

  const handleDisconnectZoho = async () => {
    await fetch('/api/sources/zoho/disconnect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: agent.id }),
    });
    setZohoPreview(null);
    onRefreshSourceStatus();
  };

  const handlePreviewZoho = async () => {
    setLoadingZohoPreview(true);
    setConnectorError(null);
    try {
      const res = await fetch('/api/sources/zoho/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentId: agent.id,
          moduleName: cfg.zohoModule || 'Leads',
          limit: 5,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not fetch Zoho records.');
      setZohoPreview({ headers: data.headers ?? [], rows: data.rows ?? [] });
      if (Array.isArray(data.headers) && data.headers.length > 0) {
        onDiscoveredColumns(data.headers);
      }
    } catch (err) {
      setConnectorError(
        err instanceof Error ? err.message : 'Could not fetch Zoho records.'
      );
    } finally {
      setLoadingZohoPreview(false);
    }
  };

  const handlePreviewDbRows = async (tableOverride?: string) => {
    const targetTable = tableOverride ?? cfg.dbTable ?? dbTables[0]?.name ?? '';
    if (!targetTable) {
      setConnectorError('Select a database table first.');
      return;
    }
    setLoadingDbRows(true);
    setConnectorError(null);
    try {
      const res = await fetch('/api/sources/database/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          engine: dbEngine,
          table: targetTable,
          limit: 5,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not preview database rows.');
      setDbPreview({ headers: data.headers ?? [], rows: data.rows ?? [] });
      if (Array.isArray(data.headers) && data.headers.length > 0) {
        onDiscoveredColumns(data.headers);
      }
    } catch (err) {
      setConnectorError(
        err instanceof Error ? err.message : 'Could not preview database rows.'
      );
    } finally {
      setLoadingDbRows(false);
    }
  };

  const handleInsertSqliteSample = async () => {
    setSeedingSqlite(true);
    setConnectorError(null);
    try {
      const res = await fetch('/api/sources/database/sqlite-sample', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId: agent.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not insert sample row.');
      setConnectorNotice(`Inserted sample row #${data.insertedId} into SQLite agent_enquiries.`);
      await handlePreviewDbRows('agent_enquiries');
    } catch (err) {
      setConnectorError(
        err instanceof Error ? err.message : 'Failed to insert sample row.'
      );
    } finally {
      setSeedingSqlite(false);
    }
  };

  const handleSyncMetaForm = async () => {
    const formId = (cfg.metaFormId || '').trim();
    if (!formId) {
      setConnectorError('Enter a Meta Lead Form ID first to pull recent leads.');
      return;
    }
    setSyncingMeta(true);
    setConnectorError(null);
    try {
      const res = await fetch('/api/sources/meta/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId: agent.id, formId, limit: 15 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Meta Lead Form sync failed.');
      setConnectorNotice(`Synced ${data.synced ?? 0} lead(s) from Meta Form ${formId}.`);
      onRefreshSourceStatus();
      await loadInbox('meta_lead_form');
    } catch (err) {
      setConnectorError(
        err instanceof Error ? err.message : 'Meta Graph API sync failed.'
      );
    } finally {
      setSyncingMeta(false);
    }
  };

  return (
    <div className="pt-4 border-t border-slate-100 space-y-4">
      {/* Primary Data Source Picker */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900">
            Connected Data Source for This Workflow
          </span>
          <span className="text-[11px] text-slate-400">
            Mix any source across steps below
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          {SOURCE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const selected = activeSource === opt.id;
            const isConnected =
              (opt.id === 'google_sheets' && Boolean(googleAccessToken)) ||
              (opt.id === 'zoho_crm' && Boolean(sourceStatus?.zoho.connected)) ||
              (opt.id === 'database' &&
                Boolean(
                  sourceStatus?.database.sqliteDefaultReady ||
                    sourceStatus?.database.mysqlConfigured ||
                    sourceStatus?.database.mssqlConfigured
                )) ||
              (opt.id === 'meta_lead_form' &&
                Boolean(sourceStatus?.metaLeadForm.appSecretConfigured)) ||
              (opt.id === 'google_lead_form' &&
                Boolean(sourceStatus?.googleLeadForm.keyConfigured));

            return (
              <button
                key={opt.id}
                type="button"
                onClick={() =>
                  onUpdateDraft((p) => ({
                    ...p,
                    sourceType: opt.id,
                  }))
                }
                className={`p-2.5 rounded-lg border text-left transition-all ${
                  selected
                    ? 'border-[#2563EB] bg-blue-50/50 ring-1 ring-[#2563EB]/20'
                    : 'border-slate-200 bg-[#F8F9FA] hover:bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      selected ? 'text-[#2563EB]' : 'text-slate-600'
                    }`}
                  />
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      isConnected ? 'bg-[#16A34A]' : 'bg-slate-300'
                    }`}
                    title={isConnected ? 'Ready' : 'Setup required'}
                  />
                </div>
                <div className="text-xs font-semibold text-slate-900 mt-1.5 truncate">
                  {opt.label}
                </div>
                <div className="text-[10px] text-slate-500 truncate">
                  {opt.sublabel}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {connectorError && (
        <div className="flex items-start gap-2 px-3 py-2 rounded-md bg-red-50 border border-red-200 text-xs text-red-700">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{connectorError}</span>
        </div>
      )}

      {connectorNotice && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          <Check className="w-4 h-4 shrink-0 text-[#16A34A]" />
          <span>{connectorNotice}</span>
        </div>
      )}

      {/* 1. GOOGLE SHEETS PANEL */}
      {activeSource === 'google_sheets' && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-[#F8F9FA]/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FileSpreadsheet className="w-4 h-4 text-[#16A34A] shrink-0" />
              <span className="text-xs font-semibold text-slate-900">
                Google Sheets
              </span>
              {draft.spreadsheetTitle && (
                <a
                  href={`https://docs.google.com/spreadsheets/d/${encodeURIComponent(
                    draft.spreadsheetId
                  )}/edit`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-[#2563EB] hover:underline truncate"
                >
                  {draft.spreadsheetTitle}
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              )}
            </div>

            <div className="flex items-center gap-2">
              {googleAccessToken && googleUser ? (
                <button
                  type="button"
                  onClick={onGoogleSignOut}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-200 bg-white text-slate-600 hover:text-slate-900"
                >
                  <LogOut className="w-3 h-3" />
                  Disconnect
                </button>
              ) : (
                <button
                  type="button"
                  disabled={signingInGoogle}
                  onClick={onGoogleSignIn}
                  className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md bg-white border border-[#747775] text-[#1F1F1F] hover:bg-[#F8FAFF] disabled:opacity-50"
                >
                  {signingInGoogle && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Sign in with Google
                </button>
              )}

              <button
                type="button"
                disabled={!googleAccessToken}
                onClick={onOpenCreateSheetModal}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-45"
              >
                <Plus className="w-3.5 h-3.5" />
                Create New Sheet
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <div className="md:col-span-6">
              <input
                type="text"
                value={sheetUrlInput}
                onChange={(e) => onChangeSheetUrlInput(e.target.value)}
                placeholder="Paste Google Sheets URL or Spreadsheet ID..."
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] font-mono"
              />
            </div>
            <div className="md:col-span-2">
              <button
                type="button"
                disabled={
                  loadingSheetMeta || !googleAccessToken || !sheetUrlInput.trim()
                }
                onClick={onLoadSheet}
                className="w-full h-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-45"
              >
                {loadingSheetMeta ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                Load Sheet
              </button>
            </div>
            <div className="md:col-span-2">
              <select
                value={draft.sheetName}
                disabled={!sheetMeta?.sheets.length && !draft.sheetName}
                onChange={(e) => {
                  const nextTab = e.target.value;
                  onUpdateDraft((p) => ({ ...p, sheetName: nextTab }));
                  if (nextTab && googleAccessToken) {
                    onRefreshSheetPreview(nextTab);
                  }
                }}
                className="w-full h-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-[#2563EB] disabled:opacity-50"
              >
                {!sheetMeta?.sheets.length && !draft.sheetName && (
                  <option value="">Select tab...</option>
                )}
                {sheetMeta?.sheets.length ? (
                  sheetMeta.sheets.map((s) => (
                    <option key={s.sheetId} value={s.title}>
                      {s.title}
                    </option>
                  ))
                ) : draft.sheetName ? (
                  <option value={draft.sheetName}>{draft.sheetName}</option>
                ) : null}
              </select>
            </div>
            <div className="md:col-span-2">
              <button
                type="button"
                disabled={
                  loadingSheetPreview ||
                  !googleAccessToken ||
                  !draft.spreadsheetId ||
                  !draft.sheetName
                }
                onClick={onToggleSheetPreview}
                className="w-full h-full inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-45"
              >
                {loadingSheetPreview ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Table2 className="w-3.5 h-3.5" />
                )}
                {showSheetPreview ? 'Hide Rows' : 'Preview'}
              </button>
            </div>
          </div>

          {showSheetPreview && sheetPreview && (
            <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
              <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">
                  Tab “{sheetPreview.sheetName}” · {sheetPreview.rows.length} row(s)
                </span>
                <button
                  type="button"
                  onClick={() => onRefreshSheetPreview()}
                  className="text-slate-500 hover:text-slate-900 inline-flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" />
                  Reload
                </button>
              </div>
              {sheetPreview.headers.length === 0 ? (
                <div className="p-4 text-xs text-slate-500 text-center">
                  This tab is empty. Add a header row or append rows via workflow.
                </div>
              ) : (
                <div className="overflow-x-auto max-h-44">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-200">
                        <th className="px-2.5 py-1.5 font-mono text-[11px] text-slate-500">
                          #
                        </th>
                        {sheetPreview.headers.slice(0, 8).map((h) => (
                          <th
                            key={h}
                            className="px-2.5 py-1.5 font-semibold text-slate-700 whitespace-nowrap"
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {sheetPreview.rows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={Math.min(sheetPreview.headers.length, 8) + 1}
                            className="px-3 py-3 text-center text-slate-500"
                          >
                            Headers ready — no data rows yet.
                          </td>
                        </tr>
                      ) : (
                        sheetPreview.rows.slice(0, 5).map((row) => (
                          <tr key={row.rowNumber}>
                            <td className="px-2.5 py-1.5 font-mono text-[11px] text-slate-400">
                              {row.rowNumber}
                            </td>
                            {sheetPreview.headers.slice(0, 8).map((h) => (
                              <td
                                key={h}
                                className="px-2.5 py-1.5 text-slate-700 max-w-[160px] truncate"
                              >
                                {row.values[h] || '—'}
                              </td>
                            ))}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 2. ZOHO CRM PANEL */}
      {activeSource === 'zoho_crm' && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-[#F8F9FA]/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-[#2563EB]" />
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  Zoho CRM Connector ({agent.name})
                </div>
                <div className="text-[11px] text-slate-500">
                  {sourceStatus?.zoho.connected
                    ? `Connected via OAuth (${sourceStatus.zoho.apiDomain})`
                    : sourceStatus?.zoho.configured
                    ? 'Server credentials detected — click Connect Zoho CRM to authorize'
                    : 'Set ZOHO_CLIENT_ID & ZOHO_CLIENT_SECRET in Settings → Secrets'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {sourceStatus?.zoho.connected ? (
                <>
                  <button
                    type="button"
                    disabled={loadingZohoPreview}
                    onClick={() => void handlePreviewZoho()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
                  >
                    {loadingZohoPreview ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Table2 className="w-3.5 h-3.5" />
                    )}
                    Preview Records
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDisconnectZoho()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-600 hover:text-slate-900"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Disconnect
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={connectingZoho || !sourceStatus?.zoho.configured}
                  onClick={() => void handleConnectZoho()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:opacity-45"
                >
                  {connectingZoho && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Connect Zoho CRM
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-4 space-y-1">
              <label className="block text-[11px] font-medium text-slate-600">
                Zoho CRM Module
              </label>
              <select
                value={cfg.zohoModule || 'Leads'}
                onChange={(e) =>
                  onUpdateDraft((p) => ({
                    ...p,
                    sourceConfig: {
                      ...(p.sourceConfig ?? {}),
                      zohoModule: e.target.value,
                    },
                  }))
                }
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
              >
                {ZOHO_MODULES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-8">
              <CopyField
                label="Authorized Redirect URI (add in Zoho API Console)"
                value={
                  sourceStatus?.zoho.callbackUrl ||
                  `${window.location.origin}/api/sources/zoho/callback`
                }
              />
            </div>
          </div>

          {zohoPreview && (
            <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
              <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-700">
                Zoho {cfg.zohoModule || 'Leads'} · {zohoPreview.rows.length} record(s)
              </div>
              <div className="overflow-x-auto max-h-44">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-200">
                      {zohoPreview.headers.slice(0, 7).map((h) => (
                        <th key={h} className="px-2.5 py-1.5 font-semibold text-slate-700">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {zohoPreview.rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={Math.max(1, Math.min(zohoPreview.headers.length, 7))}
                          className="px-3 py-3 text-center text-slate-500"
                        >
                          No records found in this Zoho CRM module.
                        </td>
                      </tr>
                    ) : (
                      zohoPreview.rows.map((r) => (
                        <tr key={r.rowId}>
                          {zohoPreview.headers.slice(0, 7).map((h) => (
                            <td
                              key={h}
                              className="px-2.5 py-1.5 text-slate-700 max-w-[150px] truncate"
                            >
                              {r.values[h] || '—'}
                            </td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. DATABASE PANEL (MySQL / MSSQL / SQLite) */}
      {activeSource === 'database' && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-[#F8F9FA]/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-indigo-600" />
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  SQL Database Connector (MySQL · MSSQL · SQLite)
                </div>
                <div className="text-[11px] text-slate-500">
                  {dbEngine === 'sqlite'
                    ? 'Built-in SQLite ready immediately (or set AUTOMATION_SQLITE_PATH in Secrets)'
                    : dbEngine === 'mysql'
                    ? sourceStatus?.database.mysqlConfigured
                      ? 'MySQL connection configured via AUTOMATION_MYSQL_URL'
                      : 'Add AUTOMATION_MYSQL_URL in Settings → Secrets to connect MySQL'
                    : sourceStatus?.database.mssqlConfigured
                    ? 'MSSQL connection configured via AUTOMATION_MSSQL_URL'
                    : 'Add AUTOMATION_MSSQL_URL in Settings → Secrets to connect SQL Server'}
                </div>
              </div>
            </div>

            {dbEngine === 'sqlite' && (
              <button
                type="button"
                disabled={seedingSqlite}
                onClick={() => void handleInsertSqliteSample()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {seedingSqlite ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                Add Sample SQLite Row
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <div className="md:col-span-3 space-y-1">
              <label className="block text-[11px] font-medium text-slate-600">
                Database Engine
              </label>
              <select
                value={dbEngine}
                onChange={(e) => {
                  const nextEngine = e.target.value as DatabaseEngineType;
                  setDbPreview(null);
                  setDbTables([]);
                  onUpdateDraft((p) => ({
                    ...p,
                    sourceConfig: {
                      ...(p.sourceConfig ?? {}),
                      dbEngine: nextEngine,
                      dbTable: '',
                    },
                  }));
                  void loadDbTables(nextEngine);
                }}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md"
              >
                <option value="sqlite">SQLite (Ready)</option>
                <option value="mysql">
                  MySQL {sourceStatus?.database.mysqlConfigured ? '(Configured)' : '(Needs Secret)'}
                </option>
                <option value="mssql">
                  MSSQL {sourceStatus?.database.mssqlConfigured ? '(Configured)' : '(Needs Secret)'}
                </option>
              </select>
            </div>

            <div className="md:col-span-2 flex items-end">
              <button
                type="button"
                disabled={loadingDbTables}
                onClick={() => void loadDbTables(dbEngine)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-800 hover:bg-slate-50"
              >
                {loadingDbTables ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                Tables
              </button>
            </div>

            <div className="md:col-span-4 space-y-1">
              <label className="block text-[11px] font-medium text-slate-600">
                Table Name
              </label>
              <select
                value={cfg.dbTable || ''}
                onChange={(e) => {
                  const chosen = dbTables.find((t) => t.name === e.target.value);
                  onUpdateDraft((p) => ({
                    ...p,
                    sourceConfig: {
                      ...(p.sourceConfig ?? {}),
                      dbEngine,
                      dbTable: e.target.value,
                      dbPrimaryKey: chosen?.primaryKey || 'id',
                    },
                  }));
                  if (chosen) onDiscoveredColumns(chosen.columns);
                }}
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md"
              >
                {dbTables.length === 0 && (
                  <option value={cfg.dbTable || ''}>
                    {cfg.dbTable || 'Click Tables to inspect...'}
                  </option>
                )}
                {dbTables.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name} ({t.columns.length} cols)
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3 flex items-end">
              <button
                type="button"
                disabled={loadingDbRows || (!cfg.dbTable && dbTables.length === 0)}
                onClick={() => void handlePreviewDbRows()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-45"
              >
                {loadingDbRows ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Table2 className="w-3.5 h-3.5" />
                )}
                Preview Rows
              </button>
            </div>
          </div>

          {dbPreview && (
            <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
              <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-700">
                {dbEngine.toUpperCase()} · {cfg.dbTable || 'table'} ({dbPreview.rows.length}{' '}
                row(s))
              </div>
              <div className="overflow-x-auto max-h-44">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-200">
                      {dbPreview.headers.slice(0, 8).map((h) => (
                        <th key={h} className="px-2.5 py-1.5 font-semibold text-slate-700">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {dbPreview.rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={Math.max(1, Math.min(dbPreview.headers.length, 8))}
                          className="px-3 py-3 text-center text-slate-500"
                        >
                          Table is empty.
                        </td>
                      </tr>
                    ) : (
                      dbPreview.rows.map((r, i) => (
                        <tr key={r.rowId || i}>
                          {dbPreview.headers.slice(0, 8).map((h) => (
                            <td
                              key={h}
                              className="px-2.5 py-1.5 text-slate-700 max-w-[140px] truncate"
                            >
                              {r.values[h] || '—'}
                            </td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. META LEAD FORM PANEL */}
      {activeSource === 'meta_lead_form' && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-[#F8F9FA]/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Megaphone className="w-4 h-4 text-[#2563EB]" />
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  Meta Lead Ads (Facebook &amp; Instagram) · {agent.name}
                </div>
                <div className="text-[11px] text-slate-500">
                  {sourceStatus?.metaLeadForm.pendingCount ?? 0} pending lead(s) in this agent’s inbox
                  {' · '}
                  {sourceStatus?.metaLeadForm.appSecretConfigured &&
                  sourceStatus?.metaLeadForm.verifyTokenConfigured
                    ? 'Webhook signature verification active'
                    : 'Set META_WEBHOOK_VERIFY_TOKEN, META_APP_SECRET & META_PAGE_ACCESS_TOKEN in Secrets'}
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={loadingInbox}
              onClick={() => void loadInbox('meta_lead_form')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`w-3 h-3 ${loadingInbox ? 'animate-spin' : ''}`} />
              Refresh Inbox
            </button>
          </div>

          <CopyField
            label={`Agent-Specific Meta Webhook Callback URL (subscribe to page "leadgen" field)`}
            value={
              sourceStatus?.metaLeadForm.webhookUrl ||
              `${window.location.origin}/api/webhooks/meta-leads/${encodeURIComponent(agent.id)}`
            }
          />

          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <div className="md:col-span-8 space-y-1">
              <label className="block text-[11px] font-medium text-slate-600">
                Meta Lead Form ID (optional filter or pull via Graph API)
              </label>
              <input
                type="text"
                value={cfg.metaFormId || ''}
                onChange={(e) =>
                  onUpdateDraft((p) => ({
                    ...p,
                    sourceConfig: {
                      ...(p.sourceConfig ?? {}),
                      metaFormId: e.target.value,
                    },
                  }))
                }
                placeholder="e.g., 104928374651928"
                className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
              />
            </div>
            <div className="md:col-span-4 flex items-end">
              <button
                type="button"
                disabled={
                  syncingMeta ||
                  !cfg.metaFormId?.trim() ||
                  !sourceStatus?.metaLeadForm.pageTokenConfigured
                }
                onClick={() => void handleSyncMetaForm()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-45"
              >
                {syncingMeta ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                Pull Recent Leads
              </button>
            </div>
          </div>

          <InboxTable items={inboxItems} emptyLabel="No Meta Lead Ads submissions received for this agent yet." />
        </div>
      )}

      {/* 5. GOOGLE ADS LEAD FORM PANEL */}
      {activeSource === 'google_lead_form' && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-[#F8F9FA]/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FormInput className="w-4 h-4 text-[#16A34A]" />
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  Google Ads Lead Form Extension · {agent.name}
                </div>
                <div className="text-[11px] text-slate-500">
                  {sourceStatus?.googleLeadForm.pendingCount ?? 0} pending lead(s) in this agent’s inbox
                  {' · '}
                  {sourceStatus?.googleLeadForm.keyConfigured
                    ? 'GOOGLE_LEAD_FORM_KEY verification active'
                    : 'Set GOOGLE_LEAD_FORM_KEY in Settings → Secrets and enter the same key in Google Ads'}
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={loadingInbox}
              onClick={() => void loadInbox('google_lead_form')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`w-3 h-3 ${loadingInbox ? 'animate-spin' : ''}`} />
              Refresh Inbox
            </button>
          </div>

          <CopyField
            label="Agent-Specific Google Ads Lead Form Webhook URL (paste into Google Ads Lead Form Asset → Export Leads)"
            value={
              sourceStatus?.googleLeadForm.webhookUrl ||
              `${window.location.origin}/api/webhooks/google-leads/${encodeURIComponent(
                agent.id
              )}`
            }
          />

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-slate-600">
              Filter by Google Form ID (optional)
            </label>
            <input
              type="text"
              value={cfg.googleFormId || ''}
              onChange={(e) =>
                onUpdateDraft((p) => ({
                  ...p,
                  sourceConfig: {
                    ...(p.sourceConfig ?? {}),
                    googleFormId: e.target.value,
                  },
                }))
              }
              placeholder="Leave blank to process all Google Ads lead forms sent to this agent"
              className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
            />
          </div>

          <InboxTable items={inboxItems} emptyLabel="No Google Ads Lead Form submissions received for this agent yet." />
        </div>
      )}
    </div>
  );
}

function InboxTable({
  items,
  emptyLabel,
}: {
  items: SourceLeadInboxItem[];
  emptyLabel: string;
}) {
  if (items.length === 0) {
    return (
      <div className="px-3 py-4 text-center text-xs text-slate-500 bg-white border border-slate-200 rounded-md">
        {emptyLabel}
      </div>
    );
  }
  return (
    <div className="border border-slate-200 rounded-md overflow-hidden bg-white">
      <div className="overflow-x-auto max-h-44">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-100 border-b border-slate-200">
              <th className="px-2.5 py-1.5 font-semibold text-slate-700">Name</th>
              <th className="px-2.5 py-1.5 font-semibold text-slate-700">Phone</th>
              <th className="px-2.5 py-1.5 font-semibold text-slate-700">Email</th>
              <th className="px-2.5 py-1.5 font-semibold text-slate-700">Status</th>
              <th className="px-2.5 py-1.5 font-semibold text-slate-700">Received</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {items.slice(0, 8).map((item) => (
              <tr key={item.id}>
                <td className="px-2.5 py-1.5 font-medium text-slate-900">
                  {item.fullName}
                </td>
                <td className="px-2.5 py-1.5 font-mono text-slate-700">
                  {item.phoneNumber || '—'}
                </td>
                <td className="px-2.5 py-1.5 text-slate-600 truncate max-w-[140px]">
                  {item.email || '—'}
                </td>
                <td className="px-2.5 py-1.5">
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                      item.status === 'Pending'
                        ? 'bg-amber-50 text-amber-700'
                        : 'bg-emerald-50 text-emerald-700'
                    }`}
                  >
                    {item.status}
                  </span>
                </td>
                <td className="px-2.5 py-1.5 text-[11px] font-mono text-slate-500 whitespace-nowrap">
                  {new Date(item.receivedAt).toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
