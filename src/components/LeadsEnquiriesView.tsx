import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Flame,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  Users,
  Webhook,
  X,
} from 'lucide-react';
import {
  CustomerLead,
  LeadPipelineStage,
  LeadPriority,
  LeadSyncConfig,
  LeadSyncDeliveryResult,
  LeadSyncTargetType,
} from '../types/agent';

const PIPELINE_STAGES: LeadPipelineStage[] = [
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
];

const GOOGLE_SHEETS_APPS_SCRIPT = `function doPost(e) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  var body = JSON.parse(e.postData.contents || '{}');
  var lead = body.lead || {};

  if (sheet.getLastRow() === 0) {
    sheet.appendRow([
      'Timestamp', 'Event', 'Ref Code', 'Customer Name', 'Phone', 'WhatsApp',
      'Location', 'Language', 'Event Type', 'Event Date', 'Delivery Date',
      'Product', 'Product Code', 'Quantity', 'Budget (INR)', 'Printing Notes',
      'Pipeline Stage', 'Priority', 'BANT', 'Call Outcome', 'Callback Time',
      'Next Action', 'Source', 'Agent', 'Summary'
    ]);
  }

  sheet.appendRow([
    body.sentAt || new Date().toISOString(),
    body.event || 'lead.captured',
    lead.referenceCode || '',
    lead.customerName || '',
    lead.phoneNumber || '',
    lead.whatsappNumber || '',
    lead.location || '',
    lead.preferredLanguage || '',
    lead.eventType || '',
    lead.eventDate || '',
    lead.requiredDeliveryDate || '',
    lead.productInterest || '',
    lead.productCode || '',
    lead.quantity || '',
    lead.budgetInr || '',
    lead.printingRequirements || '',
    lead.pipelineStage || '',
    lead.priority || '',
    lead.bantScore !== null && lead.bantScore !== undefined ? lead.bantScore : '',
    lead.callOutcome || '',
    lead.callbackDateTime || '',
    lead.nextAction || '',
    lead.sourceChannel || '',
    lead.agentName || '',
    lead.summary || ''
  ]);

  return ContentService
    .createTextOutput(JSON.stringify({ ok: true, ref: lead.referenceCode || '' }))
    .setMimeType(ContentService.MimeType.JSON);
}`;

interface LeadsEnquiriesViewProps {
  leads: CustomerLead[];
  syncConfig: LeadSyncConfig;
  isLoading: boolean;
  onRefresh: () => void;
  onLeadsChange: (leads: CustomerLead[]) => void;
  onSyncConfigChange: (config: LeadSyncConfig) => void;
  onOpenRecording: (callId: string) => void;
  onOpenStudio: () => void;
}

interface LeadFormState {
  customerName: string;
  phoneNumber: string;
  whatsappNumber: string;
  location: string;
  preferredLanguage: string;
  eventType: string;
  eventDate: string;
  requiredDeliveryDate: string;
  productInterest: string;
  productCode: string;
  quantity: string;
  budgetInr: string;
  printingRequirements: string;
  pipelineStage: LeadPipelineStage;
  callOutcome: string;
  bantScore: string;
  callbackDateTime: string;
  nextAction: string;
  summary: string;
  optedOut: boolean;
}

const EMPTY_FORM: LeadFormState = {
  customerName: '',
  phoneNumber: '',
  whatsappNumber: '',
  location: '',
  preferredLanguage: 'Tamil',
  eventType: '',
  eventDate: '',
  requiredDeliveryDate: '',
  productInterest: '',
  productCode: '',
  quantity: '',
  budgetInr: '',
  printingRequirements: '',
  pipelineStage: 'New Lead',
  callOutcome: 'Interested',
  bantScore: '',
  callbackDateTime: '',
  nextAction: '',
  summary: '',
  optedOut: false,
};

function leadToForm(lead: CustomerLead): LeadFormState {
  return {
    customerName: lead.customerName,
    phoneNumber: lead.phoneNumber,
    whatsappNumber: lead.whatsappNumber,
    location: lead.location,
    preferredLanguage: lead.preferredLanguage || 'Tamil',
    eventType: lead.eventType,
    eventDate: lead.eventDate,
    requiredDeliveryDate: lead.requiredDeliveryDate,
    productInterest: lead.productInterest,
    productCode: lead.productCode,
    quantity: lead.quantity !== null ? String(lead.quantity) : '',
    budgetInr: lead.budgetInr,
    printingRequirements: lead.printingRequirements,
    pipelineStage: lead.pipelineStage,
    callOutcome: lead.callOutcome,
    bantScore: lead.bantScore !== null ? String(lead.bantScore) : '',
    callbackDateTime: lead.callbackDateTime,
    nextAction: lead.nextAction,
    summary: lead.summary,
    optedOut: lead.optedOut,
  };
}

function formatShortDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function priorityColorClass(priority: LeadPriority): string {
  switch (priority) {
    case 'Hot':
      return 'text-[#DC2626]';
    case 'Warm':
      return 'text-[#D97706]';
    case 'Cold':
      return 'text-slate-500';
    default:
      return 'text-slate-400';
  }
}

function syncStatusMeta(status: CustomerLead['syncStatus']): {
  label: string;
  colorClass: string;
} {
  switch (status) {
    case 'synced':
      return { label: 'Synced', colorClass: 'text-[#16A34A]' };
    case 'failed':
      return { label: 'Sync Failed', colorClass: 'text-[#DC2626]' };
    case 'pending':
      return { label: 'Syncing', colorClass: 'text-[#D97706]' };
    default:
      return { label: 'Local Only', colorClass: 'text-slate-400' };
  }
}

export function LeadsEnquiriesView({
  leads,
  syncConfig,
  isLoading,
  onRefresh,
  onLeadsChange,
  onSyncConfigChange,
  onOpenRecording,
  onOpenStudio,
}: LeadsEnquiriesViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [stageFilter, setStageFilter] = useState<string>('All');
  const [priorityFilter, setPriorityFilter] = useState<string>('All');
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(
    leads[0]?.id ?? null
  );

  // Sync panel state
  const [showSyncPanel, setShowSyncPanel] = useState(false);
  const [syncTargetType, setSyncTargetType] = useState<LeadSyncTargetType>(
    syncConfig.targetType
  );
  const [syncUrl, setSyncUrl] = useState(syncConfig.webhookUrl);
  const [syncEnabled, setSyncEnabled] = useState(syncConfig.enabled);
  const [syncAutoCapture, setSyncAutoCapture] = useState(
    syncConfig.autoSyncOnCapture
  );
  const [syncHeaderName, setSyncHeaderName] = useState(
    syncConfig.customHeaderName || 'X-Webhook-Secret'
  );
  const [syncSaving, setSyncSaving] = useState(false);
  const [syncTesting, setSyncTesting] = useState(false);
  const [syncBulkRunning, setSyncBulkRunning] = useState(false);
  const [syncNotice, setSyncNotice] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [copiedScript, setCopiedScript] = useState(false);

  // Inspector inline notes & single sync state
  const [notesDraft, setNotesDraft] = useState('');
  const [notesSaving, setNotesSaving] = useState(false);
  const [notesSavedToast, setNotesSavedToast] = useState(false);
  const [syncingLeadId, setSyncingLeadId] = useState<string | null>(null);
  const [inspectorFeedback, setInspectorFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Add / Edit Modal state
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [formState, setFormState] = useState<LeadFormState>(EMPTY_FORM);
  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setSyncTargetType(syncConfig.targetType);
    setSyncUrl(syncConfig.webhookUrl);
    setSyncEnabled(syncConfig.enabled);
    setSyncAutoCapture(syncConfig.autoSyncOnCapture);
    setSyncHeaderName(syncConfig.customHeaderName || 'X-Webhook-Secret');
  }, [syncConfig]);

  const filteredLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return leads.filter((lead) => {
      if (stageFilter !== 'All' && lead.pipelineStage !== stageFilter) {
        return false;
      }
      if (priorityFilter !== 'All' && lead.priority !== priorityFilter) {
        return false;
      }
      if (!q) return true;
      return [
        lead.referenceCode,
        lead.customerName,
        lead.phoneNumber,
        lead.whatsappNumber,
        lead.location,
        lead.eventType,
        lead.productInterest,
        lead.productCode,
        lead.budgetInr,
        lead.summary,
        lead.nextAction,
        lead.callOutcome,
        lead.agentName,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [leads, priorityFilter, searchQuery, stageFilter]);

  const selectedLead = useMemo(() => {
    if (filteredLeads.length === 0) return null;
    return (
      filteredLeads.find((l) => l.id === selectedLeadId) ?? filteredLeads[0]
    );
  }, [filteredLeads, selectedLeadId]);

  useEffect(() => {
    if (selectedLead) {
      setSelectedLeadId(selectedLead.id);
      setNotesDraft(selectedLead.summary || '');
      setInspectorFeedback(null);
    }
  }, [selectedLead?.id]);

  // Operational KPIs
  const stats = useMemo(() => {
    const total = leads.length;
    const liveCaptured = leads.filter(
      (l) => l.sourceChannel === 'web' || l.sourceChannel === 'telecmi'
    ).length;
    const hotCount = leads.filter(
      (l) =>
        l.priority === 'Hot' ||
        l.pipelineStage === 'Quotation Requested' ||
        l.pipelineStage === 'Order Requested'
    ).length;
    const callbackCount = leads.filter(
      (l) =>
        l.pipelineStage === 'Callback Scheduled' ||
        Boolean(l.callbackDateTime.trim())
    ).length;
    const syncedCount = leads.filter((l) => l.syncStatus === 'synced').length;
    const failedSyncCount = leads.filter((l) => l.syncStatus === 'failed').length;
    return {
      total,
      liveCaptured,
      hotCount,
      callbackCount,
      syncedCount,
      failedSyncCount,
    };
  }, [leads]);

  const handleSaveSyncConfig = async (e: FormEvent) => {
    e.preventDefault();
    setSyncSaving(true);
    setSyncNotice(null);
    try {
      const res = await fetch('/api/leads/sync/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: syncEnabled,
          targetType: syncTargetType,
          webhookUrl: syncUrl.trim(),
          autoSyncOnCapture: syncAutoCapture,
          customHeaderName: syncHeaderName.trim() || 'X-Webhook-Secret',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not save webhook sync settings.');
      }
      if (data.config) {
        onSyncConfigChange(data.config as LeadSyncConfig);
      }
      setSyncNotice({
        ok: true,
        message: 'External webhook sync settings saved.',
      });
    } catch (err) {
      setSyncNotice({
        ok: false,
        message:
          err instanceof Error ? err.message : 'Failed to save sync settings.',
      });
    } finally {
      setSyncSaving(false);
    }
  };

  const handleTestSync = async () => {
    setSyncTesting(true);
    setSyncNotice(null);
    try {
      // Save current URL/settings first if user edited the input
      const saveRes = await fetch('/api/leads/sync/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: syncEnabled,
          targetType: syncTargetType,
          webhookUrl: syncUrl.trim(),
          autoSyncOnCapture: syncAutoCapture,
          customHeaderName: syncHeaderName.trim() || 'X-Webhook-Secret',
        }),
      });
      const saveData = await saveRes.json();
      if (!saveRes.ok) {
        throw new Error(saveData.error || 'Invalid webhook URL.');
      }
      if (saveData.config) {
        onSyncConfigChange(saveData.config as LeadSyncConfig);
      }

      const res = await fetch('/api/leads/sync/test', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Test delivery failed.');
      }
      if (data.config) {
        onSyncConfigChange(data.config as LeadSyncConfig);
      }
      const result = data.result as LeadSyncDeliveryResult | undefined;
      setSyncNotice({
        ok: Boolean(result?.ok),
        message: result
          ? `${result.message} (${result.latencyMs}ms)`
          : 'Test payload sent.',
      });
    } catch (err) {
      setSyncNotice({
        ok: false,
        message: err instanceof Error ? err.message : 'Test webhook failed.',
      });
    } finally {
      setSyncTesting(false);
    }
  };

  const handleSyncAll = async () => {
    setSyncBulkRunning(true);
    setSyncNotice(null);
    try {
      const res = await fetch('/api/leads/sync-all', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Bulk sync failed.');
      }
      if (Array.isArray(data.leads)) {
        onLeadsChange(data.leads as CustomerLead[]);
      }
      setSyncNotice({
        ok: data.failedCount === 0,
        message:
          data.attempted === 0
            ? 'All leads are already synced.'
            : `Synced ${data.syncedCount} of ${data.attempted} leads${
                data.failedCount > 0 ? ` (${data.failedCount} failed)` : ''
              }.`,
      });
    } catch (err) {
      setSyncNotice({
        ok: false,
        message: err instanceof Error ? err.message : 'Bulk sync failed.',
      });
    } finally {
      setSyncBulkRunning(false);
    }
  };

  const handleCopyAppsScript = async () => {
    try {
      await navigator.clipboard.writeText(GOOGLE_SHEETS_APPS_SCRIPT);
      setCopiedScript(true);
      window.setTimeout(() => setCopiedScript(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleInlineStageChange = async (
    leadId: string,
    newStage: LeadPipelineStage
  ) => {
    try {
      const res = await fetch(`/api/leads/${encodeURIComponent(leadId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pipelineStage: newStage }),
      });
      const data = await res.json();
      if (res.ok && data.lead) {
        onLeadsChange(
          leads.map((l) => (l.id === leadId ? (data.lead as CustomerLead) : l))
        );
      }
    } catch {
      // ignore transient error
    }
  };

  const handleSaveNotes = async () => {
    if (!selectedLead) return;
    setNotesSaving(true);
    try {
      const res = await fetch(
        `/api/leads/${encodeURIComponent(selectedLead.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ summary: notesDraft }),
        }
      );
      const data = await res.json();
      if (res.ok && data.lead) {
        onLeadsChange(
          leads.map((l) =>
            l.id === selectedLead.id ? (data.lead as CustomerLead) : l
          )
        );
        setNotesSavedToast(true);
        window.setTimeout(() => setNotesSavedToast(false), 1800);
      }
    } finally {
      setNotesSaving(false);
    }
  };

  const handleSyncSingleLead = async (leadId: string) => {
    setSyncingLeadId(leadId);
    setInspectorFeedback(null);
    try {
      const res = await fetch(
        `/api/leads/${encodeURIComponent(leadId)}/sync`,
        { method: 'POST' }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not sync lead.');
      }
      if (data.lead) {
        onLeadsChange(
          leads.map((l) => (l.id === leadId ? (data.lead as CustomerLead) : l))
        );
      }
      const result = data.result as LeadSyncDeliveryResult | null;
      setInspectorFeedback({
        ok: Boolean(result?.ok),
        message: result?.message || 'Lead pushed to webhook.',
      });
    } catch (err) {
      setInspectorFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Webhook sync failed.',
      });
    } finally {
      setSyncingLeadId(null);
    }
  };

  const handleDeleteLead = async (leadId: string) => {
    try {
      const res = await fetch(`/api/leads/${encodeURIComponent(leadId)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        const remaining = leads.filter((l) => l.id !== leadId);
        onLeadsChange(remaining);
        if (selectedLeadId === leadId) {
          setSelectedLeadId(remaining[0]?.id ?? null);
        }
      }
    } catch {
      // ignore error
    }
  };

  const openCreateModal = () => {
    setFormState(EMPTY_FORM);
    setFormError(null);
    setModalMode('create');
  };

  const openEditModal = (lead: CustomerLead) => {
    setFormState(leadToForm(lead));
    setFormError(null);
    setModalMode('edit');
  };

  const handleSubmitForm = async (e: FormEvent) => {
    e.preventDefault();
    if (!formState.customerName.trim() && !formState.phoneNumber.trim()) {
      setFormError('Enter at least a customer name or phone number.');
      return;
    }

    setFormSaving(true);
    setFormError(null);
    try {
      const payload = {
        customerName: formState.customerName.trim(),
        phoneNumber: formState.phoneNumber.trim(),
        whatsappNumber: formState.whatsappNumber.trim(),
        location: formState.location.trim(),
        preferredLanguage: formState.preferredLanguage.trim() || 'Tamil',
        eventType: formState.eventType.trim(),
        eventDate: formState.eventDate.trim(),
        requiredDeliveryDate: formState.requiredDeliveryDate.trim(),
        productInterest: formState.productInterest.trim(),
        productCode: formState.productCode.trim(),
        quantity: formState.quantity.trim()
          ? Number(formState.quantity)
          : null,
        budgetInr: formState.budgetInr.trim(),
        printingRequirements: formState.printingRequirements.trim(),
        pipelineStage: formState.pipelineStage,
        callOutcome: formState.callOutcome.trim() || 'Interested',
        bantScore: formState.bantScore.trim()
          ? Number(formState.bantScore)
          : null,
        callbackDateTime: formState.callbackDateTime.trim(),
        nextAction: formState.nextAction.trim(),
        summary: formState.summary.trim(),
        optedOut: formState.optedOut,
      };

      if (modalMode === 'edit' && selectedLead) {
        const res = await fetch(
          `/api/leads/${encodeURIComponent(selectedLead.id)}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          }
        );
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Could not update lead.');
        }
        if (data.lead) {
          const updated = data.lead as CustomerLead;
          onLeadsChange(leads.map((l) => (l.id === updated.id ? updated : l)));
          setNotesDraft(updated.summary);
        }
      } else {
        const res = await fetch('/api/leads', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Could not create lead.');
        }
        if (data.lead) {
          const created = data.lead as CustomerLead;
          const exists = leads.some((l) => l.id === created.id);
          onLeadsChange(
            exists
              ? leads.map((l) => (l.id === created.id ? created : l))
              : [created, ...leads]
          );
          setSelectedLeadId(created.id);
          setNotesDraft(created.summary);
        }
      }

      setModalMode(null);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Unable to save lead record.'
      );
    } finally {
      setFormSaving(false);
    }
  };

  const handleExportCsv = useCallback(() => {
    const qs =
      stageFilter !== 'All'
        ? `?stage=${encodeURIComponent(stageFilter)}`
        : '';
    const link = document.createElement('a');
    link.href = `/api/leads/export.csv${qs}`;
    link.download = '';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }, [stageFilter]);

  return (
    <main className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#F8F9FA]">
      {/* Scrollable header + KPI strip + optional sync drawer */}
      <div className="px-4 sm:px-6 pt-5 pb-4 border-b border-slate-200 bg-white shrink-0 space-y-4 overflow-y-auto max-h-[55vh] xl:max-h-none">
        {/* Top Row: KPI Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-lg border border-slate-200 bg-[#F8F9FA] px-4 py-3">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Captured Leads</span>
              <Users className="w-3.5 h-3.5 text-slate-400" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-2xl font-semibold tracking-tight text-slate-900 font-mono tabular-nums">
                {stats.total}
              </span>
              <span className="text-xs text-slate-500">
                {stats.liveCaptured} from live calls
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-[#F8F9FA] px-4 py-3">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Hot &amp; Quotations</span>
              <Flame className="w-3.5 h-3.5 text-[#DC2626]" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-2xl font-semibold tracking-tight text-slate-900 font-mono tabular-nums">
                {stats.hotCount}
              </span>
              <span className="text-xs text-slate-500">priority follow-up</span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-[#F8F9FA] px-4 py-3">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Callbacks &amp; Visits</span>
              <CalendarClock className="w-3.5 h-3.5 text-[#2563EB]" />
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-2xl font-semibold tracking-tight text-slate-900 font-mono tabular-nums">
                {stats.callbackCount}
              </span>
              <span className="text-xs text-slate-500">scheduled (IST)</span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-[#F8F9FA] px-4 py-3">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>External Sync</span>
              <Webhook
                className={`w-3.5 h-3.5 ${
                  syncConfig.enabled ? 'text-[#16A34A]' : 'text-slate-400'
                }`}
              />
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <div className="flex items-baseline gap-2 min-w-0">
                <span className="text-sm font-semibold text-slate-900 truncate">
                  {syncConfig.enabled ? 'Auto-Sync On' : 'Standby'}
                </span>
                <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                  {stats.syncedCount} synced
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowSyncPanel((v) => !v)}
                className="text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8] whitespace-nowrap shrink-0"
              >
                {showSyncPanel ? 'Hide' : 'Configure'}
              </button>
            </div>
          </div>
        </div>

        {/* Filter & Action Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, phone, card code, event..."
                aria-label="Search captured leads"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white transition-colors"
              />
            </div>

            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              aria-label="Filter by pipeline stage"
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-[#2563EB]"
            >
              <option value="All">All Stages</option>
              {PIPELINE_STAGES.map((stage) => (
                <option key={stage} value={stage}>
                  {stage}
                </option>
              ))}
            </select>

            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              aria-label="Filter by lead priority"
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-[#2563EB]"
            >
              <option value="All">All Priorities</option>
              <option value="Hot">Hot</option>
              <option value="Warm">Warm</option>
              <option value="Cold">Cold</option>
              <option value="Unscored">Unscored</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`}
              />
              Refresh
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={leads.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>

            <button
              type="button"
              onClick={() => setShowSyncPanel((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                showSyncPanel
                  ? 'border-[#2563EB] bg-blue-50/70 text-[#2563EB]'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Webhook className="w-3.5 h-3.5" />
              External Sync
            </button>

            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Lead
            </button>
          </div>
        </div>

        {/* Collapsible External Sync Configuration Panel (Google Sheets / CRM / ERP Webhook) */}
        {showSyncPanel && (
          <div className="rounded-lg border border-slate-200 bg-[#F8F9FA] p-4 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  External Webhook Sync (Google Sheets &amp; CRM / ERP)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Automatically forward every lead captured live by Priya to a
                  Google Sheets Web App, Zapier/Make flow, or your CRM/ERP
                  HTTPS endpoint.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSyncPanel(false)}
                aria-label="Close external sync panel"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveSyncConfig}
              className="grid grid-cols-1 lg:grid-cols-12 gap-3"
            >
              <div className="lg:col-span-3">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Destination Type
                </label>
                <select
                  value={syncTargetType}
                  onChange={(e) =>
                    setSyncTargetType(e.target.value as LeadSyncTargetType)
                  }
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-[#2563EB]"
                >
                  <option value="google_sheets">
                    Google Sheets (Apps Script)
                  </option>
                  <option value="crm_webhook">Custom CRM / ERP Webhook</option>
                  <option value="zapier_make">Zapier / Make / n8n</option>
                </select>
              </div>

              <div className="lg:col-span-6">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  HTTPS Webhook URL
                </label>
                <input
                  type="url"
                  value={syncUrl}
                  onChange={(e) => setSyncUrl(e.target.value)}
                  placeholder={
                    syncTargetType === 'google_sheets'
                      ? 'https://script.google.com/macros/s/.../exec'
                      : 'https://your-crm.example.com/webhooks/leads'
                  }
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 font-mono focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              <div className="lg:col-span-3">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Secret Header Name
                </label>
                <input
                  type="text"
                  value={syncHeaderName}
                  onChange={(e) => setSyncHeaderName(e.target.value)}
                  placeholder="X-Webhook-Secret"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-900 font-mono focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              <div className="lg:col-span-12 flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-5 text-xs text-slate-700">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={syncEnabled}
                      onChange={(e) => setSyncEnabled(e.target.checked)}
                      className="rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                    />
                    Enable external sync
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={syncAutoCapture}
                      onChange={(e) => setSyncAutoCapture(e.target.checked)}
                      className="rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                    />
                    Auto-push immediately when Priya captures a lead
                  </label>
                  <span className="text-[11px] text-slate-500">
                    Optional auth secret:{' '}
                    <span className="font-mono text-slate-700">
                      LEAD_WEBHOOK_SECRET
                    </span>{' '}
                    ({syncConfig.hasSecretEnv ? 'Configured in Secrets' : 'Not set'})
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={syncSaving}
                    className="px-3.5 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {syncSaving ? 'Saving...' : 'Save Settings'}
                  </button>
                  <button
                    type="button"
                    onClick={handleTestSync}
                    disabled={syncTesting || !syncUrl.trim()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {syncTesting ? 'Testing...' : 'Send Test Payload'}
                  </button>
                  <button
                    type="button"
                    onClick={handleSyncAll}
                    disabled={syncBulkRunning || !syncConfig.webhookUrl}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        syncBulkRunning ? 'animate-spin' : ''
                      }`}
                    />
                    Sync Unsynced Leads
                  </button>
                </div>
              </div>
            </form>

            {syncNotice && (
              <div
                className={`flex items-center gap-2 text-xs px-3 py-2 rounded-md border ${
                  syncNotice.ok
                    ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800'
                    : 'bg-red-50/70 border-red-200 text-red-700'
                }`}
              >
                {syncNotice.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{syncNotice.message}</span>
              </div>
            )}

            {syncTargetType === 'google_sheets' && (
              <div className="rounded-md border border-slate-200 bg-white p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-800">
                    Google Sheets Quick Setup (3 steps · No OAuth required)
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyAppsScript}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                  >
                    {copiedScript ? (
                      <>
                        <Check className="w-3 h-3 text-[#16A34A]" />
                        Copied Script
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Copy Apps Script
                      </>
                    )}
                  </button>
                </div>
                <ol className="text-[11px] text-slate-600 list-decimal list-inside space-y-0.5">
                  <li>
                    Open your Google Sheet and click{' '}
                    <span className="font-medium text-slate-800">
                      Extensions &rarr; Apps Script
                    </span>
                    .
                  </li>
                  <li>
                    Paste the copied script, click{' '}
                    <span className="font-medium text-slate-800">
                      Deploy &rarr; New deployment &rarr; Web app
                    </span>{' '}
                    (Execute as: Me, Access: Anyone).
                  </li>
                  <li>
                    Copy the generated{' '}
                    <span className="font-mono text-slate-800">
                      https://script.google.com/macros/s/.../exec
                    </span>{' '}
                    URL into the field above and click{' '}
                    <span className="font-medium text-slate-800">
                      Send Test Payload
                    </span>
                    .
                  </li>
                </ol>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Main Master-Detail Split */}
      {leads.length === 0 ? (
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full text-center bg-white border border-slate-200 rounded-xl p-8 space-y-3">
            <Users className="w-8 h-8 text-slate-400 mx-auto" />
            <h2 className="text-base font-semibold text-slate-900">
              No customer leads captured yet
            </h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              Start a live voice call with Priya and share an enquiry (name,
              phone number, event date, card style, or quantity). Priya will
              capture and store the lead here in real time before the call ends,
              or you can add a lead manually.
            </p>
            <div className="pt-2 flex items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={onOpenStudio}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8]"
              >
                <Phone className="w-3.5 h-3.5" />
                Test Live Capture Call
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Lead Manually
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col xl:flex-row min-h-0 overflow-hidden">
          {/* Left / Top: Leads Table */}
          <div className="xl:w-[54%] 2xl:w-[56%] max-h-[270px] xl:max-h-none border-b xl:border-b-0 xl:border-r border-slate-200 bg-white overflow-y-auto shrink-0">
            {filteredLeads.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No leads match the current search or filter criteria.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-[#F8F9FA] border-b border-slate-200 z-10">
                  <tr className="text-[11px] font-medium text-slate-500">
                    <th className="py-2.5 pl-4 pr-3">Customer</th>
                    <th className="py-2.5 px-3">Requirement</th>
                    <th className="py-2.5 px-3">Stage &amp; Priority</th>
                    <th className="py-2.5 pl-3 pr-4 text-right">Sync / Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredLeads.map((lead) => {
                    const isSelected = selectedLead?.id === lead.id;
                    const syncMeta = syncStatusMeta(lead.syncStatus);
                    return (
                      <tr
                        key={lead.id}
                        onClick={() => setSelectedLeadId(lead.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-blue-50/60'
                            : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="py-3 pl-4 pr-3 align-top">
                          <div className="font-medium text-slate-900 truncate max-w-[180px]">
                            {lead.customerName}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                            {lead.phoneNumber || 'No phone'}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {lead.referenceCode} ·{' '}
                            {lead.sourceChannel === 'telecmi'
                              ? 'TeleCMI'
                              : lead.sourceChannel === 'web'
                              ? 'Web Call'
                              : 'Manual'}
                          </div>
                        </td>

                        <td className="py-3 px-3 align-top">
                          <div className="text-slate-800 truncate max-w-[200px]">
                            {lead.eventType ||
                              lead.productInterest ||
                              lead.callOutcome ||
                              'General enquiry'}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 truncate max-w-[200px]">
                            {[
                              lead.productCode,
                              lead.quantity ? `${lead.quantity} cards` : '',
                              lead.budgetInr,
                            ]
                              .filter(Boolean)
                              .join(' · ') || 'Details pending'}
                          </div>
                        </td>

                        <td className="py-3 px-3 align-top">
                          <div className="font-medium text-slate-800 whitespace-nowrap">
                            {lead.pipelineStage}
                          </div>
                          <div className="text-[11px] mt-0.5 whitespace-nowrap">
                            <span
                              className={`font-medium ${priorityColorClass(
                                lead.priority
                              )}`}
                            >
                              {lead.priority}
                            </span>
                            {lead.bantScore !== null && (
                              <span className="text-slate-400 font-mono tabular-nums">
                                {' '}
                                · BANT {lead.bantScore}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3 pl-3 pr-4 align-top text-right whitespace-nowrap">
                          <div
                            className={`text-[11px] font-medium ${syncMeta.colorClass}`}
                          >
                            {syncMeta.label}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                            {formatShortDateTime(lead.updatedAt)}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* Right / Bottom: Lead Inspector */}
          <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
            {selectedLead ? (
              <div className="max-w-2xl mx-auto space-y-5">
                {/* Lead Identity & Quick Actions */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h2 className="text-lg font-semibold text-slate-900 truncate">
                          {selectedLead.customerName}
                        </h2>
                        {selectedLead.optedOut && (
                          <span className="text-xs font-medium text-[#DC2626]">
                            · Opted Out
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        <span className="font-mono text-slate-700">
                          {selectedLead.referenceCode}
                        </span>{' '}
                        · Agent: {selectedLead.agentName} ·{' '}
                        {selectedLead.preferredLanguage || 'Tamil'} · Captured{' '}
                        {formatShortDateTime(selectedLead.createdAt)}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {selectedLead.sourceCallId && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenRecording(selectedLead.sourceCallId!)
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Call Recording
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditModal(selectedLead)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSyncSingleLead(selectedLead.id)}
                        disabled={syncingLeadId === selectedLead.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-[#2563EB] hover:bg-blue-50/50 disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {syncingLeadId === selectedLead.id
                          ? 'Syncing...'
                          : 'Sync Now'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteLead(selectedLead.id)}
                        aria-label="Delete lead"
                        className="p-1.5 rounded-md border border-slate-200 text-slate-400 hover:text-[#DC2626] hover:border-red-200 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {inspectorFeedback && (
                    <div
                      className={`text-xs px-3 py-2 rounded-md border flex items-center gap-2 ${
                        inspectorFeedback.ok
                          ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800'
                          : 'bg-red-50/70 border-red-200 text-red-700'
                      }`}
                    >
                      {inspectorFeedback.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{inspectorFeedback.message}</span>
                    </div>
                  )}

                  {/* Pipeline Stage + Priority + External Sync Row */}
                  <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 mb-1">
                        Pipeline Stage
                      </label>
                      <select
                        value={selectedLead.pipelineStage}
                        onChange={(e) =>
                          handleInlineStageChange(
                            selectedLead.id,
                            e.target.value as LeadPipelineStage
                          )
                        }
                        className="w-full px-2.5 py-1.5 text-xs font-medium bg-[#F8F9FA] border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-[#2563EB]"
                      >
                        {PIPELINE_STAGES.map((stage) => (
                          <option key={stage} value={stage}>
                            {stage}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <div className="text-[11px] font-medium text-slate-500 mb-1">
                        Lead Priority &amp; BANT
                      </div>
                      <div className="text-xs font-medium text-slate-900 py-1.5">
                        <span
                          className={priorityColorClass(selectedLead.priority)}
                        >
                          {selectedLead.priority}
                        </span>
                        <span className="text-slate-400 font-mono tabular-nums">
                          {' '}
                          ·{' '}
                          {selectedLead.bantScore !== null
                            ? `${selectedLead.bantScore}/100`
                            : 'Not scored'}
                        </span>
                      </div>
                    </div>

                    <div>
                      <div className="text-[11px] font-medium text-slate-500 mb-1">
                        External Webhook Sync
                      </div>
                      <div className="text-xs py-1.5">
                        <span
                          className={`font-medium ${
                            syncStatusMeta(selectedLead.syncStatus).colorClass
                          }`}
                        >
                          {syncStatusMeta(selectedLead.syncStatus).label}
                        </span>
                        {selectedLead.lastSyncedAt && (
                          <span className="text-slate-400 font-mono text-[11px]">
                            {' '}
                            · {formatShortDateTime(selectedLead.lastSyncedAt)}
                          </span>
                        )}
                      </div>
                      {selectedLead.lastSyncError && (
                        <p className="text-[11px] text-[#DC2626] mt-0.5 break-words">
                          {selectedLead.lastSyncError}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Structured Customer & Requirement Fields */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Captured Customer &amp; Enquiry Details
                  </h3>
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-xs">
                    <div>
                      <dt className="text-slate-400">Primary Phone</dt>
                      <dd className="text-slate-900 font-mono tabular-nums mt-0.5">
                        {selectedLead.phoneNumber || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">WhatsApp Number</dt>
                      <dd className="text-slate-900 font-mono tabular-nums mt-0.5">
                        {selectedLead.whatsappNumber ||
                          selectedLead.phoneNumber ||
                          '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Location</dt>
                      <dd className="text-slate-900 mt-0.5">
                        {selectedLead.location || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Call Outcome</dt>
                      <dd className="text-slate-900 mt-0.5">
                        {selectedLead.callOutcome || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Event / Occasion</dt>
                      <dd className="text-slate-900 mt-0.5">
                        {[selectedLead.eventType, selectedLead.eventDate]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Required Delivery Date</dt>
                      <dd className="text-slate-900 font-mono tabular-nums mt-0.5">
                        {selectedLead.requiredDeliveryDate || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">
                        Product Interest / Code
                      </dt>
                      <dd className="text-slate-900 mt-0.5">
                        {[selectedLead.productInterest, selectedLead.productCode]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Quantity &amp; Budget</dt>
                      <dd className="text-slate-900 font-mono tabular-nums mt-0.5">
                        {[
                          selectedLead.quantity
                            ? `${selectedLead.quantity.toLocaleString()} cards`
                            : '',
                          selectedLead.budgetInr,
                        ]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-slate-400">
                        Printing &amp; Customization Notes
                      </dt>
                      <dd className="text-slate-900 mt-0.5">
                        {selectedLead.printingRequirements || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">
                        Scheduled Callback / Visit
                      </dt>
                      <dd className="text-slate-900 font-mono tabular-nums mt-0.5">
                        {selectedLead.callbackDateTime || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-400">Next Action</dt>
                      <dd className="text-slate-900 mt-0.5">
                        {selectedLead.nextAction || '—'}
                      </dd>
                    </div>
                  </dl>
                </div>

                {/* Editable Call / Lead Summary */}
                <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Summary &amp; Sales Notes
                    </h3>
                    <button
                      type="button"
                      onClick={handleSaveNotes}
                      disabled={
                        notesSaving || notesDraft === selectedLead.summary
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      {notesSavedToast ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                          Saved
                        </>
                      ) : notesSaving ? (
                        'Saving...'
                      ) : (
                        'Save Notes'
                      )}
                    </button>
                  </div>
                  <textarea
                    rows={4}
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    placeholder="Add call notes, quotation details, or follow-up reminders..."
                    className="w-full px-3 py-2 text-xs text-slate-900 bg-[#F8F9FA] border border-slate-200 rounded-lg focus:outline-none focus:border-[#2563EB] focus:bg-white"
                  />
                </div>

                {/* Live Tool Capture Trail */}
                {selectedLead.toolEvents.length > 0 && (
                  <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Live Agent Capture Activity
                    </h3>
                    <div className="divide-y divide-slate-100">
                      {selectedLead.toolEvents.map((evt) => (
                        <div
                          key={evt.id}
                          className="py-2 first:pt-0 last:pb-0 flex items-start justify-between gap-3 text-xs"
                        >
                          <div>
                            <span className="font-mono text-slate-800">
                              {evt.toolName}
                            </span>
                            {evt.referenceId && (
                              <span className="text-slate-400 font-mono">
                                {' '}
                                · {evt.referenceId}
                              </span>
                            )}
                            <p className="text-slate-500 mt-0.5">
                              {evt.summary}
                            </p>
                          </div>
                          <span className="text-[11px] font-mono tabular-nums text-slate-400 whitespace-nowrap shrink-0">
                            {formatShortDateTime(evt.timestamp)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                Select a lead to inspect captured details.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Create / Edit Lead Modal */}
      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                {modalMode === 'edit' ? 'Edit Customer Lead' : 'Add New Lead'}
              </h2>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                aria-label="Close modal"
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSubmitForm}
              className="flex-1 overflow-y-auto p-5 space-y-4"
            >
              {formError && (
                <div className="text-xs px-3 py-2 rounded-md border border-red-200 bg-red-50 text-red-700">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Customer Name *
                  </label>
                  <input
                    type="text"
                    value={formState.customerName}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        customerName: e.target.value,
                      }))
                    }
                    placeholder="e.g. Karthik Sundaram"
                    className="w-full px-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Phone Number *
                  </label>
                  <input
                    type="text"
                    value={formState.phoneNumber}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        phoneNumber: e.target.value,
                      }))
                    }
                    placeholder="+91 98765 43210"
                    className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    WhatsApp Number
                  </label>
                  <input
                    type="text"
                    value={formState.whatsappNumber}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        whatsappNumber: e.target.value,
                      }))
                    }
                    placeholder="If different from primary phone"
                    className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Location
                  </label>
                  <input
                    type="text"
                    value={formState.location}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, location: e.target.value }))
                    }
                    placeholder="Vellore, Chennai, Ranipet..."
                    className="w-full px-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Event / Occasion
                  </label>
                  <input
                    type="text"
                    value={formState.eventType}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, eventType: e.target.value }))
                    }
                    placeholder="Wedding, Reception, Housewarming..."
                    className="w-full px-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Event Date
                  </label>
                  <input
                    type="text"
                    value={formState.eventDate}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, eventDate: e.target.value }))
                    }
                    placeholder="YYYY-MM-DD or month"
                    className="w-full px-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Product Interest
                  </label>
                  <input
                    type="text"
                    value={formState.productInterest}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        productInterest: e.target.value,
                      }))
                    }
                    placeholder="Traditional Silk Border / Laser-Cut"
                    className="w-full px-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Product Code
                  </label>
                  <input
                    type="text"
                    value={formState.productCode}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        productCode: e.target.value,
                      }))
                    }
                    placeholder="e.g. SPP-T102"
                    className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Card Quantity
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={formState.quantity}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, quantity: e.target.value }))
                    }
                    placeholder="500"
                    className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Budget (INR)
                  </label>
                  <input
                    type="text"
                    value={formState.budgetInr}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, budgetInr: e.target.value }))
                    }
                    placeholder="₹40 per card or ₹20,000 total"
                    className="w-full px-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Pipeline Stage
                  </label>
                  <select
                    value={formState.pipelineStage}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        pipelineStage: e.target.value as LeadPipelineStage,
                      }))
                    }
                    className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white focus:outline-none focus:border-[#2563EB]"
                  >
                    {PIPELINE_STAGES.map((stage) => (
                      <option key={stage} value={stage}>
                        {stage}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    BANT Score (0–100)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={formState.bantScore}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, bantScore: e.target.value }))
                    }
                    placeholder="80"
                    className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Required Delivery Date
                  </label>
                  <input
                    type="text"
                    value={formState.requiredDeliveryDate}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        requiredDeliveryDate: e.target.value,
                      }))
                    }
                    placeholder="YYYY-MM-DD"
                    className="w-full px-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Callback / Store Visit Slot (IST)
                  </label>
                  <input
                    type="text"
                    value={formState.callbackDateTime}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        callbackDateTime: e.target.value,
                      }))
                    }
                    placeholder="Tomorrow 11:30 AM IST"
                    className="w-full px-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Printing &amp; Customization Requirements
                  </label>
                  <input
                    type="text"
                    value={formState.printingRequirements}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        printingRequirements: e.target.value,
                      }))
                    }
                    placeholder="Tamil + English text, gold foil embossing, 2 insert leaves"
                    className="w-full px-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Next Action
                  </label>
                  <input
                    type="text"
                    value={formState.nextAction}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        nextAction: e.target.value,
                      }))
                    }
                    placeholder="Send catalogue on WhatsApp and follow up tomorrow"
                    className="w-full px-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Summary / Notes
                  </label>
                  <textarea
                    rows={3}
                    value={formState.summary}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, summary: e.target.value }))
                    }
                    placeholder="Key enquiry notes..."
                    className="w-full px-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="px-3.5 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formSaving}
                  className="px-4 py-2 text-xs font-medium rounded-md bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                >
                  {formSaving
                    ? 'Saving...'
                    : modalMode === 'edit'
                    ? 'Save Changes'
                    : 'Save Lead'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
