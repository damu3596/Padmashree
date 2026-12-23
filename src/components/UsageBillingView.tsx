import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import {
  calculateCallCost,
  DEFAULT_PRICING_CONFIG,
  EMPTY_TOKEN_USAGE,
  formatInr,
  formatTokens,
  formatUsd,
} from '../lib/pricing';
import {
  CallOverview,
  CallOverviewStatus,
  CallSessionRecord,
  PricingConfig,
  TelecmiCallLog,
  TokenUsage,
} from '../types/agent';

interface UsageBillingViewProps {
  webSessions: CallSessionRecord[];
  pricing: PricingConfig;
  onChangePricing: (next: PricingConfig) => void;
  onOpenStudio: () => void;
  onOpenRecording?: (callId: string) => void;
}

interface UnifiedCallRow {
  id: string;
  agentName: string;
  voice: string;
  channel: 'web' | 'telecmi';
  channelLabel: string;
  counterparty: string;
  startedAt: string;
  durationSeconds: number;
  usage: TokenUsage;
  hasRecording?: boolean;
  audioUrl?: string | null;
  overview?: CallOverview | null;
  overviewStatus?: CallOverviewStatus;
  transcriptCount: number;
}

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function UsageBillingView({
  webSessions,
  pricing,
  onChangePricing,
  onOpenStudio,
  onOpenRecording,
}: UsageBillingViewProps) {
  const [telecmiCalls, setTelecmiCalls] = useState<TelecmiCallLog[]>([]);
  const [loadingTelecmi, setLoadingTelecmi] = useState(true);
  const [channelFilter, setChannelFilter] = useState<'all' | 'telecmi' | 'web'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [showRatesPanel, setShowRatesPanel] = useState(false);

  const fetchTelecmiCalls = useCallback(async () => {
    try {
      const res = await fetch('/api/telecmi/status');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.recentCalls)) {
          setTelecmiCalls(data.recentCalls);
        }
      }
    } catch {
      // ignore network error
    } finally {
      setLoadingTelecmi(false);
    }
  }, []);

  useEffect(() => {
    void fetchTelecmiCalls();
    const interval = window.setInterval(() => {
      void fetchTelecmiCalls();
    }, 8000);
    return () => window.clearInterval(interval);
  }, [fetchTelecmiCalls]);

  const unifiedRows = useMemo<UnifiedCallRow[]>(() => {
    const byId = new Map<string, UnifiedCallRow>();

    for (const s of webSessions) {
      const ch = s.channel === 'telecmi' ? 'telecmi' : 'web';
      byId.set(s.id, {
        id: s.id,
        agentName: s.agentName,
        voice: s.voice,
        channel: ch,
        channelLabel:
          ch === 'telecmi'
            ? s.direction === 'outbound'
              ? 'TeleCMI Outbound'
              : 'TeleCMI Inbound'
            : 'Web Call',
        counterparty:
          ch === 'telecmi'
            ? s.direction === 'outbound'
              ? s.to || 'Outbound'
              : s.from || 'Caller'
            : 'Browser Mic',
        startedAt: s.startedAt,
        durationSeconds: s.durationSeconds,
        usage: s.usage ?? EMPTY_TOKEN_USAGE,
        hasRecording: s.hasRecording,
        audioUrl: s.audioUrl,
        overview: s.overview,
        overviewStatus: s.overviewStatus,
        transcriptCount: s.transcript?.length ?? 0,
      });
    }

    for (const c of telecmiCalls) {
      const existing = byId.get(c.id);
      byId.set(c.id, {
        id: c.id,
        agentName: c.agentName,
        voice: c.voice,
        channel: 'telecmi',
        channelLabel:
          c.direction === 'outbound' ? 'TeleCMI Outbound' : 'TeleCMI Inbound',
        counterparty: c.direction === 'outbound' ? c.to : c.from,
        startedAt: c.startedAt,
        durationSeconds: c.durationSeconds,
        usage: c.usage ?? EMPTY_TOKEN_USAGE,
        hasRecording: c.hasRecording ?? existing?.hasRecording,
        audioUrl: c.audioUrl ?? existing?.audioUrl,
        overview: c.overview ?? existing?.overview,
        overviewStatus: c.overviewStatus ?? existing?.overviewStatus,
        transcriptCount: c.transcript?.length ?? existing?.transcriptCount ?? 0,
      });
    }

    return Array.from(byId.values()).sort(
      (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
    );
  }, [telecmiCalls, webSessions]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unifiedRows.filter((row) => {
      if (channelFilter !== 'all' && row.channel !== channelFilter) {
        return false;
      }
      if (!q) return true;
      return (
        row.agentName.toLowerCase().includes(q) ||
        row.counterparty.toLowerCase().includes(q) ||
        row.channelLabel.toLowerCase().includes(q)
      );
    });
  }, [channelFilter, searchQuery, unifiedRows]);

  const summary = useMemo(() => {
    let totalInr = 0;
    let totalUsd = 0;
    let totalAiInr = 0;
    let totalTelephonyInr = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalTokens = 0;
    let totalSeconds = 0;

    for (const row of filteredRows) {
      const cost = calculateCallCost(
        row.usage,
        row.durationSeconds,
        row.channel,
        pricing
      );
      totalInr += cost.totalCostInr;
      totalUsd += cost.aiCostUsd;
      totalAiInr += cost.aiCostInr;
      totalTelephonyInr += cost.telephonyCostInr;
      totalInputTokens += row.usage.totalInputTokens;
      totalOutputTokens += row.usage.totalOutputTokens;
      totalTokens += row.usage.totalTokens;
      totalSeconds += row.durationSeconds;
    }

    const avgPerCallInr =
      filteredRows.length > 0 ? totalInr / filteredRows.length : 0;
    const avgPerMinInr =
      totalSeconds > 0 ? totalInr / (totalSeconds / 60) : 0;

    return {
      totalInr,
      totalUsd,
      totalAiInr,
      totalTelephonyInr,
      totalInputTokens,
      totalOutputTokens,
      totalTokens,
      totalSeconds,
      avgPerCallInr,
      avgPerMinInr,
      webCount: filteredRows.filter((r) => r.channel === 'web').length,
      telecmiCount: filteredRows.filter((r) => r.channel === 'telecmi').length,
    };
  }, [filteredRows, pricing]);

  const handleExportCsv = () => {
    const header = [
      'Date (IST)',
      'Agent',
      'Channel',
      'Counterparty',
      'Duration (sec)',
      'Input Tokens',
      'Audio Input Tokens',
      'Text Input Tokens',
      'Output Tokens',
      'Audio Output Tokens',
      'Text Output Tokens',
      'Thoughts Tokens',
      'Total Tokens',
      'AI Cost (USD)',
      'AI Charge (INR)',
      'TeleCMI Charge (INR)',
      'Total Charge (INR)',
    ];

    const csvRows = filteredRows.map((row) => {
      const cost = calculateCallCost(
        row.usage,
        row.durationSeconds,
        row.channel,
        pricing
      );
      const dateStr = new Date(row.startedAt).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
      });
      return [
        `"${dateStr}"`,
        `"${row.agentName.replace(/"/g, '""')}"`,
        `"${row.channelLabel}"`,
        `"${row.counterparty}"`,
        row.durationSeconds,
        row.usage.totalInputTokens,
        row.usage.inputAudioTokens,
        row.usage.inputTextTokens,
        row.usage.totalOutputTokens,
        row.usage.outputAudioTokens,
        row.usage.outputTextTokens,
        row.usage.thoughtsTokens,
        row.usage.totalTokens,
        cost.aiCostUsd.toFixed(6),
        cost.aiCostInr.toFixed(4),
        cost.telephonyCostInr.toFixed(4),
        cost.totalCostInr.toFixed(4),
      ].join(',');
    });

    const blob = new Blob([[header.join(','), ...csvRows].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `voice-usage-billing-inr-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const updateRateField = (field: keyof PricingConfig, rawValue: string) => {
    const num = Number(rawValue);
    if (!Number.isFinite(num) || num < 0) return;
    onChangePricing({
      ...pricing,
      [field]: num,
    });
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F8F9FA]">
      <div className="max-w-[1320px] mx-auto px-6 py-6 space-y-6">
        {/* Header row */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Token Usage &amp; Call Charges (INR)
            </h2>
            <p className="text-sm text-slate-500 mt-0.5">
              Real Gemini Live token consumption per call converted to Indian Rupees at ₹
              <span className="font-mono tabular-nums">{pricing.usdToInr.toFixed(2)}</span> / USD, plus TeleCMI telephony duration charges.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowRatesPanel((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                showRatesPanel
                  ? 'border-[#2563EB] bg-[#2563EB]/[0.05] text-[#2563EB]'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Rate Settings
            </button>

            <button
              type="button"
              onClick={() => void fetchTelecmiCalls()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>

            <button
              type="button"
              disabled={filteredRows.length === 0}
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {/* Collapsible Pricing & Exchange Rate Configuration */}
        {showRatesPanel && (
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Billing Rates &amp; USD to INR Conversion
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Customize rates to match your exact Google Cloud billing tier and TeleCMI plan tariff. All call charges update immediately.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onChangePricing(DEFAULT_PRICING_CONFIG)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Defaults
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {[
                { key: 'usdToInr' as const, label: 'USD → INR (₹)', step: '0.1' },
                { key: 'audioInputPer1MUsd' as const, label: 'Audio In ($/1M)', step: '0.05' },
                { key: 'audioOutputPer1MUsd' as const, label: 'Audio Out ($/1M)', step: '0.1' },
                { key: 'textInputPer1MUsd' as const, label: 'Text In ($/1M)', step: '0.05' },
                { key: 'textOutputPer1MUsd' as const, label: 'Text Out ($/1M)', step: '0.1' },
                { key: 'telecmiPerMinInr' as const, label: 'TeleCMI (₹/min)', step: '0.05' },
              ].map((item) => (
                <div key={item.key} className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600">
                    {item.label}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step={item.step}
                    value={pricing[item.key]}
                    onChange={(e) => updateRateField(item.key, e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#F8F9FA] border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-[#2563EB] focus:bg-white"
                  />
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 4-column Summary KPI Strip (single-elevation clean cards) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="text-xs font-medium text-slate-500">
              Total Estimated Charge
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
              {formatInr(summary.totalInr)}
            </div>
            <div className="text-xs text-slate-500 mt-2 font-mono tabular-nums">
              AI {formatInr(summary.totalAiInr)} · TeleCMI{' '}
              {formatInr(summary.totalTelephonyInr)}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="text-xs font-medium text-slate-500">
              Total Tokens Consumed
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
              {formatTokens(summary.totalTokens)}
            </div>
            <div className="text-xs text-slate-500 mt-2 font-mono tabular-nums">
              In {formatTokens(summary.totalInputTokens)} · Out{' '}
              {formatTokens(summary.totalOutputTokens)}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="text-xs font-medium text-slate-500">
              Average Charge / Call
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
              {formatInr(summary.avgPerCallInr)}
            </div>
            <div className="text-xs text-slate-500 mt-2 font-mono tabular-nums">
              {formatInr(summary.avgPerMinInr)} / min ·{' '}
              {formatUsd(summary.totalUsd)} AI total
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="text-xs font-medium text-slate-500">
              Calls Tracked
            </div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
              {filteredRows.length}
            </div>
            <div className="text-xs text-slate-500 mt-2 font-mono tabular-nums">
              {summary.telecmiCount} TeleCMI · {summary.webCount} Web ·{' '}
              {formatDuration(summary.totalSeconds)}
            </div>
          </div>
        </div>

        {/* Per-Call Token & INR Charge Ledger */}
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'all', label: 'All Calls' },
                  { id: 'telecmi', label: 'TeleCMI Phone' },
                  { id: 'web', label: 'Web Test' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setChannelFilter(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    channelFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-64 max-w-full">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search agent or phone number..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white"
              />
            </div>
          </div>

          {loadingTelecmi && unifiedRows.length === 0 ? (
            <div className="p-6 space-y-3">
              <div className="h-10 bg-slate-100 rounded animate-pulse" />
              <div className="h-10 bg-slate-100 rounded animate-pulse" />
              <div className="h-10 bg-slate-100 rounded animate-pulse" />
            </div>
          ) : filteredRows.length === 0 ? (
            <div className="px-6 py-14 text-center space-y-2">
              <p className="text-sm font-medium text-slate-900">
                No call usage recorded yet
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                Start a live voice call in Agent Studio or connect a TeleCMI phone call. Actual input/output tokens and INR call charges will be logged here automatically.
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={onOpenStudio}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] transition-colors whitespace-nowrap"
                >
                  Test Live Voice Call
                </button>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-[#F8F9FA] text-xs font-medium text-slate-500">
                    <th className="py-3 pl-6 pr-3 w-8" aria-label="Expand details" />
                    <th className="py-3 px-3">Call / Agent</th>
                    <th className="py-3 px-3">Channel</th>
                    <th className="py-3 px-3 text-right">Duration</th>
                    <th className="py-3 px-3 text-right">Input Tokens</th>
                    <th className="py-3 px-3 text-right">Output Tokens</th>
                    <th className="py-3 px-3 text-right">Total Tokens</th>
                    <th className="py-3 px-3 text-right">AI Charge (₹)</th>
                    <th className="py-3 px-3 text-right">TeleCMI (₹)</th>
                    <th className="py-3 pl-3 pr-6 text-right">Total (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredRows.map((row) => {
                    const cost = calculateCallCost(
                      row.usage,
                      row.durationSeconds,
                      row.channel,
                      pricing
                    );
                    const isExpanded = expandedRowId === row.id;
                    return (
                      <Fragment key={row.id}>
                        <tr
                          onClick={() =>
                            setExpandedRowId(isExpanded ? null : row.id)
                          }
                          className={`cursor-pointer transition-colors ${
                            isExpanded ? 'bg-[#F8FAFC]' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-3 pl-6 pr-2 text-slate-400">
                            {isExpanded ? (
                              <ChevronDown className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5" />
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-medium text-slate-900">
                              {row.agentName}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                              {new Date(row.startedAt).toLocaleString('en-IN', {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}{' '}
                              · {row.counterparty}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-slate-600 whitespace-nowrap">
                            {row.channelLabel}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {formatDuration(row.durationSeconds)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {formatTokens(row.usage.totalInputTokens)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {formatTokens(row.usage.totalOutputTokens)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                            {formatTokens(row.usage.totalTokens)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {formatInr(cost.aiCostInr)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {row.channel === 'telecmi'
                              ? formatInr(cost.telephonyCostInr)
                              : '—'}
                          </td>
                          <td className="py-3 pl-3 pr-6 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                            {formatInr(cost.totalCostInr)}
                          </td>
                        </tr>

                        {isExpanded && (
                          <tr className="bg-[#F8F9FA]">
                            <td colSpan={10} className="px-6 py-4">
                              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4 text-xs">
                                <div>
                                  <div className="text-slate-500">Audio Input</div>
                                  <div className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                                    {formatTokens(row.usage.inputAudioTokens)} tok
                                  </div>
                                </div>
                                <div>
                                  <div className="text-slate-500">Text Input</div>
                                  <div className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                                    {formatTokens(row.usage.inputTextTokens)} tok
                                  </div>
                                </div>
                                <div>
                                  <div className="text-slate-500">Audio Output</div>
                                  <div className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                                    {formatTokens(row.usage.outputAudioTokens)} tok
                                  </div>
                                </div>
                                <div>
                                  <div className="text-slate-500">Text / Thoughts</div>
                                  <div className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                                    {formatTokens(
                                      row.usage.outputTextTokens +
                                        row.usage.thoughtsTokens
                                    )}{' '}
                                    tok
                                  </div>
                                </div>
                                <div>
                                  <div className="text-slate-500">AI Cost (USD)</div>
                                  <div className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                                    {formatUsd(cost.aiCostUsd)}
                                  </div>
                                </div>
                                <div>
                                  <div className="text-slate-500">
                                    Effective Rate
                                  </div>
                                  <div className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                                    {row.durationSeconds > 0
                                      ? `${formatInr(
                                          cost.totalCostInr /
                                            (row.durationSeconds / 60)
                                        )} / min`
                                      : '—'}
                                  </div>
                                </div>
                              </div>

                              {/* Inline Recording Player + AI Call Overview */}
                              <div className="mt-4 pt-4 border-t border-slate-200 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                                <div className="lg:col-span-5 space-y-2">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-semibold text-slate-900">
                                      Call Recording
                                    </span>
                                    {onOpenRecording && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onOpenRecording(row.id);
                                        }}
                                        className="text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8] whitespace-nowrap"
                                      >
                                        Open Recording &amp; Transcript
                                      </button>
                                    )}
                                  </div>
                                  {row.hasRecording && row.audioUrl ? (
                                    <audio
                                      controls
                                      preload="metadata"
                                      src={row.audioUrl}
                                      onClick={(e) => e.stopPropagation()}
                                      className="w-full h-9"
                                    />
                                  ) : (
                                    <p className="text-xs text-slate-500">
                                      No WAV audio stored for this session.
                                    </p>
                                  )}
                                </div>

                                <div className="lg:col-span-7 space-y-1.5">
                                  <div className="text-xs font-semibold text-slate-900">
                                    AI Call Overview
                                  </div>
                                  {row.overview ? (
                                    <div className="space-y-1">
                                      <div className="text-xs font-medium text-slate-900">
                                        {row.overview.headline}
                                      </div>
                                      <p className="text-xs text-slate-600 leading-relaxed">
                                        {row.overview.summary}
                                      </p>
                                      <div className="text-[11px] text-slate-500 pt-0.5">
                                        {row.overview.customerIntent} ·{' '}
                                        {row.overview.outcome} ·{' '}
                                        {row.overview.sentiment} ·{' '}
                                        {row.transcriptCount} transcript entries
                                      </div>
                                    </div>
                                  ) : row.overviewStatus === 'pending' ? (
                                    <p className="text-xs text-slate-500">
                                      Generating AI call overview...
                                    </p>
                                  ) : (
                                    <p className="text-xs text-slate-500">
                                      Open Call Recordings to inspect the full transcript and generate an overview.
                                    </p>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
