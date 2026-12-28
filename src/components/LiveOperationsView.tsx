import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  BellOff,
  Ear,
  Grid3X3,
  Headphones,
  Lock,
  Phone,
  PhoneCall,
  PhoneForwarded,
  PhoneIncoming,
  PhoneOff,
  PhoneOutgoing,
  RefreshCw,
  ShieldCheck,
  UserSearch,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  calculateCallCost,
  formatInr,
  formatTokens,
  formatUsd,
} from '../lib/pricing';
import {
  attachAudioUnlockListener,
  playRingtonePreview,
  startLoopingRingtone,
  stopLoopingRingtone,
} from '../lib/ringtone';
import {
  ActiveCallSnapshot,
  CallSessionRecord,
  LiveCallerCrmInfo,
  OperationsSnapshot,
  OperatorAuthStatus,
  OperatorSessionInfo,
  PricingConfig,
  VoiceAgent,
} from '../types/agent';
import { AgentAvatar } from './AgentAvatar';
import {
  CustomerCrmDetails,
  extractBalanceSummary,
} from './CustomerCrmDetails';
import { OperatorSettingsModal } from './OperatorSettingsModal';
import {
  OperatorSoftphoneDock,
  type SoftphoneSessionMode,
} from './OperatorSoftphoneDock';
import { WebDialpadModal } from './WebDialpadModal';

interface LiveOperationsViewProps {
  agents: VoiceAgent[];
  recordedCalls: CallSessionRecord[];
  pricing: PricingConfig;
  externalAuthStatus?: OperatorAuthStatus | null;
  externalAuthToken?: string | null;
  externalOperatorSession?: OperatorSessionInfo | null;
  onExternalSessionChange?: (token: string | null, session: OperatorSessionInfo | null) => void;
  onExternalAuthRefresh?: () => Promise<void>;
  onOpenSettings?: () => void;
  onStartQuickCall: (agentId?: string) => void;
  onOpenTelecmi: () => void;
  onOpenBilling: () => void;
  onOpenRecording: (callId: string) => void;
  onSelectAgentInStudio: (agentId: string) => void;
  onActiveCallCountChange?: (count: number) => void;
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatTimeShort(iso: string): string {
  return new Date(iso).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatTimeWithSeconds(iso: string): string {
  return new Date(iso).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function getActivityText(activity: ActiveCallSnapshot['activity']): string {
  if (activity === 'speaking') return 'Agent speaking';
  if (activity === 'thinking') return 'Running tools';
  return 'Listening';
}

export function LiveOperationsView({
  agents,
  recordedCalls,
  pricing,
  externalAuthStatus,
  externalAuthToken,
  externalOperatorSession,
  onExternalSessionChange,
  onExternalAuthRefresh,
  onOpenSettings,
  onStartQuickCall,
  onOpenTelecmi,
  onOpenBilling,
  onOpenRecording,
  onSelectAgentInStudio,
  onActiveCallCountChange,
}: LiveOperationsViewProps) {
  const [snapshot, setSnapshot] = useState<OperationsSnapshot | null>(null);
  const [streamConnected, setStreamConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [chartMode, setChartMode] = useState<'concurrent' | 'hourly'>('concurrent');
  const [hoveredConcurrentIdx, setHoveredConcurrentIdx] = useState<number | null>(
    null
  );
  const [hoveredHourIdx, setHoveredHourIdx] = useState<number | null>(null);
  const [operatorName, setOperatorName] = useState<string>(() => {
    try {
      return localStorage.getItem('cadence_operator_name') || 'Staff';
    } catch {
      return 'Staff';
    }
  });
  const [soundAlerts, setSoundAlerts] = useState(true);
  const [softphoneSession, setSoftphoneSession] = useState<{
    call: ActiveCallSnapshot;
    mode: SoftphoneSessionMode;
  } | null>(null);
  const [confirmHangupId, setConfirmHangupId] = useState<string | null>(null);
  const [dialpadOpen, setDialpadOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'fallback' | 'access' | null>(null);
  const [authStatusLocal, setAuthStatusLocal] = useState<OperatorAuthStatus | null>(null);
  // Kept strictly in React memory (never persisted to localStorage/sessionStorage)
  const [authTokenLocal, setAuthTokenLocal] = useState<string | null>(null);
  const [operatorSessionLocal, setOperatorSessionLocal] = useState<OperatorSessionInfo | null>(null);

  const authStatus = externalAuthStatus !== undefined ? externalAuthStatus : authStatusLocal;
  const authToken = externalAuthToken !== undefined ? externalAuthToken : authTokenLocal;
  const operatorSession =
    externalOperatorSession !== undefined ? externalOperatorSession : operatorSessionLocal;

  const setSharedSession = (token: string | null, session: OperatorSessionInfo | null) => {
    if (onExternalSessionChange) {
      onExternalSessionChange(token, session);
    } else {
      setAuthTokenLocal(token);
      setOperatorSessionLocal(session);
    }
  };

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const [silencedTransferIds, setSilencedTransferIds] = useState<string[]>([]);
  const [expandedCrmIds, setExpandedCrmIds] = useState<Record<string, boolean>>({});
  const [fetchedCrmByCall, setFetchedCrmByCall] = useState<
    Record<
      string,
      {
        crmInfo: LiveCallerCrmInfo | null;
        quotes: unknown;
        loading: boolean;
        error: string | null;
      }
    >
  >({});
  const baseTitleRef = useRef<string>(typeof document !== 'undefined' ? document.title : 'Cadence');

  const fetchLiveCallCrm = useCallback(
    async (call: ActiveCallSnapshot) => {
      const rawPhone = call.direction === 'outbound' ? call.to : call.from;
      const digits = (rawPhone || '').replace(/\D/g, '');
      const mobile = digits.length >= 10 ? digits.slice(-10) : '';
      if (!mobile) {
        setFetchedCrmByCall((prev) => ({
          ...prev,
          [call.id]: {
            crmInfo: call.crmInfo ?? null,
            quotes: prev[call.id]?.quotes ?? null,
            loading: false,
            error: 'No 10-digit mobile number available for this call.',
          },
        }));
        return;
      }

      setFetchedCrmByCall((prev) => ({
        ...prev,
        [call.id]: {
          crmInfo: prev[call.id]?.crmInfo ?? call.crmInfo ?? null,
          quotes: prev[call.id]?.quotes ?? null,
          loading: true,
          error: null,
        },
      }));

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
      }

      try {
        const [crmRes, quoteRes] = await Promise.all([
          fetch('/api/padmashree/customer-lookup', {
            method: 'POST',
            headers,
            body: JSON.stringify({ mobile }),
          }),
          fetch('/api/padmashree/quotations', {
            method: 'POST',
            headers,
            body: JSON.stringify({ mobile }),
          }).catch(() => null),
        ]);

        if (crmRes.status === 401) {
          setSettingsTab('access');
          setFetchedCrmByCall((prev) => ({
            ...prev,
            [call.id]: {
              crmInfo: prev[call.id]?.crmInfo ?? call.crmInfo ?? null,
              quotes: prev[call.id]?.quotes ?? null,
              loading: false,
              error: 'Sign in required to load customer details.',
            },
          }));
          return;
        }

        const crmPayload = (await crmRes.json().catch(() => null)) as {
          crmInfo?: LiveCallerCrmInfo | null;
          error?: string;
        } | null;

        let quotesPayload: unknown = null;
        if (quoteRes && quoteRes.ok) {
          const qp = (await quoteRes.json().catch(() => null)) as {
            data?: unknown;
          } | null;
          quotesPayload = qp?.data ?? qp;
        }

        if (!crmRes.ok) {
          setFetchedCrmByCall((prev) => ({
            ...prev,
            [call.id]: {
              crmInfo: prev[call.id]?.crmInfo ?? call.crmInfo ?? null,
              quotes: quotesPayload ?? prev[call.id]?.quotes ?? null,
              loading: false,
              error: crmPayload?.error || 'Could not load customer details.',
            },
          }));
          return;
        }

        setFetchedCrmByCall((prev) => ({
          ...prev,
          [call.id]: {
            crmInfo: crmPayload?.crmInfo ?? call.crmInfo ?? null,
            quotes: quotesPayload,
            loading: false,
            error: null,
          },
        }));
      } catch {
        setFetchedCrmByCall((prev) => ({
          ...prev,
          [call.id]: {
            crmInfo: prev[call.id]?.crmInfo ?? call.crmInfo ?? null,
            quotes: prev[call.id]?.quotes ?? null,
            loading: false,
            error: 'Network error while fetching Padmashree CRM.',
          },
        }));
      }
    },
    [authToken]
  );

  const fetchSnapshot = useCallback(async () => {
    try {
      const res = await fetch('/api/operations/live');
      if (res.ok) {
        const data = (await res.json()) as OperationsSnapshot;
        setSnapshot(data);
      }
    } catch {
      // ignore transient network error
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshAuthStatus = useCallback(async () => {
    if (onExternalAuthRefresh) {
      await onExternalAuthRefresh();
      return;
    }
    try {
      const res = await fetch('/api/operator/auth/status');
      if (res.ok) {
        setAuthStatusLocal((await res.json()) as OperatorAuthStatus);
      }
    } catch {
      // ignore transient error
    }
  }, [onExternalAuthRefresh]);

  useEffect(() => {
    if (externalAuthStatus === undefined) {
      void refreshAuthStatus();
    }
  }, [externalAuthStatus, refreshAuthStatus]);

  const effectiveOperatorName = operatorSession?.displayName || operatorName;

  const ensureOperatorAccess = (callback: () => void) => {
    if (authStatus?.authRequired && !authToken) {
      setSettingsTab('access');
      return;
    }
    callback();
  };

  // Connect to real-time /ws/ops stream with automatic reconnect
  useEffect(() => {
    let unmounted = false;
    void fetchSnapshot();

    const connectWs = () => {
      if (unmounted) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws/ops`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!unmounted) {
          setStreamConnected(true);
          setLoading(false);
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'ops_snapshot' && msg.snapshot) {
            setSnapshot(msg.snapshot as OperationsSnapshot);
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        if (unmounted) return;
        setStreamConnected(false);
        reconnectTimerRef.current = window.setTimeout(connectWs, 2500);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connectWs();

    return () => {
      unmounted = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [fetchSnapshot]);

  // Live 1-second clock tick for real-time call durations & burn rate
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const activeCalls = snapshot?.activeCalls ?? [];
  const transferRequests = useMemo(
    () => activeCalls.filter((c) => c.controlMode === 'transfer_requested'),
    [activeCalls]
  );

  // Attach one-time user-gesture audio unlock so incoming calls can ring clearly
  useEffect(() => {
    attachAudioUnlockListener();
    return () => {
      stopLoopingRingtone();
    };
  }, []);

  // Clean up silenced IDs once those transfer calls are answered or ended
  useEffect(() => {
    const activeTransferIds = new Set(transferRequests.map((c) => c.id));
    setSilencedTransferIds((prev) => {
      const next = prev.filter((id) => activeTransferIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [transferRequests]);

  const unacknowledgedTransfers = useMemo(
    () =>
      transferRequests.filter(
        (c) =>
          !silencedTransferIds.includes(c.id) &&
          !(softphoneSession?.mode === 'takeover' && softphoneSession.call.id === c.id)
      ),
    [transferRequests, silencedTransferIds, softphoneSession]
  );

  const isRinging = soundAlerts && unacknowledgedTransfers.length > 0;

  // Continuous looping telephone ringtone until operator accepts, silences, or call ends
  useEffect(() => {
    if (isRinging) {
      startLoopingRingtone();
    } else {
      stopLoopingRingtone();
    }
  }, [isRinging]);

  // Flash browser tab title while a transfer is ringing so staff notice in other tabs
  useEffect(() => {
    if (unacknowledgedTransfers.length === 0) {
      document.title = baseTitleRef.current;
      return;
    }
    let showAlert = true;
    const count = unacknowledgedTransfers.length;
    const tick = () => {
      document.title = showAlert
        ? `Incoming Transfer (${count}) — Cadence`
        : baseTitleRef.current;
      showAlert = !showAlert;
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => {
      window.clearInterval(timer);
      document.title = baseTitleRef.current;
    };
  }, [unacknowledgedTransfers.length]);

  const handleSilenceAllTransfers = () => {
    setSilencedTransferIds(transferRequests.map((c) => c.id));
    stopLoopingRingtone();
  };

  const handleResumeRinging = () => {
    setSilencedTransferIds([]);
  };

  const handleOperatorNameChange = (value: string) => {
    setOperatorName(value);
    try {
      localStorage.setItem('cadence_operator_name', value);
    } catch {
      // ignore storage failure
    }
  };

  const handleQuickHangUp = (callId: string) => {
    if (authStatus?.authRequired && !authToken) {
      setSettingsTab('access');
      setConfirmHangupId(null);
      return;
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws/operator`);
    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          action: 'hangup',
          callId,
          operatorName: effectiveOperatorName,
          token: authToken || undefined,
        })
      );
      window.setTimeout(() => ws.close(), 250);
    };
    ws.onerror = () => ws.close();
    setConfirmHangupId(null);
  };

  useEffect(() => {
    onActiveCallCountChange?.(activeCalls.length);
  }, [activeCalls.length, onActiveCallCountChange]);

  // Active calls enriched with real-time ticking duration & live INR spend
  const activeCallMetrics = useMemo(() => {
    return activeCalls.map((call) => {
      const startMs = new Date(call.startedAt).getTime();
      const durationSeconds = Math.max(
        1,
        Math.floor((nowMs - startMs) / 1000)
      );
      const cost = calculateCallCost(
        call.usage,
        durationSeconds,
        call.channel,
        pricing
      );
      return {
        call,
        durationSeconds,
        cost,
      };
    });
  }, [activeCalls, nowMs, pricing]);

  // Aggregate real-time operational spend & throughput (active + completed)
  const opsSummary = useMemo(() => {
    const activeIds = new Set(activeCalls.map((c) => c.id));
    const completedCalls = recordedCalls.filter((c) => !activeIds.has(c.id));

    let completedAiInr = 0;
    let completedTelecmiInr = 0;
    let completedAiUsd = 0;
    let completedTokens = 0;
    let completedDuration = 0;

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayStartMs = todayStart.getTime();
    let todayCallCount = activeCalls.length;

    for (const c of completedCalls) {
      const channel = c.channel === 'telecmi' ? 'telecmi' : 'web';
      const cost = calculateCallCost(c.usage, c.durationSeconds, channel, pricing);
      completedAiInr += cost.aiCostInr;
      completedTelecmiInr += cost.telephonyCostInr;
      completedAiUsd += cost.aiCostUsd;
      completedTokens += c.usage?.totalTokens ?? 0;
      completedDuration += c.durationSeconds;
      if (new Date(c.startedAt).getTime() >= todayStartMs) {
        todayCallCount += 1;
      }
    }

    let liveAiInr = 0;
    let liveTelecmiInr = 0;
    let liveAiUsd = 0;
    let liveTokens = 0;
    let liveDuration = 0;
    let activeWebCount = 0;
    let activeTelecmiCount = 0;
    const activeAgentIds = new Set<string>();

    for (const item of activeCallMetrics) {
      liveAiInr += item.cost.aiCostInr;
      liveTelecmiInr += item.cost.telephonyCostInr;
      liveAiUsd += item.cost.aiCostUsd;
      liveTokens += item.call.usage.totalTokens;
      liveDuration += item.durationSeconds;
      activeAgentIds.add(item.call.agentId);
      if (item.call.channel === 'telecmi') activeTelecmiCount += 1;
      else activeWebCount += 1;
    }

    const totalAiInr = completedAiInr + liveAiInr;
    const totalTelecmiInr = completedTelecmiInr + liveTelecmiInr;
    const totalSpendInr = totalAiInr + totalTelecmiInr;
    const liveSpendInr = liveAiInr + liveTelecmiInr;
    const totalTokens = completedTokens + liveTokens;
    const totalCallsAll = completedCalls.length + activeCalls.length;
    const avgDurationSeconds =
      totalCallsAll > 0
        ? Math.round((completedDuration + liveDuration) / totalCallsAll)
        : 0;

    // Live burn rate (INR / min summed across all active concurrent calls)
    const burnRateInrPerMin = activeCallMetrics.reduce((acc, item) => {
      if (item.durationSeconds <= 0) return acc;
      const minutes = Math.max(5, item.durationSeconds) / 60;
      return acc + item.cost.totalCostInr / minutes;
    }, 0);

    return {
      activeCount: activeCalls.length,
      activeWebCount,
      activeTelecmiCount,
      activeAgentCount: activeAgentIds.size,
      peakConcurrent: snapshot?.peakConcurrent ?? activeCalls.length,
      totalSpendInr,
      liveSpendInr,
      totalAiInr,
      totalTelecmiInr,
      totalAiUsd: completedAiUsd + liveAiUsd,
      totalTokens,
      liveTokens,
      todayCallCount,
      totalCallsAll,
      avgDurationSeconds,
      burnRateInrPerMin,
    };
  }, [activeCallMetrics, activeCalls, pricing, recordedCalls, snapshot?.peakConcurrent]);

  // Per-agent fleet metrics (active + historical calls & spend)
  const agentFleet = useMemo(() => {
    const activeByAgent = new Map<string, ActiveCallSnapshot[]>();
    for (const c of activeCalls) {
      const list = activeByAgent.get(c.agentId) ?? [];
      list.push(c);
      activeByAgent.set(c.agentId, list);
    }

    const activeIds = new Set(activeCalls.map((c) => c.id));

    return agents.map((agent) => {
      const currentActive = activeByAgent.get(agent.id) ?? [];
      const historyForAgent = recordedCalls.filter(
        (c) => c.agentId === agent.id && !activeIds.has(c.id)
      );

      let spendInr = 0;
      let tokens = 0;
      for (const c of historyForAgent) {
        const ch = c.channel === 'telecmi' ? 'telecmi' : 'web';
        spendInr += calculateCallCost(c.usage, c.durationSeconds, ch, pricing)
          .totalCostInr;
        tokens += c.usage?.totalTokens ?? 0;
      }
      for (const ac of currentActive) {
        const dur = Math.max(
          1,
          Math.floor((nowMs - new Date(ac.startedAt).getTime()) / 1000)
        );
        spendInr += calculateCallCost(ac.usage, dur, ac.channel, pricing)
          .totalCostInr;
        tokens += ac.usage.totalTokens;
      }

      const isBoundTelecmi = snapshot?.boundInboundAgentId === agent.id;

      return {
        agent,
        activeCount: currentActive.length,
        totalCalls: historyForAgent.length + currentActive.length,
        tokens,
        spendInr,
        isBoundTelecmi,
      };
    });
  }, [activeCalls, agents, nowMs, pricing, recordedCalls, snapshot?.boundInboundAgentId]);

  // Build 24-hour hourly traffic & INR spend buckets from real calls
  const hourlyBuckets = useMemo(() => {
    const now = new Date(nowMs);
    const currentHourStart = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      now.getHours(),
      0,
      0,
      0
    ).getTime();

    const buckets = Array.from({ length: 24 }, (_, idx) => {
      const bucketMs = currentHourStart - (23 - idx) * 3600 * 1000;
      const d = new Date(bucketMs);
      return {
        hourMs: bucketMs,
        label: d.toLocaleTimeString([], { hour: '2-digit', hour12: false }),
        fullLabel: d.toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        }),
        webCalls: 0,
        telecmiCalls: 0,
        totalCalls: 0,
        spendInr: 0,
        tokens: 0,
      };
    });

    const activeIds = new Set(activeCalls.map((c) => c.id));
    const oldestMs = buckets[0].hourMs;

    const addCallToBucket = (
      startedAt: string,
      channel: 'web' | 'telecmi',
      durationSeconds: number,
      usage: CallSessionRecord['usage']
    ) => {
      const startMs = new Date(startedAt).getTime();
      if (startMs < oldestMs) return;
      const idx = Math.min(
        23,
        Math.max(0, Math.floor((startMs - oldestMs) / (3600 * 1000)))
      );
      const b = buckets[idx];
      if (!b) return;
      if (channel === 'telecmi') b.telecmiCalls += 1;
      else b.webCalls += 1;
      b.totalCalls += 1;
      b.tokens += usage?.totalTokens ?? 0;
      b.spendInr += calculateCallCost(usage, durationSeconds, channel, pricing)
        .totalCostInr;
    };

    for (const c of recordedCalls) {
      if (activeIds.has(c.id)) continue;
      addCallToBucket(
        c.startedAt,
        c.channel === 'telecmi' ? 'telecmi' : 'web',
        c.durationSeconds,
        c.usage
      );
    }

    for (const item of activeCallMetrics) {
      addCallToBucket(
        item.call.startedAt,
        item.call.channel,
        item.durationSeconds,
        item.call.usage
      );
    }

    return buckets;
  }, [activeCallMetrics, activeCalls, nowMs, pricing, recordedCalls]);

  // SVG chart geometry for Live Concurrent Call Traffic (10-minute rolling series)
  const trafficSeries = snapshot?.trafficSeries ?? [];
  const maxConcurrentY = useMemo(() => {
    let maxVal = 2;
    for (const pt of trafficSeries) {
      if (pt.totalConcurrent > maxVal) maxVal = pt.totalConcurrent;
    }
    return Math.max(2, Math.ceil(maxVal));
  }, [trafficSeries]);

  const maxHourlyCalls = useMemo(() => {
    let maxVal = 2;
    for (const b of hourlyBuckets) {
      if (b.totalCalls > maxVal) maxVal = b.totalCalls;
    }
    return maxVal;
  }, [hourlyBuckets]);

  const aiSharePct =
    opsSummary.totalSpendInr > 0
      ? Math.min(100, (opsSummary.totalAiInr / opsSummary.totalSpendInr) * 100)
      : 100;
  const telecmiSharePct = Math.max(0, 100 - aiSharePct);

  const hoveredConcurrent =
    hoveredConcurrentIdx !== null ? trafficSeries[hoveredConcurrentIdx] : null;
  const hoveredHour =
    hoveredHourIdx !== null ? hourlyBuckets[hoveredHourIdx] : null;

  return (
    <div className="flex-1 overflow-y-auto bg-[#F8F9FA]">
      <div className="max-w-[1440px] mx-auto px-6 py-6 space-y-6">
        {/* Operational Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-lg font-semibold text-slate-900">
                Live Operations
              </h2>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    streamConnected ? 'bg-[#16A34A]' : 'bg-[#D97706]'
                  }`}
                  aria-hidden="true"
                />
                <span className={streamConnected ? 'text-[#16A34A] font-medium' : 'text-[#D97706] font-medium'}>
                  {streamConnected ? 'Live stream connected' : 'Reconnecting stream...'}
                </span>
              </span>
            </div>
            <p className="text-sm text-slate-500 mt-0.5">
              Real-time overview of concurrent voice traffic, active agents, and live spend in Indian Rupees (INR).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-600">
              <Headphones className="w-3.5 h-3.5 text-slate-400" />
              <input
                type="text"
                aria-label="Operator display name"
                value={effectiveOperatorName}
                disabled={Boolean(operatorSession)}
                onChange={(e) => handleOperatorNameChange(e.target.value)}
                placeholder="Your name"
                maxLength={40}
                className="w-24 text-xs text-slate-900 font-medium focus:outline-none bg-transparent disabled:text-slate-700"
              />
            </label>
            <button
              type="button"
              onClick={() => setDialpadOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              <Grid3X3 className="w-3.5 h-3.5 text-[#2563EB]" />
              Dialpad
            </button>
            <button
              type="button"
              onClick={() => {
                if (onOpenSettings && operatorSession?.role === 'admin') {
                  onOpenSettings();
                } else {
                  setSettingsTab(
                    authStatus?.authRequired && !operatorSession ? 'access' : 'fallback'
                  );
                }
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                authStatus?.authRequired && !operatorSession
                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {authStatus?.authRequired && !operatorSession ? (
                <>
                  <Lock className="w-3.5 h-3.5" />
                  Staff Sign In
                </>
              ) : (
                <>
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  Fallback &amp; Access
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSoundAlerts((v) => !v)}
              title={soundAlerts ? 'Mute transfer ring alert' : 'Enable transfer ring alert'}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                soundAlerts
                  ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
              }`}
            >
              {soundAlerts ? (
                <Bell className={`w-3.5 h-3.5 text-[#2563EB] ${isRinging ? 'animate-bounce' : ''}`} />
              ) : (
                <BellOff className="w-3.5 h-3.5" />
              )}
              {soundAlerts ? (isRinging ? 'Ringing...' : 'Ring On') : 'Ring Off'}
            </button>
            {soundAlerts && (
              <button
                type="button"
                onClick={() => playRingtonePreview()}
                title="Test ringtone sound"
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                <Volume2 className="w-3.5 h-3.5" />
                Test
              </button>
            )}
            <button
              type="button"
              onClick={() => void fetchSnapshot()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Sync
            </button>
            <button
              type="button"
              onClick={onOpenBilling}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Billing &amp; Rates
            </button>
            <button
              type="button"
              onClick={() => onStartQuickCall()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] transition-colors whitespace-nowrap shrink-0"
            >
              <Phone className="w-3.5 h-3.5" />
              Start Live Call
            </button>
          </div>
        </div>

        {/* Active Browser Softphone / Silent Listen-In Console */}
        {softphoneSession && (() => {
          const liveMatch = snapshot?.activeCalls.find(
            (c) => c.id === softphoneSession.call.id
          );
          const effectiveSoftphoneCrm =
            liveMatch?.crmInfo ??
            fetchedCrmByCall[softphoneSession.call.id]?.crmInfo ??
            softphoneSession.call.crmInfo ??
            null;
          return (
            <OperatorSoftphoneDock
              callId={softphoneSession.call.id}
              initialMode={softphoneSession.mode}
              operatorName={effectiveOperatorName}
              authToken={authToken}
              initialCallerPhone={
                softphoneSession.call.direction === 'outbound'
                  ? softphoneSession.call.to
                  : softphoneSession.call.from
              }
              initialCallerName={
                effectiveSoftphoneCrm?.name ||
                liveMatch?.callerName ||
                softphoneSession.call.callerName
              }
              initialAgentName={softphoneSession.call.agentName}
              initialReason={softphoneSession.call.transferReason}
              initialDepartment={softphoneSession.call.transferDepartment}
              liveCrmInfo={effectiveSoftphoneCrm}
              onRequireAuth={() => setSettingsTab('access')}
              onClose={() => setSoftphoneSession(null)}
            />
          );
        })()}

        {/* Web Dialpad Modal */}
        {dialpadOpen && (
          <WebDialpadModal
            agents={agents}
            telecmiConfigured={Boolean(snapshot?.telecmiConfigured)}
            authToken={authToken}
            onRequireAuth={() => setSettingsTab('access')}
            onClose={() => setDialpadOpen(false)}
          />
        )}

        {/* Mobile Fallback & Staff Access Settings Modal */}
        {settingsTab && (
          <OperatorSettingsModal
            initialTab={settingsTab}
            authStatus={authStatus}
            session={operatorSession}
            authToken={authToken}
            onSessionChange={(token, session) => {
              setSharedSession(token, session);
            }}
            onAuthStatusRefresh={refreshAuthStatus}
            onClose={() => setSettingsTab(null)}
          />
        )}

        {/* Incoming Human Transfer Queue Alert Banner */}
        {transferRequests.length > 0 && (
          <section
            aria-label="Incoming transfer requests"
            className="bg-amber-50 border border-amber-300 rounded-lg overflow-hidden"
          >
            <div
              className={`px-6 py-3 border-b border-amber-200 flex flex-wrap items-center justify-between gap-3 ${
                isRinging ? 'bg-amber-100/90' : ''
              }`}
            >
              <div className="flex items-center gap-2">
                <span
                  className={`w-2.5 h-2.5 rounded-full bg-amber-600 ${
                    isRinging ? 'animate-ping' : 'animate-pulse'
                  }`}
                />
                <h3 className="text-sm font-semibold text-amber-950">
                  {isRinging
                    ? `Incoming Transfer Ringing (${transferRequests.length})`
                    : `Transfer Requests Waiting (${transferRequests.length})`}
                </h3>
              </div>
              <div className="flex items-center gap-2.5">
                {soundAlerts && (
                  isRinging ? (
                    <button
                      type="button"
                      onClick={handleSilenceAllTransfers}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-amber-400 bg-white text-amber-900 hover:bg-amber-50 whitespace-nowrap"
                    >
                      <VolumeX className="w-3.5 h-3.5" />
                      Silence Ring
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleResumeRinging}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-amber-300 bg-white text-amber-900 hover:bg-amber-50 whitespace-nowrap"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      Resume Ring
                    </button>
                  )
                )}
                <span className="text-xs text-amber-800 hidden sm:inline">
                  Click Accept &amp; Take Over to stop ringing and answer
                </span>
              </div>
            </div>
            <div className="divide-y divide-amber-200/80">
              {transferRequests.map((call) => {
                const callerLabel = call.callerName
                  ? `${call.callerName} (${call.direction === 'outbound' ? call.to : call.from})`
                  : call.direction === 'outbound'
                  ? call.to
                  : call.from;
                return (
                  <div
                    key={call.id}
                    className="px-6 py-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">
                        {callerLabel}{' '}
                        <span className="font-normal text-slate-500">
                          · {call.transferDepartment || 'Sales / Support'}
                        </span>
                      </div>
                      <p className="text-xs text-amber-900 mt-0.5 truncate">
                        {call.transferReason || 'Caller requested a human specialist'}
                      </p>
                      {call.fallbackStatus === 'triggered' && call.fallbackTargetPhone && (
                        <p className="text-[11px] font-medium text-amber-800 mt-1 inline-flex items-center gap-1">
                          <PhoneForwarded className="w-3 h-3" />
                          Mobile fallback alerted (+{call.fallbackTargetPhone})
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {call.fallbackStatus === 'triggered' && (
                        <a
                          href={`tel:+${(call.direction === 'outbound' ? call.to : call.from).replace(/\D/g, '')}`}
                          className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-lg border border-amber-300 bg-white text-amber-950 hover:bg-amber-100 whitespace-nowrap"
                        >
                          <PhoneForwarded className="w-3.5 h-3.5" />
                          Call Back
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          ensureOperatorAccess(() =>
                            setSoftphoneSession({ call, mode: 'monitor' })
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap"
                      >
                        <Ear className="w-3.5 h-3.5" />
                        Listen In
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          ensureOperatorAccess(() =>
                            setSoftphoneSession({ call, mode: 'takeover' })
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] transition-colors whitespace-nowrap"
                      >
                        <Headphones className="w-3.5 h-3.5" />
                        Accept &amp; Take Over
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* 4-Column Operational KPI Strip */}
        <section
          aria-label="Real-time operational metrics"
          className="bg-white border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200"
        >
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">
              Concurrent Calls
            </div>
            <div className="flex items-baseline gap-2.5 mt-1.5">
              <span className="text-2xl font-mono tabular-nums font-semibold text-slate-900">
                {opsSummary.activeCount}
              </span>
              <span
                className={`text-xs font-medium ${
                  opsSummary.activeCount > 0 ? 'text-[#16A34A]' : 'text-slate-400'
                }`}
              >
                {opsSummary.activeCount > 0 ? 'Live now' : 'Standby'}
              </span>
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-500 mt-1.5">
              {opsSummary.activeTelecmiCount} TeleCMI · {opsSummary.activeWebCount} Web · Peak {opsSummary.peakConcurrent}
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">
              Active Voice Agents
            </div>
            <div className="flex items-baseline gap-2 mt-1.5">
              <span className="text-2xl font-mono tabular-nums font-semibold text-slate-900">
                {opsSummary.activeAgentCount}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                / {agents.length} configured
              </span>
            </div>
            <div className="text-xs text-slate-500 mt-1.5 truncate">
              Inbound line: {snapshot?.boundInboundAgentName ?? agents[0]?.name ?? 'Unassigned'}
              {snapshot?.telecmiLineDisplay ? ` (${snapshot.telecmiLineDisplay})` : ''}
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">
              Real-Time Total Spend (INR)
            </div>
            <div className="text-2xl font-mono tabular-nums font-semibold text-slate-900 mt-1.5">
              {formatInr(opsSummary.totalSpendInr)}
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-500 mt-1.5">
              Live {formatInr(opsSummary.liveSpendInr)} ·{' '}
              {opsSummary.burnRateInrPerMin > 0
                ? `${formatInr(opsSummary.burnRateInrPerMin)}/min`
                : formatUsd(opsSummary.totalAiUsd)}
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">
              Token Throughput &amp; Volume
            </div>
            <div className="text-2xl font-mono tabular-nums font-semibold text-slate-900 mt-1.5">
              {formatTokens(opsSummary.totalTokens)}
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-500 mt-1.5">
              {opsSummary.todayCallCount} calls today · Avg {formatDuration(opsSummary.avgDurationSeconds)}
            </div>
          </div>
        </section>

        {/* Focal Visualization: Concurrent Call Traffic & 24h Volume/Spend */}
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {chartMode === 'concurrent'
                  ? 'Concurrent Call Traffic (Live 10-Minute Window)'
                  : '24-Hour Call Volume & Spend (INR)'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {chartMode === 'concurrent'
                  ? 'Real-time active voice sessions sampled every 10 seconds across TeleCMI phone and Web channels.'
                  : 'Hourly completed and live call distribution with real-time INR spend totals.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              {/* Clean legend */}
              <div className="flex items-center gap-4 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#2563EB]" aria-hidden="true" />
                  TeleCMI Phone
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-slate-800" aria-hidden="true" />
                  Web Voice
                </span>
              </div>

              {/* Interactive chart view switch */}
              <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                <button
                  type="button"
                  onClick={() => setChartMode('concurrent')}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    chartMode === 'concurrent'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Live Concurrency
                </button>
                <button
                  type="button"
                  onClick={() => setChartMode('hourly')}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    chartMode === 'hourly'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  24h Volume &amp; INR
                </button>
              </div>
            </div>
          </div>

          <div className="px-6 py-5">
            {/* Hover Readout Bar */}
            <div className="flex items-center justify-between text-xs text-slate-500 mb-3 min-h-[20px]">
              {chartMode === 'concurrent' ? (
                hoveredConcurrent ? (
                  <div className="font-mono tabular-nums text-slate-700">
                    <span className="font-semibold text-slate-900">
                      {formatTimeWithSeconds(hoveredConcurrent.timestamp)}
                    </span>{' '}
                    · Total {hoveredConcurrent.totalConcurrent} concurrent ·{' '}
                    {hoveredConcurrent.telecmiConcurrent} TeleCMI ·{' '}
                    {hoveredConcurrent.webConcurrent} Web
                  </div>
                ) : (
                  <div>
                    Hover over timeline to inspect exact concurrent call counts
                  </div>
                )
              ) : hoveredHour ? (
                <div className="font-mono tabular-nums text-slate-700">
                  <span className="font-semibold text-slate-900">
                    {hoveredHour.fullLabel}
                  </span>{' '}
                  · {hoveredHour.totalCalls}{' '}
                  {hoveredHour.totalCalls === 1 ? 'call' : 'calls'} (
                  {hoveredHour.telecmiCalls} TeleCMI, {hoveredHour.webCalls} Web) ·{' '}
                  {formatTokens(hoveredHour.tokens)} tokens ·{' '}
                  <span className="font-semibold text-slate-900">
                    {formatInr(hoveredHour.spendInr)}
                  </span>
                </div>
              ) : (
                <div>
                  Hover over any hour bar to inspect volume, tokens, and INR spend
                </div>
              )}

              <div className="font-mono tabular-nums text-[11px] text-slate-400">
                Updated {snapshot ? formatTimeWithSeconds(snapshot.serverTime) : '--:--:--'}
              </div>
            </div>

            {chartMode === 'concurrent' ? (
              /* Stepped Area Chart for Real-Time Concurrent Call Traffic */
              <div className="w-full overflow-x-auto">
                <svg
                  viewBox="0 0 960 210"
                  className="w-full h-[210px] min-w-[600px] select-none"
                  role="img"
                  aria-label="Concurrent call traffic over the last 10 minutes"
                  onMouseLeave={() => setHoveredConcurrentIdx(null)}
                >
                  {/* Horizontal Gridlines & Y Labels */}
                  {Array.from({ length: maxConcurrentY + 1 }, (_, tick) => {
                    const y = 175 - (tick / maxConcurrentY) * 150;
                    return (
                      <g key={tick}>
                        <line
                          x1={40}
                          y1={y}
                          x2={945}
                          y2={y}
                          stroke="#E2E8F0"
                          strokeDasharray={tick === 0 ? undefined : '3 3'}
                          strokeWidth={1}
                        />
                        <text
                          x={30}
                          y={y + 4}
                          textAnchor="end"
                          className="fill-slate-400 text-[10px] font-mono"
                        >
                          {tick}
                        </text>
                      </g>
                    );
                  })}

                  {/* Total Concurrent Area + Line & TeleCMI Sub-Area */}
                  {trafficSeries.length > 1 && (() => {
                    const chartLeft = 40;
                    const chartWidth = 905;
                    const baseY = 175;
                    const plotH = 150;
                    const stepX = chartWidth / (trafficSeries.length - 1);

                    const buildStepPaths = (
                      getValue: (pt: (typeof trafficSeries)[number]) => number
                    ) => {
                      let line = '';
                      for (let i = 0; i < trafficSeries.length; i++) {
                        const x = chartLeft + i * stepX;
                        const y = baseY - (getValue(trafficSeries[i]) / maxConcurrentY) * plotH;
                        if (i === 0) {
                          line += `M ${x} ${y}`;
                        } else {
                          const prevY =
                            baseY - (getValue(trafficSeries[i - 1]) / maxConcurrentY) * plotH;
                          line += ` L ${x} ${prevY} L ${x} ${y}`;
                        }
                      }
                      const lastX = chartLeft + (trafficSeries.length - 1) * stepX;
                      const area = `${line} L ${lastX} ${baseY} L ${chartLeft} ${baseY} Z`;
                      return { line, area };
                    };

                    const totalPaths = buildStepPaths((pt) => pt.totalConcurrent);
                    const telecmiPaths = buildStepPaths((pt) => pt.telecmiConcurrent);

                    return (
                      <>
                        {/* Total concurrent fill (Web + TeleCMI) */}
                        <path
                          d={totalPaths.area}
                          fill="#0F172A"
                          fillOpacity={0.09}
                        />
                        {/* TeleCMI phone concurrent fill */}
                        <path
                          d={telecmiPaths.area}
                          fill="#2563EB"
                          fillOpacity={0.22}
                        />
                        {/* Total line */}
                        <path
                          d={totalPaths.line}
                          fill="none"
                          stroke="#0F172A"
                          strokeWidth={2}
                        />
                        {/* TeleCMI line */}
                        <path
                          d={telecmiPaths.line}
                          fill="none"
                          stroke="#2563EB"
                          strokeWidth={2}
                        />

                        {/* Hover indicator line & dot */}
                        {hoveredConcurrentIdx !== null &&
                          trafficSeries[hoveredConcurrentIdx] && (() => {
                            const hx = chartLeft + hoveredConcurrentIdx * stepX;
                            const hy =
                              baseY -
                              (trafficSeries[hoveredConcurrentIdx].totalConcurrent /
                                maxConcurrentY) *
                                plotH;
                            return (
                              <g>
                                <line
                                  x1={hx}
                                  y1={20}
                                  x2={hx}
                                  y2={baseY}
                                  stroke="#94A3B8"
                                  strokeDasharray="2 2"
                                />
                                <circle
                                  cx={hx}
                                  cy={hy}
                                  r={4}
                                  fill="#2563EB"
                                  stroke="#FFFFFF"
                                  strokeWidth={2}
                                />
                              </g>
                            );
                          })()}

                        {/* Interactive invisible hit columns */}
                        {trafficSeries.map((pt, i) => {
                          const x = chartLeft + i * stepX;
                          const colW = Math.max(stepX, 8);
                          return (
                            <rect
                              key={pt.timestamp + i}
                              x={x - colW / 2}
                              y={15}
                              width={colW}
                              height={165}
                              fill="transparent"
                              onMouseEnter={() => setHoveredConcurrentIdx(i)}
                            />
                          );
                        })}

                        {/* X-Axis Time Labels every 10 samples */}
                        {trafficSeries.map((pt, i) => {
                          if (i % 10 !== 0 && i !== trafficSeries.length - 1) {
                            return null;
                          }
                          const x = chartLeft + i * stepX;
                          return (
                            <text
                              key={`lbl-${i}`}
                              x={x}
                              y={196}
                              textAnchor={
                                i === 0
                                  ? 'start'
                                  : i === trafficSeries.length - 1
                                  ? 'end'
                                  : 'middle'
                              }
                              className="fill-slate-400 text-[10px] font-mono"
                            >
                              {formatTimeShort(pt.timestamp)}
                            </text>
                          );
                        })}
                      </>
                    );
                  })()}
                </svg>
              </div>
            ) : (
              /* 24-Hour Stacked Call Volume & Spend Chart */
              <div className="w-full overflow-x-auto">
                <svg
                  viewBox="0 0 960 210"
                  className="w-full h-[210px] min-w-[600px] select-none"
                  role="img"
                  aria-label="24 hour call volume and INR spend"
                  onMouseLeave={() => setHoveredHourIdx(null)}
                >
                  {[0, Math.ceil(maxHourlyCalls / 2), maxHourlyCalls].map(
                    (tick, idx) => {
                      const y = 175 - (tick / maxHourlyCalls) * 150;
                      return (
                        <g key={`${tick}-${idx}`}>
                          <line
                            x1={40}
                            y1={y}
                            x2={945}
                            y2={y}
                            stroke="#E2E8F0"
                            strokeDasharray={tick === 0 ? undefined : '3 3'}
                            strokeWidth={1}
                          />
                          <text
                            x={30}
                            y={y + 4}
                            textAnchor="end"
                            className="fill-slate-400 text-[10px] font-mono"
                          >
                            {tick}
                          </text>
                        </g>
                      );
                    }
                  )}

                  {hourlyBuckets.map((bucket, idx) => {
                    const chartLeft = 46;
                    const slotW = 895 / 24;
                    const barW = Math.max(12, slotW - 10);
                    const x = chartLeft + idx * slotW + (slotW - barW) / 2;
                    const baseY = 175;
                    const plotH = 150;

                    const teleH = (bucket.telecmiCalls / maxHourlyCalls) * plotH;
                    const webH = (bucket.webCalls / maxHourlyCalls) * plotH;
                    const isHovered = hoveredHourIdx === idx;

                    return (
                      <g
                        key={bucket.hourMs}
                        onMouseEnter={() => setHoveredHourIdx(idx)}
                      >
                        <rect
                          x={chartLeft + idx * slotW}
                          y={15}
                          width={slotW}
                          height={165}
                          fill={isHovered ? '#F1F5F9' : 'transparent'}
                        />
                        {bucket.telecmiCalls > 0 && (
                          <rect
                            x={x}
                            y={baseY - teleH}
                            width={barW}
                            height={Math.max(3, teleH)}
                            rx={2}
                            fill="#2563EB"
                          />
                        )}
                        {bucket.webCalls > 0 && (
                          <rect
                            x={x}
                            y={baseY - teleH - webH}
                            width={barW}
                            height={Math.max(3, webH)}
                            rx={2}
                            fill="#0F172A"
                          />
                        )}
                        {idx % 3 === 0 || idx === 23 ? (
                          <text
                            x={x + barW / 2}
                            y={196}
                            textAnchor="middle"
                            className="fill-slate-400 text-[10px] font-mono"
                          >
                            {bucket.label}:00
                          </text>
                        ) : null}
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}
          </div>
        </section>

        {/* Bottom 12-Column Operational Workspace */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* LEFT (7 cols): Live Concurrent Calls + Recent Completed Activity */}
          <div className="xl:col-span-7 space-y-6">
            {/* Active Concurrent Calls Panel */}
            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Active Concurrent Calls
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Live voice sessions streaming right now across browser and TeleCMI trunks
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-600">
                  {activeCallMetrics.length} live
                </span>
              </div>

              {activeCallMetrics.length === 0 ? (
                <div className="px-6 py-10 text-center space-y-3">
                  <p className="text-sm font-medium text-slate-900">
                    No calls in progress right now
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                    Start a browser test call or receive/place a TeleCMI phone call to watch live duration, spoken activity, token consumption, and INR spend update in real time.
                  </p>
                  <div className="pt-1 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => onStartQuickCall()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] transition-colors whitespace-nowrap"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      Start Web Voice Call
                    </button>
                    <button
                      type="button"
                      onClick={onOpenTelecmi}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                    >
                      <PhoneCall className="w-3.5 h-3.5" />
                      Open TeleCMI Phone
                    </button>
                  </div>
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {activeCallMetrics.map(({ call, durationSeconds, cost }) => {
                    const fetchedCrm = fetchedCrmByCall[call.id];
                    const effectiveCrm = call.crmInfo ?? fetchedCrm?.crmInfo ?? null;
                    const bal = extractBalanceSummary(effectiveCrm);
                    const rawPhone = call.direction === 'outbound' ? call.to : call.from;
                    const hasPhoneDigits = (rawPhone || '').replace(/\D/g, '').length >= 10;
                    const showCrmToggle = hasPhoneDigits || Boolean(effectiveCrm);
                    const isCrmExpanded =
                      expandedCrmIds[call.id] === true ||
                      (expandedCrmIds[call.id] === undefined &&
                        call.crmInfo?.status === 'hit');

                    return (
                    <div key={call.id} className="px-6 py-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex items-start gap-2.5 min-w-0">
                          {call.channel === 'telecmi' ? (
                            call.direction === 'outbound' ? (
                              <PhoneOutgoing className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
                            ) : (
                              <PhoneIncoming className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                            )
                          ) : (
                            <Volume2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
                              <span className="truncate">{call.agentName}</span>
                              <span className="text-slate-300">·</span>
                              <span className="text-xs font-mono tabular-nums text-slate-600 truncate">
                                {call.channel === 'telecmi'
                                  ? call.direction === 'outbound'
                                    ? call.to
                                    : call.from
                                  : 'Web Call'}
                              </span>
                              {(effectiveCrm?.name || call.callerName) && (
                                <>
                                  <span className="text-slate-300">·</span>
                                  <span className="text-xs font-medium text-slate-800 truncate">
                                    {effectiveCrm?.name || call.callerName}
                                  </span>
                                </>
                              )}
                            </div>
                            <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A] shrink-0" />
                              <span className="text-[#16A34A] font-medium">
                                {getActivityText(call.activity)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {call.channel === 'telecmi'
                                  ? `TeleCMI ${call.direction}`
                                  : `Web ${call.direction}`}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {call.turnCount} turns
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="text-sm font-mono tabular-nums font-semibold text-slate-900">
                            {formatInr(cost.totalCostInr)}
                          </div>
                          <div className="text-xs font-mono tabular-nums text-slate-500 mt-0.5">
                            {formatDuration(durationSeconds)} ·{' '}
                            {formatTokens(call.usage.totalTokens)} tok
                          </div>
                        </div>
                      </div>

                      {effectiveCrm?.status === 'hit' && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] bg-slate-50 border border-slate-200 rounded-md px-3 py-1.5">
                          <span className="font-medium text-slate-700">
                            Padmashree CRM
                          </span>
                          {bal.balanceText && (
                            <span
                              className={`font-mono tabular-nums font-medium ${
                                bal.balanceDue ? 'text-amber-700' : 'text-emerald-700'
                              }`}
                            >
                              Balance: {bal.balanceText}
                            </span>
                          )}
                          {bal.ordersCount > 0 && (
                            <span className="font-mono tabular-nums text-slate-600">
                              Orders: {bal.ordersCount}
                            </span>
                          )}
                          {bal.latestOrderStatus && (
                            <span className="text-slate-600">
                              Status: <strong className="font-medium text-slate-800">{bal.latestOrderStatus}</strong>
                            </span>
                          )}
                          {effectiveCrm.nextAction && (
                            <span className="text-[#2563EB] truncate max-w-xs">
                              Next: {effectiveCrm.nextAction}
                            </span>
                          )}
                        </div>
                      )}

                      {call.lastUtterance && (
                        <p className="text-xs text-slate-600 bg-[#F8F9FA] border border-slate-200 rounded-md px-3 py-2 truncate">
                          &ldquo;{call.lastUtterance}&rdquo;
                        </p>
                      )}

                      <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-slate-500 flex flex-wrap items-center gap-2">
                          {call.canTakeOver ? (
                            <>
                              {call.controlMode === 'human' ? (
                                <span className="text-[#2563EB]">
                                  Live with human operator: {call.operatorName || 'Staff'}
                                </span>
                              ) : call.controlMode === 'transfer_requested' ? (
                                <span className="text-amber-700">
                                  Transfer requested ({call.transferDepartment || 'Sales / Support'})
                                </span>
                              ) : (
                                <span>Handled by AI ({call.agentName})</span>
                              )}
                              {typeof call.monitorCount === 'number' && call.monitorCount > 0 && (
                                <span className="inline-flex items-center gap-1 text-slate-600">
                                  <Ear className="w-3 h-3" />
                                  {call.monitorCount} listening
                                </span>
                              )}
                              {call.fallbackStatus === 'triggered' && call.fallbackTargetPhone && (
                                <span className="inline-flex items-center gap-1 text-amber-700">
                                  <PhoneForwarded className="w-3 h-3" />
                                  Fallback alerted
                                </span>
                              )}
                            </>
                          ) : (
                            <span>Handled by AI ({call.agentName})</span>
                          )}
                        </span>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {showCrmToggle && (
                            <button
                              type="button"
                              onClick={() => {
                                const nextOpen = !isCrmExpanded;
                                setExpandedCrmIds((prev) => ({
                                  ...prev,
                                  [call.id]: nextOpen,
                                }));
                                if (nextOpen && !fetchedCrm?.loading && !fetchedCrm?.crmInfo && !call.crmInfo) {
                                  void fetchLiveCallCrm(call);
                                }
                              }}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                                isCrmExpanded
                                  ? 'border-blue-200 bg-blue-50 text-[#2563EB]'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <UserSearch className="w-3 h-3" />
                              {isCrmExpanded ? 'Hide Customer' : 'Customer Info'}
                            </button>
                          )}
                          {call.canTakeOver && (
                            confirmHangupId === call.id ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setConfirmHangupId(null)}
                                  className="px-2.5 py-1 text-[11px] rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleQuickHangUp(call.id)}
                                  className="px-2.5 py-1 text-[11px] font-medium rounded bg-[#DC2626] text-white hover:bg-red-700"
                                >
                                  Confirm End
                                </button>
                              </>
                            ) : (
                              <>
                                {softphoneSession?.call.id !== call.id && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      ensureOperatorAccess(() =>
                                        setSoftphoneSession({ call, mode: 'monitor' })
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                                  >
                                    <Ear className="w-3 h-3" />
                                    Listen In
                                  </button>
                                )}
                                {call.controlMode === 'human' &&
                                softphoneSession?.call.id !== call.id ? (
                                  <span className="px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 bg-slate-50 text-slate-500">
                                    Owned by {call.operatorName || 'Staff'}
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      ensureOperatorAccess(() =>
                                        setSoftphoneSession({ call, mode: 'takeover' })
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-3 py-1 text-[11px] font-medium rounded bg-[#2563EB] text-white hover:bg-[#1D4ED8] transition-colors whitespace-nowrap"
                                  >
                                    <Headphones className="w-3 h-3" />
                                    {softphoneSession?.call.id === call.id
                                      ? 'Open Console'
                                      : call.controlMode === 'transfer_requested'
                                      ? 'Accept Transfer'
                                      : 'Take Over'}
                                  </button>
                                )}
                                {call.controlMode !== 'human' && (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmHangupId(call.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-red-200 text-[#DC2626] hover:bg-red-50 transition-colors whitespace-nowrap"
                                  >
                                    <PhoneOff className="w-3 h-3" />
                                    Hang Up
                                  </button>
                                )}
                              </>
                            )
                          )}
                        </div>
                      </div>

                      {isCrmExpanded && (
                        <div className="pt-2 border-t border-slate-100">
                          {fetchedCrm?.error && !effectiveCrm ? (
                            <div className="flex items-center justify-between gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                              <span>{fetchedCrm.error}</span>
                              {hasPhoneDigits && (
                                <button
                                  type="button"
                                  onClick={() => void fetchLiveCallCrm(call)}
                                  className="text-[11px] font-medium underline shrink-0"
                                >
                                  Retry
                                </button>
                              )}
                            </div>
                          ) : (
                            <CustomerCrmDetails
                              crmInfo={effectiveCrm}
                              quotationsData={fetchedCrm?.quotes}
                              compact
                              loading={Boolean(fetchedCrm?.loading)}
                              onRefresh={
                                hasPhoneDigits ? () => void fetchLiveCallCrm(call) : undefined
                              }
                            />
                          )}
                        </div>
                      )}
                    </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Recent Completed Calls Operational Ledger */}
            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Recent Completed Calls
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Click any call to play its WAV recording, transcript, and AI overview
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {recordedCalls.length} stored
                </span>
              </div>

              {recordedCalls.length === 0 ? (
                <div className="px-6 py-8 text-center text-xs text-slate-500">
                  Completed browser and TeleCMI calls will appear here automatically.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-[#F8F9FA] text-slate-500 font-medium">
                        <th className="py-2.5 px-6">Agent &amp; Overview</th>
                        <th className="py-2.5 px-3 text-right">Duration</th>
                        <th className="py-2.5 px-3 text-right">Tokens</th>
                        <th className="py-2.5 px-6 text-right">Spend (₹)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {recordedCalls.slice(0, 8).map((call) => {
                        const ch = call.channel === 'telecmi' ? 'telecmi' : 'web';
                        const cost = calculateCallCost(
                          call.usage,
                          call.durationSeconds,
                          ch,
                          pricing
                        );
                        return (
                          <tr
                            key={call.id}
                            onClick={() => onOpenRecording(call.id)}
                            className="cursor-pointer hover:bg-slate-50 transition-colors"
                          >
                            <td className="py-3 px-6 max-w-[320px]">
                              <div className="font-medium text-slate-900 truncate">
                                {call.agentName}{' '}
                                <span className="font-normal text-slate-400">
                                  · {ch === 'telecmi' ? call.from || 'TeleCMI' : 'Web Call'}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                {call.overview?.headline ||
                                  `${call.turnCount} turns · ${new Date(
                                    call.startedAt
                                  ).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}`}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {formatDuration(call.durationSeconds)}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {formatTokens(call.usage?.totalTokens ?? 0)}
                            </td>
                            <td className="py-3 px-6 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              {formatInr(cost.totalCostInr)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          {/* RIGHT (5 cols): Active Voice Agents Fleet + Real-Time INR Spend Split */}
          <div className="xl:col-span-5 space-y-6">
            {/* Active Voice Agents Fleet */}
            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Voice Agents Fleet
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Live concurrency, channel assignment, and per-agent spend
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {agents.length} agents
                </span>
              </div>

              <div className="divide-y divide-slate-100">
                {agentFleet.map(
                  ({
                    agent,
                    activeCount,
                    totalCalls,
                    tokens,
                    spendInr,
                    isBoundTelecmi,
                  }) => (
                    <div
                      key={agent.id}
                      className="px-6 py-3.5 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <AgentAvatar
                          name={agent.name}
                          avatarUrl={agent.avatarUrl}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-sm font-medium text-slate-900 truncate">
                              {agent.name}
                            </span>
                            <span className="text-[11px] text-slate-400 shrink-0">
                              · {agent.voice}
                            </span>
                          </div>
                          <div className="text-xs mt-0.5 truncate">
                            {activeCount > 0 ? (
                              <span className="text-[#16A34A] font-medium">
                                On call ({activeCount} live)
                              </span>
                            ) : isBoundTelecmi ? (
                              <span className="text-[#2563EB] font-medium">
                                Active on TeleCMI line
                              </span>
                            ) : (
                              <span className="text-slate-500">Ready</span>
                            )}
                            <span className="text-slate-400"> · </span>
                            <span className="font-mono tabular-nums text-slate-500">
                              {totalCalls} {totalCalls === 1 ? 'call' : 'calls'}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right">
                          <div className="text-xs font-mono tabular-nums font-semibold text-slate-900">
                            {formatInr(spendInr)}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-500">
                            {formatTokens(tokens)} tok
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onSelectAgentInStudio(agent.id)}
                          aria-label={`Open ${agent.name} in Agent Studio`}
                          className="p-1.5 rounded-md border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 transition-colors"
                        >
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                )}
              </div>
            </section>

            {/* Real-Time Spend Breakdown in INR */}
            <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Spend Composition (INR)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Live AI token charges converted at ₹{pricing.usdToInr}/USD plus TeleCMI line usage
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenBilling}
                  className="text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8] whitespace-nowrap shrink-0"
                >
                  Edit Rates
                </button>
              </div>

              {/* Clean proportional spend bar */}
              <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                <div
                  className="h-full bg-slate-900 transition-all"
                  style={{ width: `${aiSharePct}%` }}
                  title={`AI Token Spend: ${formatInr(opsSummary.totalAiInr)}`}
                />
                {telecmiSharePct > 0 && (
                  <div
                    className="h-full bg-[#2563EB] transition-all"
                    style={{ width: `${telecmiSharePct}%` }}
                    title={`TeleCMI Line Spend: ${formatInr(opsSummary.totalTelecmiInr)}`}
                  />
                )}
              </div>

              <div className="divide-y divide-slate-100 text-xs">
                <div className="py-2.5 flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2 text-slate-700">
                    <span className="w-2 h-2 rounded-xs bg-slate-900 shrink-0" />
                    Gemini Live AI Tokens
                  </span>
                  <span className="font-mono tabular-nums font-medium text-slate-900">
                    {formatInr(opsSummary.totalAiInr)}{' '}
                    <span className="text-slate-400 font-normal">
                      ({formatUsd(opsSummary.totalAiUsd)})
                    </span>
                  </span>
                </div>

                <div className="py-2.5 flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2 text-slate-700">
                    <span className="w-2 h-2 rounded-xs bg-[#2563EB] shrink-0" />
                    TeleCMI Phone Trunk (₹{pricing.telecmiPerMinInr}/min)
                  </span>
                  <span className="font-mono tabular-nums font-medium text-slate-900">
                    {formatInr(opsSummary.totalTelecmiInr)}
                  </span>
                </div>

                <div className="pt-3 flex items-center justify-between gap-3">
                  <span className="font-semibold text-slate-900">
                    Real-Time Total Spend
                  </span>
                  <span className="text-sm font-mono tabular-nums font-semibold text-slate-900">
                    {formatInr(opsSummary.totalSpendInr)}
                  </span>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
