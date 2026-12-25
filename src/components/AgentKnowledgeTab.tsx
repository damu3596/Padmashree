import { ChangeEvent, FormEvent, useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FileUp,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  StickyNote,
  Table2,
  Trash2,
} from 'lucide-react';
import {
  fetchSpreadsheetMetadata,
  GoogleSpreadsheetMetadata,
  parseSpreadsheetId,
  readSheetRows,
} from '../lib/googleSheetsApi';
import {
  getGoogleSheetsAccessToken,
  getGoogleSheetsUser,
  initGoogleSheetsAuth,
  signInWithGoogleSheets,
} from '../lib/googleSheetsAuth';
import {
  AgentKnowledgeSource,
  DatabaseEngineType,
  KnowledgeQueryResponse,
  KnowledgeSourceType,
  VoiceAgent,
} from '../types/agent';

interface AgentKnowledgeTabProps {
  agent: VoiceAgent;
  isCallActive: boolean;
  onUpdateKnowledgeNotes: (notes: string) => void;
}

interface DatabaseTableInfo {
  name: string;
  columns: string[];
  primaryKey: string;
}

const SOURCE_TYPES: {
  id: KnowledgeSourceType;
  label: string;
  subtitle: string;
  icon: typeof StickyNote;
}[] = [
  {
    id: 'text_note',
    label: 'Text Note',
    subtitle: 'FAQs, pricing, scripts',
    icon: StickyNote,
  },
  {
    id: 'pdf',
    label: 'PDF Document',
    subtitle: 'Catalogues, manuals, SOPs',
    icon: FileText,
  },
  {
    id: 'excel',
    label: 'Excel / CSV',
    subtitle: 'Local .xlsx or .csv sheets',
    icon: FileSpreadsheet,
  },
  {
    id: 'url',
    label: 'Website URL',
    subtitle: 'Live webpage or help docs',
    icon: Globe,
  },
  {
    id: 'database',
    label: 'SQL Database',
    subtitle: 'Live status (SQLite/MySQL/MSSQL)',
    icon: Database,
  },
  {
    id: 'google_sheets',
    label: 'Google Sheets',
    subtitle: 'Live order/ticket tracker sheet',
    icon: Table2,
  },
];

function isSafeHttpUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatShortTime(iso?: string | null): string {
  if (!iso) return 'Not synced';
  try {
    return new Date(iso).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Synced';
  }
}

export function AgentKnowledgeTab({
  agent,
  isCallActive,
  onUpdateKnowledgeNotes,
}: AgentKnowledgeTabProps) {
  const [sources, setSources] = useState<AgentKnowledgeSource[]>([]);
  const [loadingSources, setLoadingSources] = useState(true);
  const [selectedAddType, setSelectedAddType] = useState<KnowledgeSourceType>('pdf');
  const [showCoreNotes, setShowCoreNotes] = useState(false);

  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [busySourceId, setBusySourceId] = useState<string | null>(null);
  const [expandedSourceId, setExpandedSourceId] = useState<string | null>(null);

  // Text Note form state
  const [noteTitle, setNoteTitle] = useState('');
  const [noteDescription, setNoteDescription] = useState('');
  const [noteContent, setNoteContent] = useState('');

  // PDF form state
  const [pdfTitle, setPdfTitle] = useState('');
  const [pdfDescription, setPdfDescription] = useState('');
  const [pdfFile, setPdfFile] = useState<File | null>(null);

  // Local Excel / CSV form state
  const [excelTitle, setExcelTitle] = useState('');
  const [excelDescription, setExcelDescription] = useState('');
  const [excelSheetName, setExcelSheetName] = useState('');
  const [excelFile, setExcelFile] = useState<File | null>(null);

  // URL form state
  const [urlInput, setUrlInput] = useState('');
  const [urlTitle, setUrlTitle] = useState('');
  const [urlDescription, setUrlDescription] = useState('');

  // Database form state
  const [dbEngine, setDbEngine] = useState<DatabaseEngineType>('sqlite');
  const [dbTables, setDbTables] = useState<DatabaseTableInfo[]>([]);
  const [dbLoadingTables, setDbLoadingTables] = useState(false);
  const [dbTablesError, setDbTablesError] = useState<string | null>(null);
  const [dbSelectedTable, setDbSelectedTable] = useState('');
  const [dbSearchColumns, setDbSearchColumns] = useState<string[]>([]);
  const [dbTitle, setDbTitle] = useState('');
  const [dbDescription, setDbDescription] = useState('');
  const [addingSampleRow, setAddingSampleRow] = useState(false);

  // Google Sheets form state
  const [googleEmail, setGoogleEmail] = useState<string | null>(
    () => getGoogleSheetsUser()?.email ?? null
  );
  const [googleTokenReady, setGoogleTokenReady] = useState<boolean>(
    () => Boolean(getGoogleSheetsAccessToken())
  );
  const [signingInGoogle, setSigningInGoogle] = useState(false);
  const [sheetUrlInput, setSheetUrlInput] = useState('');
  const [sheetMeta, setSheetMeta] = useState<GoogleSpreadsheetMetadata | null>(null);
  const [selectedSheetTab, setSelectedSheetTab] = useState('');
  const [sheetTitle, setSheetTitle] = useState('');
  const [sheetDescription, setSheetDescription] = useState('');
  const [loadingSheetMeta, setLoadingSheetMeta] = useState(false);

  // Live Knowledge Lookup Tester state
  const [testQuery, setTestQuery] = useState('');
  const [testSourceFilter, setTestSourceFilter] = useState<KnowledgeSourceType | 'all'>('all');
  const [testingLookup, setTestingLookup] = useState(false);
  const [testResult, setTestResult] = useState<KnowledgeQueryResponse | null>(null);

  const loadSources = useCallback(async () => {
    setLoadingSources(true);
    try {
      const res = await fetch(`/api/agents/${encodeURIComponent(agent.id)}/knowledge`);
      const data = await res.json();
      if (res.ok && Array.isArray(data.sources)) {
        setSources(data.sources as AgentKnowledgeSource[]);
      }
    } catch {
      // keep current state
    } finally {
      setLoadingSources(false);
    }
  }, [agent.id]);

  useEffect(() => {
    void loadSources();
    setTestResult(null);
    setBannerError(null);
    setBannerSuccess(null);
  }, [loadSources]);

  // Listen to Firebase Google Sheets auth state
  useEffect(() => {
    return initGoogleSheetsAuth(
      (user) => {
        setGoogleEmail(user.email ?? null);
        setGoogleTokenReady(true);
      },
      () => {
        setGoogleTokenReady(Boolean(getGoogleSheetsAccessToken()));
      }
    );
  }, []);

  // Load SQL tables when Database tab is selected or engine changes
  const fetchDbTables = useCallback(async (engine: DatabaseEngineType) => {
    setDbLoadingTables(true);
    setDbTablesError(null);
    try {
      const res = await fetch(`/api/sources/database/tables?engine=${encodeURIComponent(engine)}`);
      const data = await res.json();
      if (!res.ok) {
        setDbTables([]);
        setDbSelectedTable('');
        setDbSearchColumns([]);
        setDbTablesError(data.error || `Could not inspect ${engine.toUpperCase()} database.`);
        return;
      }
      const list = (Array.isArray(data.tables) ? data.tables : []) as DatabaseTableInfo[];
      setDbTables(list);
      if (list.length > 0) {
        const first = list[0];
        setDbSelectedTable(first.name);
        setDbSearchColumns(first.columns.slice(0, 6));
      } else {
        setDbSelectedTable('');
        setDbSearchColumns([]);
      }
    } catch {
      setDbTablesError('Network error while loading database tables.');
    } finally {
      setDbLoadingTables(false);
    }
  }, []);

  useEffect(() => {
    if (selectedAddType === 'database') {
      void fetchDbTables(dbEngine);
    }
  }, [selectedAddType, dbEngine, fetchDbTables]);

  const activeTableInfo = dbTables.find((t) => t.name === dbSelectedTable) ?? null;

  const handleSelectDbTable = (tableName: string) => {
    setDbSelectedTable(tableName);
    const found = dbTables.find((t) => t.name === tableName);
    setDbSearchColumns(found ? found.columns.slice(0, 6) : []);
  };

  const toggleSearchColumn = (col: string) => {
    setDbSearchColumns((prev) =>
      prev.includes(col) ? prev.filter((c) => c !== col) : [...prev, col]
    );
  };

  const clearFeedback = () => {
    setBannerError(null);
    setBannerSuccess(null);
  };

  // Add Text Note
  const handleAddTextNote = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setSubmitting(true);
    try {
      const res = await fetch(`/api/agents/${encodeURIComponent(agent.id)}/knowledge/note`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: noteTitle,
          description: noteDescription,
          content: noteContent,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save text note.');
      setNoteTitle('');
      setNoteDescription('');
      setNoteContent('');
      setBannerSuccess(`Added text note "${data.source.title}" to ${agent.name}'s knowledge base.`);
      await loadSources();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not save text note.');
    } finally {
      setSubmitting(false);
    }
  };

  // Handle PDF file selection
  const handlePdfFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setPdfFile(file);
    if (file && !pdfTitle.trim()) {
      setPdfTitle(file.name.replace(/\.pdf$/i, ''));
    }
  };

  const handleAddPdf = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!pdfFile) {
      setBannerError('Select a PDF file (up to 8 MB) first.');
      return;
    }
    if (pdfFile.size > 8 * 1024 * 1024) {
      setBannerError('PDF exceeds the 8 MB upload limit.');
      return;
    }
    setSubmitting(true);
    try {
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('Failed to read PDF file.'));
        reader.readAsDataURL(pdfFile);
      });

      const res = await fetch(`/api/agents/${encodeURIComponent(agent.id)}/knowledge/pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: pdfTitle,
          description: pdfDescription,
          fileName: pdfFile.name,
          base64Data,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not extract PDF text.');
      setPdfFile(null);
      setPdfTitle('');
      setPdfDescription('');
      setBannerSuccess(
        `Extracted ${data.source.pageCount ?? 1} page(s) (${data.source.charCount.toLocaleString()} chars) from "${data.source.title}".`
      );
      await loadSources();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'PDF upload failed.');
    } finally {
      setSubmitting(false);
    }
  };

  // Handle local Excel (.xlsx) / CSV file selection & upload
  const handleExcelFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setExcelFile(file);
    if (file && !excelTitle.trim()) {
      setExcelTitle(file.name.replace(/\.(xlsx|xls|csv)$/i, ''));
    }
  };

  const handleAddExcel = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!excelFile) {
      setBannerError('Select a local .xlsx or .csv file (up to 8 MB) first.');
      return;
    }
    if (excelFile.name.toLowerCase().endsWith('.xls')) {
      setBannerError('Legacy .xls files are not supported. Please re-save as .xlsx or .csv in Excel.');
      return;
    }
    if (excelFile.size > 8 * 1024 * 1024) {
      setBannerError('Spreadsheet exceeds the 8 MB upload limit.');
      return;
    }
    setSubmitting(true);
    try {
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('Failed to read Excel/CSV file.'));
        reader.readAsDataURL(excelFile);
      });

      const res = await fetch(`/api/agents/${encodeURIComponent(agent.id)}/knowledge/excel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: excelTitle,
          description: excelDescription,
          sheetName: excelSheetName.trim() || undefined,
          fileName: excelFile.name,
          base64Data,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not index Excel/CSV file.');
      setExcelFile(null);
      setExcelTitle('');
      setExcelDescription('');
      setExcelSheetName('');
      setBannerSuccess(
        `Indexed ${data.source.sheetRowCount ?? 0} row(s) (${(data.source.sheetHeaders ?? []).length} columns) from "${data.source.title}".`
      );
      await loadSources();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Excel/CSV upload failed.');
    } finally {
      setSubmitting(false);
    }
  };

  // Add Website URL
  const handleAddUrl = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setSubmitting(true);
    try {
      const res = await fetch(`/api/agents/${encodeURIComponent(agent.id)}/knowledge/url`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: urlInput,
          title: urlTitle,
          description: urlDescription,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not fetch website URL.');
      setUrlInput('');
      setUrlTitle('');
      setUrlDescription('');
      setBannerSuccess(
        `Fetched "${data.source.title}" (${data.source.charCount.toLocaleString()} chars extracted).`
      );
      await loadSources();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Website fetch failed.');
    } finally {
      setSubmitting(false);
    }
  };

  // Add SQL Database source
  const handleAddDatabase = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!dbSelectedTable) {
      setBannerError('Select a database table first.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`/api/agents/${encodeURIComponent(agent.id)}/knowledge/database`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          engine: dbEngine,
          table: dbSelectedTable,
          searchColumns: dbSearchColumns,
          title: dbTitle,
          description: dbDescription,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not connect database table.');
      setDbTitle('');
      setDbDescription('');
      setBannerSuccess(
        `Connected live ${dbEngine.toUpperCase()} table "${dbSelectedTable}" for real-time call lookups.`
      );
      await loadSources();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Database connection failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleInsertSampleSqliteRow = async () => {
    clearFeedback();
    setAddingSampleRow(true);
    try {
      const res = await fetch('/api/sources/database/sqlite-sample', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId: agent.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not insert sample SQLite row.');
      setBannerSuccess(
        `Added sample customer row #${data.insertedId} to SQLite "agent_enquiries" — try searching "Karthik" or "9840112233" in the Live Lookup Tester below.`
      );
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not insert sample row.');
    } finally {
      setAddingSampleRow(false);
    }
  };

  // Google Sheets sign-in, load tabs, and sync to Knowledge Base
  const handleSignInGoogle = async () => {
    clearFeedback();
    setSigningInGoogle(true);
    try {
      const { user } = await signInWithGoogleSheets();
      setGoogleEmail(user.email ?? null);
      setGoogleTokenReady(true);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setSigningInGoogle(false);
    }
  };

  const handleLoadSpreadsheetTabs = async () => {
    clearFeedback();
    const token = getGoogleSheetsAccessToken();
    if (!token) {
      setBannerError('Sign in with Google first to load your spreadsheet.');
      return;
    }
    const id = parseSpreadsheetId(sheetUrlInput);
    if (!id) {
      setBannerError('Paste a valid Google Sheets URL or Spreadsheet ID.');
      return;
    }
    setLoadingSheetMeta(true);
    try {
      const meta = await fetchSpreadsheetMetadata(id, token);
      setSheetMeta(meta);
      const firstTab = meta.sheets[0]?.title ?? '';
      setSelectedSheetTab(firstTab);
      if (!sheetTitle.trim()) {
        setSheetTitle(`${meta.title}${firstTab ? ` — ${firstTab}` : ''}`);
      }
    } catch (err) {
      setSheetMeta(null);
      setBannerError(err instanceof Error ? err.message : 'Could not inspect Google Sheet.');
    } finally {
      setLoadingSheetMeta(false);
    }
  };

  const handleAddGoogleSheet = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    const token = getGoogleSheetsAccessToken();
    if (!token) {
      setBannerError('Sign in with Google first to connect this spreadsheet.');
      return;
    }
    if (!sheetMeta || !selectedSheetTab) {
      setBannerError('Load your spreadsheet and choose a sheet tab first.');
      return;
    }
    setSubmitting(true);
    try {
      const readRes = await readSheetRows(sheetMeta.spreadsheetId, selectedSheetTab, token);
      const res = await fetch(`/api/agents/${encodeURIComponent(agent.id)}/knowledge/sheets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: sheetTitle,
          description: sheetDescription,
          spreadsheetId: sheetMeta.spreadsheetId,
          spreadsheetTitle: sheetMeta.title,
          sheetName: selectedSheetTab,
          headers: readRes.headers,
          rows: readRes.rows.map((r) => r.values),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save Google Sheet knowledge source.');
      setSheetUrlInput('');
      setSheetMeta(null);
      setSelectedSheetTab('');
      setSheetTitle('');
      setSheetDescription('');
      setBannerSuccess(
        `Connected Google Sheet "${data.source.title}" (${data.source.sheetRowCount ?? 0} rows synced for live & phone status lookup).`
      );
      await loadSources();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to connect Google Sheet.');
    } finally {
      setSubmitting(false);
    }
  };

  // Source actions: Toggle, Re-sync, Delete
  const handleToggleEnabled = async (src: AgentKnowledgeSource) => {
    clearFeedback();
    setBusySourceId(src.id);
    try {
      const res = await fetch(
        `/api/agents/${encodeURIComponent(agent.id)}/knowledge/${encodeURIComponent(src.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: !src.enabled }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Update failed.');
      setSources((prev) => prev.map((s) => (s.id === src.id ? data.source : s)));
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not update source.');
    } finally {
      setBusySourceId(null);
    }
  };

  const handleResyncSource = async (src: AgentKnowledgeSource) => {
    clearFeedback();
    setBusySourceId(src.id);
    try {
      const headers: Record<string, string> = {};
      if (src.type === 'google_sheets') {
        const token = getGoogleSheetsAccessToken();
        if (!token) {
          throw new Error('Sign in with Google Sheets first (under Add Knowledge -> Google Sheets) to re-sync.');
        }
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(
        `/api/agents/${encodeURIComponent(agent.id)}/knowledge/${encodeURIComponent(src.id)}/resync`,
        { method: 'POST', headers }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Re-sync failed.');
      setSources((prev) => prev.map((s) => (s.id === src.id ? data.source : s)));
      setBannerSuccess(`Re-synced "${src.title}" successfully.`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not re-sync source.');
    } finally {
      setBusySourceId(null);
    }
  };

  const handleDeleteSource = async (src: AgentKnowledgeSource) => {
    clearFeedback();
    setBusySourceId(src.id);
    try {
      const res = await fetch(
        `/api/agents/${encodeURIComponent(agent.id)}/knowledge/${encodeURIComponent(src.id)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Delete failed.');
      }
      setSources((prev) => prev.filter((s) => s.id !== src.id));
      if (expandedSourceId === src.id) setExpandedSourceId(null);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not delete source.');
    } finally {
      setBusySourceId(null);
    }
  };

  // Test Live Knowledge Lookup (exactly what the voice agent runs during calls)
  const handleTestLookup = async (e: FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!testQuery.trim()) return;
    setTestingLookup(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const token = getGoogleSheetsAccessToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(`/api/agents/${encodeURIComponent(agent.id)}/knowledge/query`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          query: testQuery.trim(),
          sourceType: testSourceFilter,
          limit: 6,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Lookup failed.');
      setTestResult(data as KnowledgeQueryResponse);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Knowledge lookup failed.');
    } finally {
      setTestingLookup(false);
    }
  };

  const enabledCount = sources.filter((s) => s.enabled).length;

  const renderTypeBadge = (src: AgentKnowledgeSource) => {
    switch (src.type) {
      case 'pdf':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border border-rose-200 bg-rose-50 text-rose-700">
            <FileText className="w-3 h-3" /> PDF
          </span>
        );
      case 'excel':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border border-teal-200 bg-teal-50 text-teal-700">
            <FileSpreadsheet className="w-3 h-3" /> Excel / CSV
          </span>
        );
      case 'url':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border border-sky-200 bg-sky-50 text-sky-700">
            <Globe className="w-3 h-3" /> URL
          </span>
        );
      case 'database':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border border-indigo-200 bg-indigo-50 text-indigo-700">
            <Database className="w-3 h-3" /> {(src.dbEngine ?? 'sqlite').toUpperCase()} Live
          </span>
        );
      case 'google_sheets':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border border-emerald-200 bg-emerald-50 text-emerald-700">
            <Table2 className="w-3 h-3" /> Google Sheets
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border border-slate-200 bg-slate-50 text-slate-700">
            <StickyNote className="w-3 h-3" /> Text Note
          </span>
        );
    }
  };

  return (
    <div className="space-y-5">
      {/* Live Voice Lookup Banner */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              {agent.name}&apos;s Knowledge Base
            </h3>
            <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
              {enabledCount} active {enabledCount === 1 ? 'source' : 'sources'}
            </span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Connect PDFs, local Excel/CSV spreadsheets, website URLs, live SQL databases, Google Sheets, and text notes. Whenever a caller asks for their current order, ticket, or enquiry status—or asks about policies and pricing—your voice agent automatically queries these sources live during the call.
          </p>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-md px-3 py-2">
          <Sparkles className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
          <span>
            Live tool: <code className="font-mono text-slate-800">queryKnowledgeBase</code>{' '}
            {enabledCount > 0 ? '(auto-enabled)' : '(activates when a source is added)'}
          </span>
        </div>
      </div>

      {/* Feedback Banners */}
      {bannerError && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{bannerError}</span>
        </div>
      )}
      {bannerSuccess && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-lg border border-emerald-200 bg-emerald-50 text-xs text-emerald-800">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{bannerSuccess}</span>
        </div>
      )}

      {/* Add Knowledge Source Panel */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <div>
          <h4 className="text-sm font-semibold text-slate-900">Add Knowledge Source</h4>
          <p className="text-xs text-slate-500 mt-0.5">
            Choose a source type to attach to this agent. SQL Databases and Google Sheets support live status lookups on support calls.
          </p>
        </div>

        {/* 6-Type Selector */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {SOURCE_TYPES.map((st) => {
            const Icon = st.icon;
            const active = selectedAddType === st.id;
            return (
              <button
                key={st.id}
                type="button"
                disabled={isCallActive}
                onClick={() => {
                  clearFeedback();
                  setSelectedAddType(st.id);
                }}
                className={`text-left p-3 rounded-lg border transition-colors ${
                  active
                    ? 'border-[#2563EB] bg-blue-50/60 text-slate-900'
                    : 'border-slate-200 bg-[#F8F9FA] text-slate-700 hover:bg-slate-100/80'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-[#2563EB]' : 'text-slate-500'
                    }`}
                  />
                  <span className="text-xs font-semibold truncate">{st.label}</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-1 line-clamp-1">{st.subtitle}</p>
              </button>
            );
          })}
        </div>

        {/* Form: TEXT NOTE */}
        {selectedAddType === 'text_note' && (
          <form onSubmit={handleAddTextNote} className="space-y-3 pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Note Title
                </label>
                <input
                  type="text"
                  required
                  disabled={isCallActive || submitting}
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="e.g. Refund & Delivery Policy"
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  When should the agent use this? (optional)
                </label>
                <input
                  type="text"
                  disabled={isCallActive || submitting}
                  value={noteDescription}
                  onChange={(e) => setNoteDescription(e.target.value)}
                  placeholder="e.g. Answer questions about shipping timelines and returns"
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Knowledge Content
              </label>
              <textarea
                rows={5}
                required
                disabled={isCallActive || submitting}
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                placeholder="Paste FAQs, troubleshooting steps, pricing tiers, or support scripts..."
                className="w-full px-3 py-2.5 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white resize-y"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isCallActive || submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
              >
                {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                Save Text Note
              </button>
            </div>
          </form>
        )}

        {/* Form: PDF DOCUMENT */}
        {selectedAddType === 'pdf' && (
          <form onSubmit={handleAddPdf} className="space-y-3 pt-1">
            <div className="border-2 border-dashed border-slate-200 rounded-lg p-5 bg-[#F8F9FA] text-center">
              <FileUp className="w-6 h-6 text-slate-400 mx-auto mb-2" />
              <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-white border border-slate-200 text-slate-800 hover:bg-slate-50 cursor-pointer">
                <span>{pdfFile ? 'Change PDF File' : 'Choose PDF File'}</span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  disabled={isCallActive || submitting}
                  onChange={handlePdfFileChange}
                  className="hidden"
                />
              </label>
              <p className="text-[11px] text-slate-500 mt-2">
                {pdfFile
                  ? `Selected: ${pdfFile.name} (${formatBytes(pdfFile.size)})`
                  : 'Upload product catalogues, policy handbooks, or support SOPs (PDF up to 8 MB).'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Document Title
                </label>
                <input
                  type="text"
                  disabled={isCallActive || submitting}
                  value={pdfTitle}
                  onChange={(e) => setPdfTitle(e.target.value)}
                  placeholder="Auto-filled from PDF filename"
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  What is inside this PDF? (optional)
                </label>
                <input
                  type="text"
                  disabled={isCallActive || submitting}
                  value={pdfDescription}
                  onChange={(e) => setPdfDescription(e.target.value)}
                  placeholder="e.g. 2026 Price List, warranty terms, installation steps"
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isCallActive || submitting || !pdfFile}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
              >
                {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileUp className="w-3.5 h-3.5" />}
                Upload &amp; Extract PDF
              </button>
            </div>
          </form>
        )}

        {/* Form: LOCAL EXCEL / CSV FILE */}
        {selectedAddType === 'excel' && (
          <form onSubmit={handleAddExcel} className="space-y-3 pt-1">
            <div className="border-2 border-dashed border-slate-200 rounded-lg p-5 bg-[#F8F9FA] text-center">
              <FileSpreadsheet className="w-6 h-6 text-teal-600 mx-auto mb-2" />
              <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-white border border-slate-200 text-slate-800 hover:bg-slate-50 cursor-pointer">
                <span>{excelFile ? 'Change Excel / CSV File' : 'Choose Excel (.xlsx) or CSV File'}</span>
                <input
                  type="file"
                  accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                  disabled={isCallActive || submitting}
                  onChange={handleExcelFileChange}
                  className="hidden"
                />
              </label>
              <p className="text-[11px] text-slate-500 mt-2">
                {excelFile
                  ? `Selected: ${excelFile.name} (${formatBytes(excelFile.size)})`
                  : 'Upload local price lists, product catalogues, order status sheets, or FAQs (.xlsx or .csv, up to 8 MB / 5,000 rows).'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Source Title
                </label>
                <input
                  type="text"
                  disabled={isCallActive || submitting}
                  value={excelTitle}
                  onChange={(e) => setExcelTitle(e.target.value)}
                  placeholder="Auto-filled from filename"
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Sheet Tab Name (optional)
                </label>
                <input
                  type="text"
                  disabled={isCallActive || submitting}
                  value={excelSheetName}
                  onChange={(e) => setExcelSheetName(e.target.value)}
                  placeholder="Leave blank to read all sheets"
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  What is inside? (optional)
                </label>
                <input
                  type="text"
                  disabled={isCallActive || submitting}
                  value={excelDescription}
                  onChange={(e) => setExcelDescription(e.target.value)}
                  placeholder="e.g. Card pricing, stock, or order status"
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isCallActive || submitting || !excelFile}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
              >
                {submitting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                )}
                Upload &amp; Index Excel / CSV
              </button>
            </div>
          </form>
        )}

        {/* Form: WEBSITE URL */}
        {selectedAddType === 'url' && (
          <form onSubmit={handleAddUrl} className="space-y-3 pt-1">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Public Website URL
              </label>
              <input
                type="url"
                required
                disabled={isCallActive || submitting}
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://yourcompany.com/faq or https://help.yourcompany.com/shipping"
                className="w-full px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Display Title (optional)
                </label>
                <input
                  type="text"
                  disabled={isCallActive || submitting}
                  value={urlTitle}
                  onChange={(e) => setUrlTitle(e.target.value)}
                  placeholder="Auto-detected from page title"
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Purpose (optional)
                </label>
                <input
                  type="text"
                  disabled={isCallActive || submitting}
                  value={urlDescription}
                  onChange={(e) => setUrlDescription(e.target.value)}
                  placeholder="e.g. Live service pricing & SLA page"
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isCallActive || submitting || !urlInput.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
              >
                {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe className="w-3.5 h-3.5" />}
                Fetch &amp; Add URL
              </button>
            </div>
          </form>
        )}

        {/* Form: SQL DATABASE (LIVE) */}
        {selectedAddType === 'database' && (
          <form onSubmit={handleAddDatabase} className="space-y-4 pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Database Engine
                </label>
                <select
                  disabled={isCallActive || submitting}
                  value={dbEngine}
                  onChange={(e) => setDbEngine(e.target.value as DatabaseEngineType)}
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                >
                  <option value="sqlite">SQLite (Built-in / Ready)</option>
                  <option value="mysql">MySQL (AUTOMATION_MYSQL_URL)</option>
                  <option value="mssql">Microsoft SQL Server (AUTOMATION_MSSQL_URL)</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-slate-700">
                    Table for Live Lookups
                  </label>
                  <button
                    type="button"
                    onClick={() => void fetchDbTables(dbEngine)}
                    disabled={dbLoadingTables}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2563EB] hover:underline"
                  >
                    <RefreshCw className={`w-3 h-3 ${dbLoadingTables ? 'animate-spin' : ''}`} />
                    Refresh Tables
                  </button>
                </div>
                <select
                  disabled={isCallActive || submitting || dbLoadingTables || dbTables.length === 0}
                  value={dbSelectedTable}
                  onChange={(e) => handleSelectDbTable(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white disabled:opacity-60"
                >
                  {dbTables.length === 0 ? (
                    <option value="">
                      {dbLoadingTables ? 'Loading tables...' : 'No tables available'}
                    </option>
                  ) : (
                    dbTables.map((t) => (
                      <option key={t.name} value={t.name}>
                        {t.name} ({t.columns.length} columns)
                      </option>
                    ))
                  )}
                </select>
              </div>
            </div>

            {dbTablesError && (
              <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-800">
                {dbTablesError}
              </div>
            )}

            {activeTableInfo && (
              <div className="space-y-2 p-3.5 rounded-lg bg-[#F8F9FA] border border-slate-200">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-800">
                    Searchable Columns (matched when callers give name, phone, or order ID)
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">
                    PK: {activeTableInfo.primaryKey}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {activeTableInfo.columns.map((col) => {
                    const checked = dbSearchColumns.includes(col);
                    return (
                      <button
                        key={col}
                        type="button"
                        onClick={() => toggleSearchColumn(col)}
                        className={`px-2.5 py-1 text-[11px] font-mono rounded border transition-colors ${
                          checked
                            ? 'border-[#2563EB] bg-blue-50 text-blue-800 font-medium'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {col}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Source Label (optional)
                </label>
                <input
                  type="text"
                  disabled={isCallActive || submitting}
                  value={dbTitle}
                  onChange={(e) => setDbTitle(e.target.value)}
                  placeholder="e.g. Live Customer Order & Support Status DB"
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Description for the AI Agent
                </label>
                <input
                  type="text"
                  disabled={isCallActive || submitting}
                  value={dbDescription}
                  onChange={(e) => setDbDescription(e.target.value)}
                  placeholder="e.g. Check current printing/delivery status by customer name or phone"
                  className="w-full px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              {dbEngine === 'sqlite' ? (
                <button
                  type="button"
                  disabled={addingSampleRow}
                  onClick={() => void handleInsertSampleSqliteRow()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {addingSampleRow ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  Insert Sample SQLite Record
                </button>
              ) : (
                <span className="text-[11px] text-slate-500">
                  Queries run live via parameterized statements on the server.
                </span>
              )}

              <button
                type="submit"
                disabled={isCallActive || submitting || !dbSelectedTable}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
              >
                {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}
                Connect Live Database Table
              </button>
            </div>
          </form>
        )}

        {/* Form: GOOGLE SHEETS */}
        {selectedAddType === 'google_sheets' && (
          <form onSubmit={handleAddGoogleSheet} className="space-y-4 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-lg bg-[#F8F9FA] border border-slate-200">
              <div className="text-xs">
                <p className="font-medium text-slate-800">
                  {googleTokenReady
                    ? `Signed in to Google Sheets${googleEmail ? ` as ${googleEmail}` : ''}`
                    : 'Connect your Google Account to read status spreadsheets'}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Web calls query Google Sheets live; phone calls use the synced snapshot (re-sync anytime with 1 click).
                </p>
              </div>
              <button
                type="button"
                disabled={signingInGoogle || isCallActive}
                onClick={() => void handleSignInGoogle()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50 shrink-0"
              >
                {signingInGoogle ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Table2 className="w-3.5 h-3.5 text-emerald-600" />
                )}
                {googleTokenReady ? 'Switch Google Account' : 'Sign in with Google'}
              </button>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                disabled={isCallActive || submitting || !googleTokenReady}
                value={sheetUrlInput}
                onChange={(e) => setSheetUrlInput(e.target.value)}
                placeholder="Paste Google Sheets URL or Spreadsheet ID..."
                className="flex-1 px-3 py-2 text-xs font-mono bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white disabled:opacity-60"
              />
              <button
                type="button"
                disabled={isCallActive || loadingSheetMeta || !googleTokenReady || !sheetUrlInput.trim()}
                onClick={() => void handleLoadSpreadsheetTabs()}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50 shrink-0"
              >
                {loadingSheetMeta ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                Load Tabs
              </button>
            </div>

            {sheetMeta && (
              <div className="space-y-3 p-3.5 rounded-lg border border-emerald-200 bg-emerald-50/40">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Sheet Tab ({sheetMeta.title})
                    </label>
                    <select
                      value={selectedSheetTab}
                      onChange={(e) => setSelectedSheetTab(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB]"
                    >
                      {sheetMeta.sheets.map((s) => (
                        <option key={s.sheetId} value={s.title}>
                          {s.title}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Knowledge Source Title
                    </label>
                    <input
                      type="text"
                      value={sheetTitle}
                      onChange={(e) => setSheetTitle(e.target.value)}
                      placeholder="e.g. Support Order Status Tracker"
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Description for the AI Agent
                  </label>
                  <input
                    type="text"
                    value={sheetDescription}
                    onChange={(e) => setSheetDescription(e.target.value)}
                    placeholder="e.g. Look up customer order status, dispatch date, and tracking ID by order number or phone"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isCallActive || submitting || !sheetMeta || !selectedSheetTab}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
              >
                {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Table2 className="w-3.5 h-3.5" />}
                Connect &amp; Sync Google Sheet
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Connected Knowledge Sources List */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-semibold text-slate-900">
              Connected Knowledge Sources ({sources.length})
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              Toggle sources on/off, preview extracted data, or re-sync live websites, database schemas, and spreadsheets.
            </p>
          </div>
        </div>

        {loadingSources ? (
          <div className="py-8 flex items-center justify-center text-xs text-slate-500 gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading knowledge sources...
          </div>
        ) : sources.length === 0 ? (
          <div className="py-8 px-4 text-center rounded-lg border border-dashed border-slate-200 bg-[#F8F9FA]">
            <p className="text-xs font-medium text-slate-700">
              No PDFs, Excel/CSV files, URLs, Databases, or Google Sheets connected yet for {agent.name}.
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              Add a source above so callers can check their live status or get answers directly from your docs.
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {sources.map((src) => {
              const isBusy = busySourceId === src.id;
              const isExpanded = expandedSourceId === src.id;
              return (
                <div
                  key={src.id}
                  className={`rounded-lg border transition-colors ${
                    src.enabled
                      ? 'border-slate-200 bg-white'
                      : 'border-slate-200/80 bg-slate-50/70 opacity-75'
                  }`}
                >
                  <div className="p-3.5 flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {renderTypeBadge(src)}
                        <span className="text-xs font-semibold text-slate-900 truncate">
                          {src.title}
                        </span>
                        {!src.enabled && (
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">
                            Paused
                          </span>
                        )}
                      </div>

                      {src.description && (
                        <p className="text-xs text-slate-600">{src.description}</p>
                      )}

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                        {src.type === 'pdf' && (
                          <span>
                            {src.fileName} • {src.pageCount ?? 1} pg •{' '}
                            {src.charCount.toLocaleString()} chars
                          </span>
                        )}
                        {src.type === 'url' && (
                          <span className="inline-flex items-center gap-1">
                            {isSafeHttpUrl(src.url) ? (
                              <a
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[#2563EB] hover:underline inline-flex items-center gap-1 max-w-xs truncate"
                              >
                                {src.url}
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            ) : (
                              <span>{src.url}</span>
                            )}
                            <span>• {src.charCount.toLocaleString()} chars</span>
                          </span>
                        )}
                        {src.type === 'database' && (
                          <span className="font-mono">
                            Table: {src.dbTable} • Searchable:{' '}
                            {(src.dbSearchColumns ?? []).join(', ')}
                          </span>
                        )}
                        {src.type === 'google_sheets' && (
                          <span>
                            Tab: <strong className="font-medium text-slate-700">{src.sheetName}</strong> •{' '}
                            {src.sheetRowCount ?? 0} synced rows
                          </span>
                        )}
                        {src.type === 'excel' && (
                          <span>
                            {src.fileName} • {src.sheetName || 'Sheet1'} •{' '}
                            {src.sheetRowCount ?? 0} rows • {(src.sheetHeaders ?? []).length} cols
                          </span>
                        )}
                        {src.type === 'text_note' && (
                          <span>{src.charCount.toLocaleString()} chars</span>
                        )}
                        <span>• Updated {formatShortTime(src.lastSyncedAt)}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isCallActive || isBusy}
                        onClick={() => void handleToggleEnabled(src)}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors ${
                          src.enabled
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {src.enabled ? 'Active' : 'Enable'}
                      </button>

                      {(src.type === 'url' ||
                        src.type === 'database' ||
                        src.type === 'google_sheets') && (
                        <button
                          type="button"
                          title="Re-sync source"
                          disabled={isCallActive || isBusy}
                          onClick={() => void handleResyncSource(src)}
                          className="p-1.5 rounded border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                        </button>
                      )}

                      <button
                        type="button"
                        title="Preview content"
                        onClick={() =>
                          setExpandedSourceId((prev) => (prev === src.id ? null : src.id))
                        }
                        className="p-1.5 rounded border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                      >
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        title="Remove source"
                        disabled={isCallActive || isBusy}
                        onClick={() => void handleDeleteSource(src)}
                        className="p-1.5 rounded border border-slate-200 bg-white text-slate-500 hover:text-red-600 hover:border-red-200 hover:bg-red-50 disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="px-3.5 pb-3.5 pt-2 border-t border-slate-100 bg-[#F8F9FA]/70 rounded-b-lg">
                      {src.type === 'database' ? (
                        <div className="text-xs space-y-1.5">
                          <p className="font-medium text-slate-700">
                            All table columns ({(src.dbColumns ?? []).length}):
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {(src.dbColumns ?? []).map((col) => (
                              <span
                                key={col}
                                className="px-2 py-0.5 text-[11px] font-mono rounded bg-white border border-slate-200 text-slate-700"
                              >
                                {col}
                              </span>
                            ))}
                          </div>
                        </div>
                      ) : src.type === 'google_sheets' || src.type === 'excel' ? (
                        <div className="space-y-2 overflow-x-auto">
                          <p className="text-[11px] font-medium text-slate-600">
                            {src.type === 'excel' ? 'Uploaded' : 'Synced'} Preview (first {(src.sheetRowsPreview ?? []).length} rows):
                          </p>
                          {(src.sheetRowsPreview ?? []).length === 0 ? (
                            <p className="text-xs text-slate-500">No rows synced yet.</p>
                          ) : (
                            <table className="w-full text-left border-collapse text-[11px]">
                              <thead>
                                <tr className="border-b border-slate-200 text-slate-500">
                                  {(src.sheetHeaders ?? []).slice(0, 7).map((h) => (
                                    <th key={h} className="py-1 pr-3 font-medium">
                                      {h}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {(src.sheetRowsPreview ?? []).map((row, idx) => (
                                  <tr key={idx} className="border-b border-slate-100 text-slate-800">
                                    {(src.sheetHeaders ?? []).slice(0, 7).map((h) => (
                                      <td key={h} className="py-1 pr-3 max-w-[160px] truncate">
                                        {row[h] ?? ''}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </div>
                      ) : (
                        <pre className="text-[11px] font-mono text-slate-700 whitespace-pre-wrap max-h-48 overflow-y-auto leading-relaxed">
                          {(src.content ?? '').slice(0, 2500)}
                          {(src.content?.length ?? 0) > 2500 ? '\n… (truncated preview)' : ''}
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Support Lookup Tester */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div>
          <h4 className="text-sm font-semibold text-slate-900">
            Test Live Support Status &amp; Knowledge Lookup
          </h4>
          <p className="text-xs text-slate-500 mt-0.5">
            Run the exact live query your voice agent executes when a customer calls asking for their current status or policy details.
          </p>
        </div>

        <form onSubmit={handleTestLookup} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={testQuery}
            onChange={(e) => setTestQuery(e.target.value)}
            placeholder='Try a customer name, phone, order ID, or FAQ (e.g. "Karthik" or "9840112233")'
            className="flex-1 px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
          />
          <select
            value={testSourceFilter}
            onChange={(e) =>
              setTestSourceFilter(e.target.value as KnowledgeSourceType | 'all')
            }
            className="px-3 py-2 text-xs bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-[#2563EB]"
          >
            <option value="all">All Active Sources</option>
            <option value="database">SQL Databases</option>
            <option value="google_sheets">Google Sheets</option>
            <option value="excel">Excel / CSV Files</option>
            <option value="pdf">PDF Documents</option>
            <option value="url">Website URLs</option>
            <option value="text_note">Text Notes</option>
          </select>
          <button
            type="submit"
            disabled={testingLookup || !testQuery.trim() || enabledCount === 0}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-45 shrink-0"
          >
            {testingLookup ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Search className="w-3.5 h-3.5" />
            )}
            Test Lookup
          </button>
        </form>

        {testResult && (
          <div className="space-y-2.5 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
              <span>
                Checked <strong className="text-slate-800">{testResult.sourcesChecked}</strong>{' '}
                source(s) — found{' '}
                <strong className="text-slate-800">{testResult.matchCount}</strong> match(es)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {testResult.checkedSources.map((cs) => (
                  <span
                    key={cs.id}
                    className={`px-2 py-0.5 rounded border font-mono ${
                      cs.error
                        ? 'border-red-200 bg-red-50 text-red-700'
                        : 'border-slate-200 bg-slate-50 text-slate-600'
                    }`}
                  >
                    {cs.title}: {cs.error ? cs.error : `${cs.hits} (${cs.mode})`}
                  </span>
                ))}
              </div>
            </div>

            {testResult.matches.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No matching records or passages found for &ldquo;{testResult.query}&rdquo;.
              </p>
            ) : (
              <div className="space-y-2">
                {testResult.matches.map((m, idx) => (
                  <div
                    key={`${m.sourceId}-${idx}`}
                    className="p-3 rounded-lg bg-[#F8F9FA] border border-slate-200 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        {m.sourceTitle}
                      </span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                        {m.mode}
                      </span>
                    </div>
                    {m.record ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-1 text-[11px]">
                        {Object.entries(m.record)
                          .filter(([, v]) => v !== '')
                          .slice(0, 12)
                          .map(([k, v]) => (
                            <div key={k} className="truncate">
                              <span className="text-slate-500 font-mono">{k}: </span>
                              <span className="text-slate-900 font-medium">{v}</span>
                            </div>
                          ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                        {m.snippet}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Inline Quick Core Reference Notes (always supplied in system prompt) */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <button
          type="button"
          onClick={() => setShowCoreNotes((v) => !v)}
          className="w-full flex items-center justify-between gap-4 text-left"
        >
          <div>
            <h4 className="text-sm font-semibold text-slate-900">
              Always-On Core Business Notes
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              Quick inline facts (hours, address, core offerings) injected directly into every call turn.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs font-mono tabular-nums text-slate-400">
              {agent.knowledgeNotes.length.toLocaleString()} chars
            </span>
            {showCoreNotes ? (
              <ChevronUp className="w-4 h-4 text-slate-500" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-500" />
            )}
          </div>
        </button>

        {showCoreNotes && (
          <textarea
            rows={10}
            disabled={isCallActive}
            value={agent.knowledgeNotes}
            onChange={(e) => onUpdateKnowledgeNotes(e.target.value)}
            placeholder={`Example:\nHours: Mon–Fri 9:00 AM – 6:00 PM\nPricing: Standard Consultation ($75), Full Assessment ($150)\nPolicy: 24-hour notice required for cancellations.`}
            className="w-full px-4 py-3 text-sm leading-relaxed font-mono bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white disabled:opacity-60 transition-colors resize-y"
          />
        )}
      </div>
    </div>
  );
}
