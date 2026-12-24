import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Loader2,
  PhoneCall,
  PhoneIncoming,
  PhoneOutgoing,
  RefreshCw,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import {
  calculateCallCost,
  formatInr,
  formatTokens,
} from '../lib/pricing';
import {
  PricingConfig,
  TelecmiCallLog,
  TelecmiRegion,
  TelecmiStatusResponse,
  VoiceAgent,
} from '../types/agent';
import { AgentAvatar } from './AgentAvatar';
import { PiopiyPipecatCard } from './PiopiyPipecatCard';

interface TelecmiPhonePanelProps {
  agents: VoiceAgent[];
  selectedAgent: VoiceAgent;
  pricing: PricingConfig;
  onBindAgent: (agent: VoiceAgent) => Promise<void>;
}

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function TelecmiPhonePanel({
  agents,
  selectedAgent,
  pricing,
  onBindAgent,
}: TelecmiPhonePanelProps) {
  const [status, setStatus] = useState<TelecmiStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [bindingAgentId, setBindingAgentId] = useState<string>(selectedAgent.id);
  const [isBinding, setIsBinding] = useState(false);
  const [bindConfirmed, setBindConfirmed] = useState(false);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Outbound dialer state
  const [toNumber, setToNumber] = useState('');
  const [outboundAgentId, setOutboundAgentId] = useState<string>(selectedAgent.id);
  const [region, setRegion] = useState<TelecmiRegion>('ind');
  const [voiceQuality, setVoiceQuality] = useState<'16000' | '8000'>('16000');
  const [isDialing, setIsDialing] = useState(false);
  const [dialResult, setDialResult] = useState<{
    ok: boolean;
    message: string;
    requestId?: string;
  } | null>(null);

  const [expandedCallId, setExpandedCallId] = useState<string | null>(null);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/telecmi/status');
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not load TeleCMI status.');
      }
      setStatus(data as TelecmiStatusResponse);
      setRegion(data.region === 'global' ? 'global' : 'ind');
      setStatusError(null);
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : 'Unable to reach server.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchStatus();
    const timer = window.setInterval(() => {
      void fetchStatus();
    }, 6000);
    return () => window.clearInterval(timer);
  }, [fetchStatus]);

  useEffect(() => {
    if (status?.boundAgent?.id) {
      setBindingAgentId(status.boundAgent.id);
    }
  }, [status?.boundAgent?.id]);

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const handleBindSubmit = async () => {
    const target = agents.find((a) => a.id === bindingAgentId) ?? selectedAgent;
    setIsBinding(true);
    setBindConfirmed(false);
    try {
      await onBindAgent(target);
      await fetchStatus();
      setBindConfirmed(true);
      window.setTimeout(() => setBindConfirmed(false), 2200);
    } finally {
      setIsBinding(false);
    }
  };

  const handlePlaceOutboundCall = async (e: FormEvent) => {
    e.preventDefault();
    if (!toNumber.trim() || isDialing) return;

    const agentForCall =
      agents.find((a) => a.id === outboundAgentId) ?? selectedAgent;

    setIsDialing(true);
    setDialResult(null);

    try {
      const res = await fetch('/api/telecmi/outbound', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: toNumber.trim(),
          region,
          voiceQuality,
          agent: agentForCall,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to initiate TeleCMI call.');
      }

      setDialResult({
        ok: true,
        message: `Call queued to ${data.to} via TeleCMI (${agentForCall.name}).`,
        requestId: data.requestId,
      });
      setToNumber('');
      void fetchStatus();
    } catch (err) {
      setDialResult({
        ok: false,
        message:
          err instanceof Error ? err.message : 'Outbound call request failed.',
      });
    } finally {
      setIsDialing(false);
    }
  };

  const boundAgentObj =
    agents.find((a) => a.id === status?.boundAgent?.id) ?? selectedAgent;

  return (
    <div className="flex-1 overflow-y-auto bg-[#F8F9FA]">
      <div className="max-w-[1280px] mx-auto px-6 py-6 space-y-6">
        {/* Top summary header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              TeleCMI Phone Number Bridge
            </h2>
            <p className="text-sm text-slate-500 mt-0.5 max-w-2xl">
              Connect your TeleCMI PIOPIY virtual number to stream real-time bidirectional phone audio directly into your AI voice agent.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void fetchStatus()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh Status
          </button>
        </div>

        {statusError && (
          <div
            role="alert"
            className="flex items-center gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800"
          >
            <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0" />
            <span>{statusError}</span>
          </div>
        )}

        <PiopiyPipecatCard />

        {/* Main 2-column studio layout */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* LEFT COLUMN: Inbound Webhook Setup & Server Credentials Check */}
          <div className="xl:col-span-7 space-y-6">
            {/* 1. Active Agent Assignment */}
            <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    01. Active Inbound Phone Agent
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Select which voice agent answers incoming calls on your TeleCMI number.
                  </p>
                </div>
                {status?.phoneNumberDisplay && (
                  <span className="text-xs font-mono tabular-nums text-slate-600 shrink-0">
                    Line {status.phoneNumberDisplay}
                  </span>
                )}
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                <div className="flex items-center gap-3 flex-1 min-w-0">
                  <AgentAvatar
                    name={boundAgentObj.name}
                    avatarUrl={boundAgentObj.avatarUrl}
                    size="sm"
                  />
                  <select
                    aria-label="Select voice agent for inbound TeleCMI calls"
                    value={bindingAgentId}
                    onChange={(e) => setBindingAgentId(e.target.value)}
                    className="flex-1 min-w-0 px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB]"
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} — {a.role || 'Voice Agent'} ({a.voice})
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  disabled={isBinding}
                  onClick={() => void handleBindSubmit()}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  {isBinding ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Updating...
                    </>
                  ) : bindConfirmed ? (
                    <>
                      <Check className="w-4 h-4" />
                      Active on Line
                    </>
                  ) : (
                    'Assign to Number'
                  )}
                </button>
              </div>
            </section>

            {/* 2. TeleCMI PIOPIY Dashboard Webhooks */}
            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">
                  02. TeleCMI PIOPIY Webhook Endpoints
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Paste these URLs in your TeleCMI PIOPIY App settings so inbound calls stream live audio to your agent.
                </p>
              </div>

              {loading ? (
                <div className="p-6 space-y-3">
                  <div className="h-10 bg-slate-100 rounded animate-pulse" />
                  <div className="h-10 bg-slate-100 rounded animate-pulse" />
                  <div className="h-10 bg-slate-100 rounded animate-pulse" />
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {[
                    {
                      key: 'answer',
                      label: 'Answer URL (POST)',
                      helper: 'Returns PCMO stream instructions when a caller dials your TeleCMI number',
                      value: status?.answerUrl ?? '',
                    },
                    {
                      key: 'event',
                      label: 'Event URL (POST)',
                      helper: 'Receives ringing, answered, and hangup call status webhooks',
                      value: status?.eventUrl ?? '',
                    },
                    {
                      key: 'stream',
                      label: 'Live Audio WebSocket (WSS)',
                      helper: 'Direct bidirectional 16 kHz / 8 kHz s16le PCM telephony stream',
                      value: status?.streamWsUrl ?? '',
                    },
                  ].map((item) => (
                    <div
                      key={item.key}
                      className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-900">
                          {item.label}
                        </div>
                        <div className="text-xs font-mono text-slate-700 truncate mt-1 bg-[#F8F9FA] border border-slate-200 rounded px-2.5 py-1.5">
                          {item.value}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-1">
                          {item.helper}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleCopy(item.key, item.value)}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
                      >
                        {copiedKey === item.key ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Copy URL
                          </>
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 3. Server Secrets Readiness */}
            <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    03. Server Environment Secrets
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Add your TeleCMI PIOPIY credentials in AI Studio under <strong className="font-medium text-slate-700">Settings &gt; Secrets</strong>. Secrets stay exclusively on the server.
                  </p>
                </div>
                <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              </div>

              <div className="divide-y divide-slate-100 border-t border-slate-100 text-xs">
                {[
                  {
                    name: 'TELECMI_APP_ID',
                    ready:
                      status?.appIdFormat === 'numeric' ||
                      status?.appIdFormat === 'uuid',
                    detail:
                      status?.appIdFormat === 'uuid'
                        ? 'UUID PIOPIY App ID detected (numeric also supported)'
                        : status?.appIdFormat === 'numeric'
                        ? 'Numeric PIOPIY App ID detected'
                        : status?.appIdFormat === 'invalid'
                        ? 'Invalid format — use numeric App ID or UUID'
                        : 'Numeric or UUID PIOPIY Application ID',
                  },
                  {
                    name: 'TELECMI_APP_SECRET',
                    ready: Boolean(status?.hasSecret),
                    detail: 'Private PIOPIY Application Secret',
                  },
                  {
                    name: 'TELECMI_PHONE_NUMBER',
                    ready: Boolean(status?.hasPhoneNumber),
                    detail: 'Assigned TeleCMI virtual number with country code (e.g. 914471000000)',
                  },
                  {
                    name: 'TELECMI_WEBHOOK_TOKEN',
                    ready: Boolean(status?.webhookProtected),
                    detail: 'Optional shared query token to authenticate inbound TeleCMI webhooks',
                    optional: true,
                  },
                ].map((secret) => (
                  <div
                    key={secret.name}
                    className="py-2.5 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-medium text-slate-900">
                        {secret.name}
                      </div>
                      <div className="text-slate-500 mt-0.5">{secret.detail}</div>
                    </div>
                    <span
                      className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                        secret.ready
                          ? 'text-[#16A34A]'
                          : secret.optional
                          ? 'text-slate-400'
                          : 'text-[#D97706]'
                      }`}
                    >
                      {secret.ready
                        ? 'Configured'
                        : secret.optional
                        ? 'Optional'
                        : 'Set in Secrets'}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* RIGHT COLUMN: Outbound Dialer & Live TeleCMI Call Log */}
          <div className="xl:col-span-5 space-y-6">
            {/* Outbound Call Form */}
            <form
              onSubmit={handlePlaceOutboundCall}
              className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
            >
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Place Outbound AI Phone Call
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Dial any phone number from your TeleCMI caller ID and connect the recipient straight to your live voice agent.
                </p>
              </div>

              <div className="space-y-3">
                <div className="space-y-1">
                  <label
                    htmlFor="telecmi-to-number"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Destination Phone Number (with country code)
                  </label>
                  <input
                    id="telecmi-to-number"
                    type="tel"
                    required
                    value={toNumber}
                    onChange={(e) => setToNumber(e.target.value)}
                    placeholder="919876543210"
                    className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="telecmi-outbound-agent"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Voice Agent for Call
                  </label>
                  <select
                    id="telecmi-outbound-agent"
                    value={outboundAgentId}
                    onChange={(e) => setOutboundAgentId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB]"
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.voice})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="telecmi-region"
                      className="block text-xs font-medium text-slate-700"
                    >
                      TeleCMI Route
                    </label>
                    <select
                      id="telecmi-region"
                      value={region}
                      onChange={(e) => setRegion(e.target.value as TelecmiRegion)}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB]"
                    >
                      <option value="ind">India (ind_pcmo)</option>
                      <option value="global">Global (global_pcmo)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="telecmi-quality"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Stream Sample Rate
                    </label>
                    <select
                      id="telecmi-quality"
                      value={voiceQuality}
                      onChange={(e) =>
                        setVoiceQuality(e.target.value as '16000' | '8000')
                      }
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB]"
                    >
                      <option value="16000">16000 Hz (HD)</option>
                      <option value="8000">8000 Hz (PSTN)</option>
                    </select>
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={isDialing || !toNumber.trim()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              >
                {isDialing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Initiating Call...
                  </>
                ) : (
                  <>
                    <PhoneCall className="w-4 h-4" />
                    Call via TeleCMI
                  </>
                )}
              </button>

              {!status?.configured && !loading && (
                <p className="text-xs text-slate-500 leading-relaxed">
                  Configure <span className="font-mono text-slate-700">TELECMI_APP_ID</span>,{' '}
                  <span className="font-mono text-slate-700">TELECMI_APP_SECRET</span>, and{' '}
                  <span className="font-mono text-slate-700">TELECMI_PHONE_NUMBER</span> in{' '}
                  <strong className="font-medium text-slate-700">Settings &gt; Secrets</strong> to activate live outbound dialing.
                </p>
              )}

              {dialResult && (
                <div
                  role="status"
                  className={`p-3 rounded-lg border text-xs leading-relaxed ${
                    dialResult.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  <div>{dialResult.message}</div>
                  {dialResult.requestId && (
                    <div className="font-mono text-[11px] mt-1 opacity-80">
                      Request ID: {dialResult.requestId}
                    </div>
                  )}
                </div>
              )}
            </form>

            {/* Recent TeleCMI Phone Calls */}
            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Recent Phone Calls
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Live inbound &amp; outbound TeleCMI call streams
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {status?.recentCalls.length ?? 0} calls
                </span>
              </div>

              {!status || status.recentCalls.length === 0 ? (
                <div className="px-6 py-10 text-center space-y-1.5">
                  <p className="text-sm font-medium text-slate-900">
                    No TeleCMI phone calls logged yet
                  </p>
                  <p className="text-xs text-slate-500 max-w-xs mx-auto leading-relaxed">
                    Once your TeleCMI number points to the Answer URL above or you place an outbound call, live transcripts and durations will appear here.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {status.recentCalls.map((call: TelecmiCallLog) => {
                    const isExpanded = expandedCallId === call.id;
                    const callCost = calculateCallCost(
                      call.usage,
                      call.durationSeconds,
                      'telecmi',
                      pricing
                    );
                    const totalTokens = call.usage?.totalTokens ?? 0;
                    return (
                      <div key={call.id} className="px-6 py-3.5 space-y-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCallId(isExpanded ? null : call.id)
                          }
                          className="w-full text-left flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {call.direction === 'inbound' ? (
                              <PhoneIncoming className="w-4 h-4 text-slate-500 shrink-0" />
                            ) : (
                              <PhoneOutgoing className="w-4 h-4 text-[#2563EB] shrink-0" />
                            )}
                            <div className="min-w-0">
                              <div className="text-xs font-mono tabular-nums font-medium text-slate-900 truncate">
                                {call.direction === 'inbound'
                                  ? call.from
                                  : call.to}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                {call.agentName} · {call.direction} ·{' '}
                                <span
                                  className={
                                    call.status === 'live'
                                      ? 'text-[#16A34A] font-medium'
                                      : call.status === 'failed'
                                      ? 'text-[#DC2626]'
                                      : ''
                                  }
                                >
                                  {call.status}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="text-xs font-mono tabular-nums font-medium text-slate-900">
                              {formatInr(callCost.totalCostInr)}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-500">
                              {formatDuration(call.durationSeconds)} ·{' '}
                              {formatTokens(totalTokens)} tok
                            </div>
                          </div>
                        </button>

                        {isExpanded && (
                          <div className="pt-2 border-t border-slate-100 space-y-2.5">
                            <div className="grid grid-cols-3 gap-2 p-2.5 rounded-md bg-[#F8F9FA] border border-slate-200 text-[11px]">
                              <div>
                                <div className="text-slate-500">Tokens</div>
                                <div className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                                  {formatTokens(totalTokens)}
                                </div>
                              </div>
                              <div>
                                <div className="text-slate-500">AI + Line</div>
                                <div className="font-mono tabular-nums text-slate-700 mt-0.5">
                                  {formatInr(callCost.aiCostInr)} +{' '}
                                  {formatInr(callCost.telephonyCostInr)}
                                </div>
                              </div>
                              <div className="text-right">
                                <div className="text-slate-500">Started</div>
                                <div className="font-mono tabular-nums text-slate-700 mt-0.5">
                                  {new Date(call.startedAt).toLocaleTimeString(
                                    [],
                                    {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    }
                                  )}
                                </div>
                              </div>
                            </div>

                            {call.hasRecording && call.audioUrl && (
                              <div className="space-y-1">
                                <div className="text-[11px] font-medium text-slate-600">
                                  Recorded Call Audio
                                </div>
                                <audio
                                  controls
                                  preload="metadata"
                                  src={call.audioUrl}
                                  className="w-full h-9"
                                />
                              </div>
                            )}

                            {call.overview ? (
                              <div className="p-2.5 rounded-md bg-[#F8F9FA] border border-slate-200 space-y-1">
                                <div className="text-xs font-semibold text-slate-900">
                                  {call.overview.headline}
                                </div>
                                <p className="text-[11px] text-slate-600 leading-relaxed">
                                  {call.overview.summary}
                                </p>
                                <div className="text-[11px] text-slate-500 pt-0.5">
                                  {call.overview.customerIntent} ·{' '}
                                  {call.overview.outcome} ·{' '}
                                  {call.overview.sentiment}
                                </div>
                              </div>
                            ) : call.overviewStatus === 'pending' &&
                              call.status !== 'live' ? (
                              <div className="text-[11px] text-slate-500">
                                Generating AI call overview...
                              </div>
                            ) : null}

                            {call.transcript.length === 0 ? (
                              <p className="text-xs text-slate-500">
                                No spoken transcript captured for this call yet.
                              </p>
                            ) : (
                              call.transcript.map((entry) => (
                                <div key={entry.id} className="text-xs space-y-0.5">
                                  <div className="flex items-center justify-between text-[11px]">
                                    <span
                                      className={`font-medium ${
                                        entry.role === 'agent'
                                          ? 'text-[#2563EB]'
                                          : 'text-slate-900'
                                      }`}
                                    >
                                      {entry.role === 'tool' ? (
                                        <span className="inline-flex items-center gap-1 font-mono">
                                          <Wrench className="w-3 h-3" />
                                          {entry.toolName}
                                        </span>
                                      ) : entry.role === 'user' ? (
                                        'Caller'
                                      ) : (
                                        call.agentName
                                      )}
                                    </span>
                                    <span className="font-mono tabular-nums text-slate-400">
                                      {entry.timestamp}
                                    </span>
                                  </div>
                                  <p className="text-slate-700 leading-relaxed">
                                    {entry.text}
                                  </p>
                                </div>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
