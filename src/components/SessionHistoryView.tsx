import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Download,
  FileAudio,
  Loader2,
  PhoneIncoming,
  PhoneOutgoing,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Volume2,
  Wrench,
} from 'lucide-react';
import {
  calculateCallCost,
  formatInr,
  formatTokens,
  formatUsd,
} from '../lib/pricing';
import { CallRetentionInfo, CallSessionRecord, PricingConfig } from '../types/agent';
import { StructuredRecordView } from './CustomerCrmDetails';

const PAGE_SIZE = 50;

interface SessionHistoryViewProps {
  sessions: CallSessionRecord[];
  pricing: PricingConfig;
  retention?: CallRetentionInfo | null;
  initialSelectedId?: string | null;
  isRefreshing?: boolean;
  onRefresh: () => void;
  onAnalyzeCall: (id: string, options?: { retranscribe?: boolean }) => Promise<void>;
  onDeleteSession: (id: string) => void;
  onOpenStudio: () => void;
}

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatBytes(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function getSentimentClass(sentiment: string | undefined): string {
  if (sentiment === 'Positive') return 'text-[#16A34A] font-medium';
  if (sentiment === 'Cautious') return 'text-[#D97706] font-medium';
  if (sentiment === 'Negative') return 'text-[#DC2626] font-medium';
  return 'text-slate-700 font-medium';
}

export function SessionHistoryView({
  sessions,
  pricing,
  retention = null,
  initialSelectedId = null,
  isRefreshing = false,
  onRefresh,
  onAnalyzeCall,
  onDeleteSession,
  onOpenStudio,
}: SessionHistoryViewProps) {
  const [search, setSearch] = useState('');
  const [channelFilter, setChannelFilter] = useState<'all' | 'telecmi' | 'web'>('all');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialSelectedId ?? sessions[0]?.id ?? null
  );
  const [transcriptView, setTranscriptView] = useState<'turns' | 'verbatim'>('turns');
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [retranscribingId, setRetranscribingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sessions.filter((session) => {
      const ch = session.channel === 'telecmi' ? 'telecmi' : 'web';
      if (channelFilter !== 'all' && ch !== channelFilter) {
        return false;
      }
      if (!q) return true;
      return (
        session.agentName.toLowerCase().includes(q) ||
        session.voice.toLowerCase().includes(q) ||
        (session.from ?? '').toLowerCase().includes(q) ||
        (session.to ?? '').toLowerCase().includes(q) ||
        (session.overview?.headline ?? '').toLowerCase().includes(q) ||
        (session.overview?.summary ?? '').toLowerCase().includes(q) ||
        (session.overview?.customerIntent ?? '').toLowerCase().includes(q) ||
        (session.fullAudioTranscript ?? '').toLowerCase().includes(q) ||
        session.transcript.some((t) => t.text.toLowerCase().includes(q))
      );
    });
  }, [channelFilter, search, sessions]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageStartIdx = (currentPage - 1) * PAGE_SIZE;
  const pageItems = filtered.slice(pageStartIdx, pageStartIdx + PAGE_SIZE);

  const activeSession =
    filtered.find((s) => s.id === selectedId) ?? pageItems[0] ?? filtered[0] ?? null;

  const handleTriggerAnalyze = async (
    callId: string,
    retranscribe: boolean
  ) => {
    setActionError(null);
    if (retranscribe) {
      setRetranscribingId(callId);
    } else {
      setAnalyzingId(callId);
    }
    try {
      await onAnalyzeCall(callId, { retranscribe });
      if (retranscribe) {
        setTranscriptView('verbatim');
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to analyze call recording.'
      );
    } finally {
      setAnalyzingId(null);
      setRetranscribingId(null);
    }
  };

  const handleExportMarkdown = (session: CallSessionRecord) => {
    const channel = session.channel === 'telecmi' ? 'telecmi' : 'web';
    const cost = calculateCallCost(
      session.usage,
      session.durationSeconds,
      channel,
      pricing
    );
    const totalTokens = session.usage?.totalTokens ?? 0;
    const lines = [
      `# Call Record — ${session.agentName}`,
      `Date: ${new Date(session.startedAt).toLocaleString()}`,
      `Channel: ${channel === 'telecmi' ? `TeleCMI ${session.direction ?? 'inbound'}` : 'Web Call'} | Voice: ${session.voice} | Duration: ${formatDuration(session.durationSeconds)}`,
      `Tokens: ${formatTokens(totalTokens)} (In: ${formatTokens(session.usage?.totalInputTokens ?? 0)}, Out: ${formatTokens(session.usage?.totalOutputTokens ?? 0)}) | Est. Charge: ${formatInr(cost.totalCostInr)} (${formatUsd(cost.aiCostUsd)})`,
      '',
    ];

    if (session.overview) {
      lines.push('## Call Overview');
      lines.push(`**${session.overview.headline}**`);
      lines.push('');
      lines.push(session.overview.summary);
      lines.push('');
      lines.push(
        `Intent: ${session.overview.customerIntent} | Outcome: ${session.overview.outcome} | Sentiment: ${session.overview.sentiment} | Language: ${session.overview.language}`
      );
      if (session.overview.keyPoints.length > 0) {
        lines.push('', '### Key Points');
        for (const pt of session.overview.keyPoints) {
          lines.push(`- ${pt}`);
        }
      }
      if (session.overview.actionItems.length > 0) {
        lines.push('', '### Next Actions');
        for (const item of session.overview.actionItems) {
          lines.push(`- ${item}`);
        }
      }
      lines.push('');
    }

    lines.push('## Transcript');
    if (session.transcript.length > 0) {
      for (const entry of session.transcript) {
        if (entry.role === 'tool') {
          lines.push(
            `[${entry.timestamp}] TOOL ${entry.toolName}(${JSON.stringify(entry.toolArgs ?? {})}) => ${JSON.stringify(entry.toolResult ?? {})}`
          );
        } else {
          lines.push(
            `[${entry.timestamp}] ${entry.role === 'user' ? 'Caller' : session.agentName}: ${entry.text}`
          );
        }
      }
    } else if (session.fullAudioTranscript) {
      lines.push(session.fullAudioTranscript);
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `call-${session.agentName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${session.id}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (sessions.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-10 bg-[#F8F9FA] text-center">
        <div className="max-w-md space-y-3">
          <h2 className="text-lg font-semibold text-slate-900">
            No recorded calls stored yet
          </h2>
          <p className="text-sm text-slate-500 leading-relaxed">
            Every browser test call and TeleCMI phone call is automatically recorded as WAV audio, transcribed word-for-word, and summarized with an AI Call Overview here.
          </p>
          <div className="pt-2 flex items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onOpenStudio}
              className="px-4 py-2.5 text-sm font-medium rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] transition-colors whitespace-nowrap"
            >
              Start a Recorded Call
            </button>
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <RefreshCw
                className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`}
              />
              Refresh
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col xl:flex-row min-h-0 overflow-hidden bg-[#F8F9FA]">
      {/* Left/Top High-Density Recorded Calls Table */}
      <div className="max-h-[240px] xl:max-h-none xl:flex-1 flex flex-col min-w-0 min-h-0 shrink-0 xl:shrink bg-white border-b xl:border-b-0 xl:border-r border-slate-200">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Recorded Calls &amp; Overviews
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {filtered.length} of {sessions.length} stored calls
              {retention
                ? ` · ${retention.retentionDays}-day retention (up to ${retention.maxStoredCalls.toLocaleString()})${
                    retention.totalAudioBytes > 0
                      ? ` · ${formatBytes(retention.totalAudioBytes)}`
                      : ''
                  }`
                : ' · WAV audio, transcripts & AI summaries'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Interactive channel filter segmented control */}
            <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
              {(
                [
                  { key: 'all', label: 'All' },
                  { key: 'telecmi', label: 'TeleCMI' },
                  { key: 'web', label: 'Web' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setChannelFilter(tab.key);
                    setPage(1);
                  }}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    channelFilter === tab.key
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-52 max-w-full">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search overview or transcript..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F8F9FA] border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white"
              />
            </div>

            <button
              type="button"
              onClick={onRefresh}
              aria-label="Refresh recorded calls"
              className="p-1.5 rounded-md border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
              />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-[#F8F9FA] text-xs font-medium text-slate-500">
                <th className="py-2.5 px-6">Call &amp; Overview</th>
                <th className="py-2.5 px-4">Started</th>
                <th className="py-2.5 px-4 text-right">Duration</th>
                <th className="py-2.5 px-4 text-right">Tokens</th>
                <th className="py-2.5 px-6 text-right">Charge (₹)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {pageItems.map((session) => {
                const isSelected = activeSession?.id === session.id;
                const channel =
                  session.channel === 'telecmi' ? 'telecmi' : 'web';
                const cost = calculateCallCost(
                  session.usage,
                  session.durationSeconds,
                  channel,
                  pricing
                );
                const totalTokens = session.usage?.totalTokens ?? 0;
                const counterparty =
                  channel === 'telecmi'
                    ? session.direction === 'outbound'
                      ? session.to || 'Outbound'
                      : session.from || 'Caller'
                    : 'Web Call';

                return (
                  <tr
                    key={session.id}
                    onClick={() => {
                      setSelectedId(session.id);
                      setActionError(null);
                      setTranscriptView('turns');
                    }}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#F1F5F9]' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-3 px-6 max-w-[340px]">
                      <div className="flex items-center gap-2 min-w-0">
                        {channel === 'telecmi' ? (
                          session.direction === 'outbound' ? (
                            <PhoneOutgoing className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                          ) : (
                            <PhoneIncoming className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          )
                        ) : (
                          <Volume2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )}
                        <span className="font-medium text-slate-900 truncate">
                          {session.agentName}
                        </span>
                        <span className="text-xs text-slate-400 shrink-0">·</span>
                        <span className="text-xs font-mono tabular-nums text-slate-500 truncate">
                          {counterparty}
                        </span>
                      </div>

                      <div className="text-xs text-slate-600 truncate mt-1">
                        {session.overview?.headline
                          ? session.overview.headline
                          : session.overviewStatus === 'pending'
                          ? 'Generating call overview...'
                          : `${session.turnCount} ${session.turnCount === 1 ? 'turn' : 'turns'} captured`}
                      </div>

                      <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                        {session.overview
                          ? `${session.overview.customerIntent} · ${session.overview.outcome}`
                          : session.voice}
                        {session.hasRecording ? ' · WAV recorded' : ''}
                      </div>
                    </td>

                    <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap align-top">
                      {new Date(session.startedAt).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>

                    <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-700 text-right whitespace-nowrap align-top">
                      <div>{formatDuration(session.durationSeconds)}</div>
                      {session.hasRecording && (
                        <div className="text-[11px] text-[#16A34A] mt-0.5">
                          Audio
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-700 text-right whitespace-nowrap align-top">
                      {formatTokens(totalTokens)}
                    </td>

                    <td className="py-3 px-6 text-xs font-mono tabular-nums font-medium text-slate-900 text-right whitespace-nowrap align-top">
                      {formatInr(cost.totalCostInr)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="px-6 py-2.5 border-t border-slate-200 bg-[#F8F9FA] flex items-center justify-between gap-3 text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              Showing {pageStartIdx + 1}–{Math.min(pageStartIdx + PAGE_SIZE, filtered.length)} of{' '}
              {filtered.length.toLocaleString()}
            </span>
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Prev
              </button>
              <span className="px-2 font-mono tabular-nums text-slate-700">
                {currentPage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-2.5 py-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Right/Main Call Recording, Overview & Transcript Inspector */}
      <div className="flex-1 xl:flex-none w-full xl:w-[540px] 2xl:w-[600px] flex flex-col bg-white min-h-0 overflow-hidden">
        {activeSession ? (
          (() => {
            const channel =
              activeSession.channel === 'telecmi' ? 'telecmi' : 'web';
            const cost = calculateCallCost(
              activeSession.usage,
              activeSession.durationSeconds,
              channel,
              pricing
            );
            const u = activeSession.usage;
            const isAnalyzing =
              analyzingId === activeSession.id ||
              activeSession.overviewStatus === 'pending';
            const isRetranscribing = retranscribingId === activeSession.id;
            const overview = activeSession.overview;
            const details = overview?.customerDetails;
            const hasDetails = Boolean(
              details &&
                (details.name ||
                  details.phone ||
                  details.eventOrTopic ||
                  details.quantityOrBudget)
            );

            return (
              <>
                {/* Inspector Header */}
                <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-slate-900 truncate">
                      {activeSession.agentName}
                    </h3>
                    <div className="text-xs text-slate-500 mt-0.5 truncate">
                      {channel === 'telecmi'
                        ? `TeleCMI ${activeSession.direction ?? 'inbound'} · ${
                            activeSession.direction === 'outbound'
                              ? activeSession.to ?? ''
                              : activeSession.from ?? ''
                          }`
                        : `Web ${activeSession.direction ?? 'inbound'} call`}{' '}
                      ·{' '}
                      <span className="font-mono tabular-nums">
                        {formatDuration(activeSession.durationSeconds)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {activeSession.hasRecording && activeSession.audioUrl && (
                      <a
                        href={`${activeSession.audioUrl}?download=1`}
                        download={`${activeSession.id}.wav`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <FileAudio className="w-3.5 h-3.5" />
                        WAV
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => handleExportMarkdown(activeSession)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSession(activeSession.id)}
                      aria-label="Delete call record and audio"
                      className="p-1.5 rounded-md text-slate-400 hover:text-[#DC2626] hover:bg-red-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Scrollable Body: Audio Player + Metrics + Call Overview + Transcript */}
                <div className="flex-1 overflow-y-auto divide-y divide-slate-200">
                  {/* 1. Audio Recording Player */}
                  <div className="px-6 py-4 space-y-3 bg-[#F8F9FA]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        Call Recording
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {activeSession.hasRecording
                          ? `16 kHz WAV${
                              activeSession.recordingBytes
                                ? ` · ${formatBytes(activeSession.recordingBytes)}`
                                : ''
                            }`
                          : 'No audio recorded'}
                      </span>
                    </div>

                    {activeSession.hasRecording && activeSession.audioUrl ? (
                      <audio
                        key={activeSession.id}
                        controls
                        preload="metadata"
                        src={activeSession.audioUrl}
                        className="w-full h-10"
                      />
                    ) : (
                      <p className="text-xs text-slate-500">
                        Audio recording is captured automatically for all new browser and TeleCMI calls.
                      </p>
                    )}

                    {/* Token & INR Charge Metrics */}
                    <div className="grid grid-cols-3 gap-3 pt-2 border-t border-slate-200 text-xs">
                      <div>
                        <div className="text-[11px] text-slate-500">
                          Total Tokens
                        </div>
                        <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                          {formatTokens(u?.totalTokens ?? 0)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">
                          In / Out
                        </div>
                        <div className="font-mono tabular-nums text-slate-700 mt-0.5">
                          {formatTokens(u?.totalInputTokens ?? 0)} /{' '}
                          {formatTokens(u?.totalOutputTokens ?? 0)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[11px] text-slate-500">
                          Est. Charge
                        </div>
                        <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                          {formatInr(cost.totalCostInr)}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 2. AI Call Overview */}
                  <div className="px-6 py-5 space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <h4 className="text-xs font-semibold text-slate-900">
                        Call Overview
                      </h4>
                      <div className="flex items-center gap-2">
                        {activeSession.hasRecording && (
                          <button
                            type="button"
                            disabled={isRetranscribing || isAnalyzing}
                            onClick={() =>
                              void handleTriggerAnalyze(activeSession.id, true)
                            }
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                          >
                            {isRetranscribing ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <FileAudio className="w-3 h-3" />
                            )}
                            Transcribe WAV
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isAnalyzing || isRetranscribing}
                          onClick={() =>
                            void handleTriggerAnalyze(activeSession.id, false)
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                        >
                          {isAnalyzing ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3 text-[#2563EB]" />
                          )}
                          {overview ? 'Regenerate' : 'Generate Overview'}
                        </button>
                      </div>
                    </div>

                    {actionError && (
                      <div
                        role="alert"
                        className="flex items-start gap-2 p-2.5 rounded-md bg-red-50 border border-red-200 text-xs text-red-800"
                      >
                        <AlertCircle className="w-3.5 h-3.5 text-[#DC2626] shrink-0 mt-0.5" />
                        <span>{actionError}</span>
                      </div>
                    )}

                    {isAnalyzing && !overview ? (
                      <div className="space-y-2.5 animate-pulse">
                        <div className="h-4 w-3/4 bg-slate-100 rounded" />
                        <div className="h-3 w-full bg-slate-100 rounded" />
                        <div className="h-3 w-5/6 bg-slate-100 rounded" />
                        <div className="h-3 w-2/3 bg-slate-100 rounded" />
                      </div>
                    ) : overview ? (
                      <div className="space-y-4">
                        <div>
                          <h5 className="text-sm font-semibold text-slate-900 leading-snug">
                            {overview.headline}
                          </h5>
                          <p className="text-xs text-slate-600 leading-relaxed mt-1.5">
                            {overview.summary}
                          </p>
                        </div>

                        {/* Clean unboxed metadata row */}
                        <div className="grid grid-cols-2 gap-x-4 gap-y-2 pt-3 border-t border-slate-100 text-xs">
                          <div>
                            <span className="text-slate-400">Intent: </span>
                            <span className="text-slate-900 font-medium">
                              {overview.customerIntent}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400">Outcome: </span>
                            <span className="text-slate-900 font-medium">
                              {overview.outcome}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400">Sentiment: </span>
                            <span className={getSentimentClass(overview.sentiment)}>
                              {overview.sentiment}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400">Language: </span>
                            <span className="text-slate-800">
                              {overview.language}
                            </span>
                          </div>
                        </div>

                        {hasDetails && details && (
                          <div className="pt-3 border-t border-slate-100 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                            {details.name && (
                              <div>
                                <span className="text-slate-400">Caller: </span>
                                <span className="text-slate-900 font-medium">
                                  {details.name}
                                </span>
                              </div>
                            )}
                            {details.phone && (
                              <div>
                                <span className="text-slate-400">Phone: </span>
                                <span className="font-mono tabular-nums text-slate-900">
                                  {details.phone}
                                </span>
                              </div>
                            )}
                            {details.eventOrTopic && (
                              <div className="col-span-2">
                                <span className="text-slate-400">Topic: </span>
                                <span className="text-slate-800">
                                  {details.eventOrTopic}
                                </span>
                              </div>
                            )}
                            {details.quantityOrBudget && (
                              <div className="col-span-2">
                                <span className="text-slate-400">
                                  Quantity / Budget:{' '}
                                </span>
                                <span className="text-slate-800">
                                  {details.quantityOrBudget}
                                </span>
                              </div>
                            )}
                          </div>
                        )}

                        {overview.keyPoints.length > 0 && (
                          <div className="pt-3 border-t border-slate-100 space-y-1.5">
                            <div className="text-[11px] font-medium text-slate-500">
                              Key Points
                            </div>
                            <ul className="space-y-1 text-xs text-slate-700 list-disc pl-4">
                              {overview.keyPoints.map((point, idx) => (
                                <li key={idx} className="leading-relaxed">
                                  {point}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {overview.actionItems.length > 0 && (
                          <div className="pt-3 border-t border-slate-100 space-y-1.5">
                            <div className="text-[11px] font-medium text-slate-500">
                              Recommended Next Actions
                            </div>
                            <ul className="space-y-1 text-xs text-slate-800 list-disc pl-4">
                              {overview.actionItems.map((item, idx) => (
                                <li key={idx} className="leading-relaxed">
                                  {item}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-xs text-slate-500 space-y-1">
                        <p>
                          {activeSession.overviewStatus === 'failed'
                            ? activeSession.overviewError ||
                              'Could not generate the call overview automatically.'
                            : 'No call overview generated yet. Click Generate Overview to summarize this call.'}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* 3. Full Call Transcript */}
                  <div className="px-6 py-5 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs text-slate-500">
                        <span className="font-semibold text-slate-900">
                          Call Transcript
                        </span>{' '}
                        ·{' '}
                        <span className="font-mono tabular-nums">
                          {activeSession.transcript.length}{' '}
                          {activeSession.transcript.length === 1
                            ? 'entry'
                            : 'entries'}
                        </span>
                      </div>

                      {activeSession.fullAudioTranscript && (
                        <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                          <button
                            type="button"
                            onClick={() => setTranscriptView('turns')}
                            className={`px-2 py-0.5 text-[11px] font-medium rounded whitespace-nowrap ${
                              transcriptView === 'turns'
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Live Turns
                          </button>
                          <button
                            type="button"
                            onClick={() => setTranscriptView('verbatim')}
                            className={`px-2 py-0.5 text-[11px] font-medium rounded whitespace-nowrap ${
                              transcriptView === 'verbatim'
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            WAV Transcript
                          </button>
                        </div>
                      )}
                    </div>

                    {transcriptView === 'verbatim' &&
                    activeSession.fullAudioTranscript ? (
                      <div className="text-xs leading-relaxed text-slate-800 whitespace-pre-wrap bg-[#F8F9FA] border border-slate-200 rounded-lg p-4">
                        {activeSession.fullAudioTranscript}
                      </div>
                    ) : activeSession.transcript.length === 0 ? (
                      <p className="text-xs text-slate-500 py-4 text-center">
                        No spoken transcript entries were captured for this call.
                        {activeSession.hasRecording
                          ? ' Use Transcribe WAV above to transcribe the recorded audio.'
                          : ''}
                      </p>
                    ) : (
                      <div className="space-y-3.5">
                        {activeSession.transcript.map((entry) =>
                          entry.role === 'tool' ? (
                            <div
                              key={entry.id}
                              className="p-3 rounded-lg bg-[#F8F9FA] border border-slate-200 space-y-1.5"
                            >
                              <div className="flex items-center justify-between text-xs">
                                <span className="flex items-center gap-1.5 font-mono font-medium text-slate-900">
                                  <Wrench className="w-3.5 h-3.5 text-[#2563EB]" />
                                  {entry.toolName}
                                </span>
                                <span className="font-mono tabular-nums text-slate-400">
                                  {entry.timestamp}
                                </span>
                              </div>
                              {entry.toolArgs && Object.keys(entry.toolArgs).length > 0 && (
                                <StructuredRecordView data={entry.toolArgs} compact />
                              )}
                              {entry.toolResult && Object.keys(entry.toolResult).length > 0 && (
                                <div className="pt-1.5 border-t border-slate-200/80">
                                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                                    Result
                                  </div>
                                  <StructuredRecordView data={entry.toolResult} compact />
                                </div>
                              )}
                            </div>
                          ) : (
                            <div key={entry.id} className="space-y-1">
                              <div className="flex items-center justify-between text-xs">
                                <span
                                  className={`font-medium ${
                                    entry.role === 'user'
                                      ? 'text-slate-900'
                                      : 'text-[#2563EB]'
                                  }`}
                                >
                                  {entry.role === 'user'
                                    ? channel === 'telecmi'
                                      ? 'Caller'
                                      : 'You'
                                    : activeSession.agentName}
                                </span>
                                <span className="font-mono tabular-nums text-slate-400">
                                  {entry.timestamp}
                                </span>
                              </div>
                              <p className="text-xs leading-relaxed text-slate-800 bg-[#F8F9FA] border border-slate-200 rounded-lg px-3.5 py-2.5">
                                {entry.text}
                              </p>
                            </div>
                          )
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </>
            );
          })()
        ) : (
          <div className="flex-1 flex items-center justify-center p-6 text-xs text-slate-500">
            Select a recorded call to listen to its audio, view the AI overview, and inspect the transcript.
          </div>
        )}
      </div>
    </div>
  );
}
