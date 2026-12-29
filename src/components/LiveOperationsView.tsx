import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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
  Play,
  RefreshCw,
  Shield,
  SlidersHorizontal,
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
  soundAlerts?: boolean;
  onToggleSoundAlerts?: () => void;
  onStreamConnectedChange?: (connected: boolean) => void;
  onRingingChange?: (ringing: boolean) => void;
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

function deriveCallOutcome(call: CallSessionRecord): {
  label: string;
  tone: 'success' | 'secondary' | 'neutral';
} {
  const raw = `${call.overview?.outcome ?? ''} ${call.overview?.headline ?? ''} ${call.overview?.summary ?? ''}`.toLowerCase();
  if (/wrong\s*number|mistaken/.test(raw)) {
    return { label: 'Wrong Number', tone: 'neutral' };
  }
  if (/quote\s*sent|quotation\s*(sent|provided|shared|given)|price\s*quoted/.test(raw)) {
    return { label: 'Quote Sent', tone: 'success' };
  }
  if (/lead|qualif|inquir|enquir|book|order|interest|follow/.test(raw)) {
    return { label: 'Lead Qualified', tone: 'secondary' };
  }
  if (call.overviewStatus === 'pending' && !call.overview) {
    return { label: 'Pending', tone: 'neutral' };
  }
  return { label: 'Completed', tone: 'neutral' };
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
  soundAlerts: soundAlertsProp,
  onStreamConnectedChange,
  onRingingChange,
}: LiveOperationsViewProps) {
  const [snapshot, setSnapshot] = useState<OperationsSnapshot | null>(null);
  const [streamConnected, setStreamConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [chartMode, setChartMode] = useState<'hourly' | 'concurrent'>('hourly');
  const [hoveredConcurrentIdx, setHoveredConcurrentIdx] = useState<number | null>(null);
  const [hoveredHourIdx, setHoveredHourIdx] = useState<number | null>(null);
  const [operatorName] = useState<string>(() => {
    try {
      return localStorage.getItem('cadence_operator_name') || 'Staff';
    } catch {
      return 'Staff';
    }
  });
  const [localSoundAlerts] = useState(true);
  const soundAlerts = soundAlertsProp ?? localSoundAlerts;

  const [softphoneSession, setSoftphoneSession] = useState<{
    call: ActiveCallSnapshot;
    mode: SoftphoneSessionMode;
  } | null>(null);
  const [confirmHangupId, setConfirmHangupId] = useState<string | null>(null);
  const [dialpadOpen, setDialpadOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'fallback' | 'access' | null>(null);
  const [authStatusLocal, setAuthStatusLocal] = useState<OperatorAuthStatus | null>(null);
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

  useEffect(() => {
    onStreamConnectedChange?.(streamConnected);
  }, [streamConnected, onStreamConnectedChange]);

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
    setLoading(true);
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

  useEffect(() => {
    attachAudioUnlockListener();
    return () => {
      stopLoopingRingtone();
    };
  }, []);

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

  useEffect(() => {
    onRingingChange?.(isRinging);
    if (isRinging) {
      startLoopingRingtone();
    } else {
      stopLoopingRingtone();
    }
  }, [isRinging, onRingingChange]);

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

  const activeCallMetrics = useMemo(() => {
    return activeCalls.map((call) => {
      const startMs = new Date(call.startedAt).getTime();
      const durationSeconds = Math.max(1, Math.floor((nowMs - startMs) / 1000));
      const cost = calculateCallCost(call.usage, durationSeconds, call.channel, pricing);
      return { call, durationSeconds, cost };
    });
  }, [activeCalls, nowMs, pricing]);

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
        spendInr += calculateCallCost(c.usage, c.durationSeconds, ch, pricing).totalCostInr;
        tokens += c.usage?.totalTokens ?? 0;
      }
      for (const ac of currentActive) {
        const dur = Math.max(1, Math.floor((nowMs - new Date(ac.startedAt).getTime()) / 1000));
        spendInr += calculateCallCost(ac.usage, dur, ac.channel, pricing).totalCostInr;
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
        fullLabel: d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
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
      const idx = Math.min(23, Math.max(0, Math.floor((startMs - oldestMs) / (3600 * 1000))));
      const b = buckets[idx];
      if (!b) return;
      if (channel === 'telecmi') b.telecmiCalls += 1;
      else b.webCalls += 1;
      b.totalCalls += 1;
      b.tokens += usage?.totalTokens ?? 0;
      b.spendInr += calculateCallCost(usage, durationSeconds, channel, pricing).totalCostInr;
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

  const trafficSeries = snapshot?.trafficSeries ?? [];
  const maxConcurrentY = useMemo(() => {
    let maxVal = 2;
    for (const pt of trafficSeries) {
      if (pt.totalConcurrent > maxVal) maxVal = pt.totalConcurrent;
    }
    return Math.max(2, Math.ceil(maxVal));
  }, [trafficSeries]);

  const maxHourlyCalls = useMemo(() => {
    let maxVal = 1;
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
  const hoveredHour = hoveredHourIdx !== null ? hourlyBuckets[hoveredHourIdx] : null;

  // Compact display window for bar chart: show last 8 hours if earlier hours are all empty,
  // or full 24h distribution when calls exist earlier in the day.
  const chartBuckets = useMemo(() => {
    const hasEarlyActivity = hourlyBuckets.slice(0, 16).some((b) => b.totalCalls > 0);
    return hasEarlyActivity ? hourlyBuckets : hourlyBuckets.slice(-12);
  }, [hourlyBuckets]);

  const primaryAgentLabel =
    snapshot?.boundInboundAgentName ?? agents[0]?.name ?? 'Unassigned';

  return (
    <div className="flex-1 overflow-y-auto bg-[#FAF8FF]">
      <div className="max-w-[1360px] w-full mx-auto px-6 py-6 flex flex-col gap-6">
        {/* Page Intro & Compact Quick Utilities */}
        <section className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="font-[family-name:var(--font-display)] text-[28px] leading-[36px] tracking-[-0.3px] font-semibold text-[#191B23]">
              Live Operations
            </h2>
            <p className="text-sm text-[#434654]">
              Real-time overview of active calls, agent availability, customer inquiries, and today&apos;s INR spend.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setDialpadOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#C3C5D7] text-[#434654] hover:text-[#191B23] hover:bg-[#F3F3FE] text-xs font-medium transition-colors duration-120 whitespace-nowrap"
            >
              <Grid3X3 className="w-4 h-4 shrink-0" />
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
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors duration-120 whitespace-nowrap ${
                authStatus?.authRequired && !operatorSession
                  ? 'border-[#B45309]/50 bg-[#FEF3C7] text-[#78350F] hover:bg-[#FEF3C7]/80'
                  : 'border-[#C3C5D7] bg-white text-[#434654] hover:text-[#191B23] hover:bg-[#F3F3FE]'
              }`}
            >
              {authStatus?.authRequired && !operatorSession ? (
                <>
                  <Lock className="w-4 h-4 shrink-0" />
                  Staff Sign In
                </>
              ) : (
                <>
                  <Shield className="w-4 h-4 shrink-0" />
                  Fallback &amp; Access
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenBilling}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#C3C5D7] text-[#434654] hover:text-[#191B23] hover:bg-[#F3F3FE] text-xs font-medium transition-colors duration-120 whitespace-nowrap"
            >
              <SlidersHorizontal className="w-4 h-4 shrink-0" />
              Billing &amp; Rates
            </button>

            {soundAlerts && (
              <button
                type="button"
                onClick={() => playRingtonePreview()}
                title="Preview incoming transfer ringtone"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-[#C3C5D7] text-[#434654] hover:text-[#191B23] hover:bg-[#F3F3FE] text-xs font-medium transition-colors duration-120 whitespace-nowrap"
              >
                <Volume2 className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Test Ring</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void fetchSnapshot()}
              aria-label="Sync live operations"
              title="Sync live operations"
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-white border border-[#C3C5D7] text-[#434654] hover:text-[#191B23] hover:bg-[#F3F3FE] transition-colors duration-120"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </section>

        {/* Active Browser Softphone / Silent Listen-In Console */}
        {softphoneSession &&
          (() => {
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
            className="bg-[#FEF3C7] border border-[#B45309]/40 rounded-xl overflow-hidden"
          >
            <div className="px-6 py-3 border-b border-[#B45309]/25 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2.5 h-2.5 rounded-full bg-[#B45309] ${
                    isRinging ? 'animate-ping' : ''
                  }`}
                />
                <h3 className="font-[family-name:var(--font-display)] text-sm font-semibold text-[#78350F]">
                  {isRinging
                    ? `Incoming Transfer Ringing (${transferRequests.length})`
                    : `Transfer Requests Waiting (${transferRequests.length})`}
                </h3>
              </div>
              <div className="flex items-center gap-2.5">
                {soundAlerts &&
                  (isRinging ? (
                    <button
                      type="button"
                      onClick={handleSilenceAllTransfers}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-[#B45309]/40 bg-white text-[#78350F] hover:bg-[#FEF3C7] whitespace-nowrap"
                    >
                      <VolumeX className="w-3.5 h-3.5" />
                      Silence Ring
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleResumeRinging}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-[#B45309]/30 bg-white text-[#78350F] hover:bg-[#FEF3C7] whitespace-nowrap"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      Resume Ring
                    </button>
                  ))}
                <span className="text-xs text-[#78350F]/80 hidden sm:inline">
                  Accept &amp; Take Over stops ringing
                </span>
              </div>
            </div>
            <div className="divide-y divide-[#B45309]/20">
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
                      <div className="text-sm font-semibold text-[#191B23] truncate">
                        {callerLabel}{' '}
                        <span className="font-normal text-[#434654]">
                          · {call.transferDepartment || 'Sales / Support'}
                        </span>
                      </div>
                      <p className="text-xs text-[#78350F] mt-0.5 truncate">
                        {call.transferReason || 'Caller requested a human specialist'}
                      </p>
                      {call.fallbackStatus === 'triggered' && call.fallbackTargetPhone && (
                        <p className="text-xs font-medium text-[#78350F] mt-1 inline-flex items-center gap-1">
                          <PhoneForwarded className="w-3.5 h-3.5" />
                          Mobile fallback alerted (+{call.fallbackTargetPhone})
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {call.fallbackStatus === 'triggered' && (
                        <a
                          href={`tel:+${(call.direction === 'outbound' ? call.to : call.from).replace(/\D/g, '')}`}
                          className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-lg border border-[#B45309]/40 bg-white text-[#78350F] hover:bg-[#FEF3C7] whitespace-nowrap"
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
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#C3C5D7] bg-white text-[#191B23] hover:bg-[#F3F3FE] transition-colors whitespace-nowrap"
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
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-[#1A56DB] text-white hover:bg-[#003FB1] transition-colors whitespace-nowrap"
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

        {/* Row 1: 4 Clear KPI Cards */}
        <section
          aria-label="Key operational metrics"
          className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch"
        >
          {/* KPI 1: Live Calls */}
          <article className="h-full bg-white border border-[#C3C5D7] rounded-xl p-6 flex flex-col justify-between gap-2">
            <header className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-medium text-[#434654]">Live Calls</h3>
              <span
                className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${
                  opsSummary.activeCount > 0
                    ? 'bg-[#DCFCE7] text-[#14532D]'
                    : 'bg-[#DBE1FF] text-[#1B2D61]'
                }`}
              >
                {opsSummary.activeCount > 0 ? 'Live Now' : 'Standby'}
              </span>
            </header>
            <div className="flex flex-col gap-1">
              <p className="font-[family-name:var(--font-display)] text-[28px] leading-[36px] tracking-[-0.3px] font-semibold text-[#191B23] tabular-nums">
                {opsSummary.activeCount}
              </p>
              <p className="text-xs text-[#434654] tabular-nums">
                {opsSummary.activeTelecmiCount} TeleCMI · {opsSummary.activeWebCount} Web · Peak today: {opsSummary.peakConcurrent}
              </p>
            </div>
          </article>

          {/* KPI 2: Agents Online */}
          <article className="h-full bg-white border border-[#C3C5D7] rounded-xl p-6 flex flex-col justify-between gap-2">
            <header className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-medium text-[#434654]">Agents Online</h3>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#DCFCE7] text-[#14532D] text-xs font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-[#15803D]" aria-hidden="true" />
                Online
              </span>
            </header>
            <div className="flex flex-col gap-1">
              <p className="font-[family-name:var(--font-display)] text-[28px] leading-[36px] tracking-[-0.3px] font-semibold text-[#191B23] tabular-nums">
                {agents.length} / {agents.length}
              </p>
              <p className="text-xs text-[#434654] truncate">
                {primaryAgentLabel}
                {snapshot?.telecmiLineDisplay ? ` · ${snapshot.telecmiLineDisplay}` : ''}
              </p>
            </div>
          </article>

          {/* KPI 3: Calls Today */}
          <article className="h-full bg-white border border-[#C3C5D7] rounded-xl p-6 flex flex-col justify-between gap-2">
            <header className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-medium text-[#434654]">Calls Today</h3>
              <span className="text-xs text-[#434654] tabular-nums">
                Avg {formatDuration(opsSummary.avgDurationSeconds)}
              </span>
            </header>
            <div className="flex flex-col gap-1">
              <p className="font-[family-name:var(--font-display)] text-[28px] leading-[36px] tracking-[-0.3px] font-semibold text-[#191B23] tabular-nums">
                {opsSummary.todayCallCount}
              </p>
              <p className="text-xs text-[#434654] tabular-nums">
                {formatTokens(opsSummary.totalTokens)} AI tokens processed
              </p>
            </div>
          </article>

          {/* KPI 4: Total Spend */}
          <article className="h-full bg-white border border-[#C3C5D7] rounded-xl p-6 flex flex-col justify-between gap-2">
            <header className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-medium text-[#434654]">Total Spend</h3>
              <span className="font-mono text-xs text-[#434654] tabular-nums">
                {formatUsd(opsSummary.totalAiUsd)} USD
              </span>
            </header>
            <div className="flex flex-col gap-1">
              <p className="font-[family-name:var(--font-display)] text-[28px] leading-[36px] tracking-[-0.3px] font-semibold text-[#191B23] tabular-nums">
                {formatInr(opsSummary.totalSpendInr)}
              </p>
              <p className="text-xs text-[#434654] tabular-nums">
                {opsSummary.burnRateInrPerMin > 0
                  ? `${formatInr(opsSummary.burnRateInrPerMin)}/min live rate`
                  : `${formatInr(opsSummary.liveSpendInr)} active live rate`}
              </p>
            </div>
          </article>
        </section>

        {/* Row 2: Balanced 12-Column Operational Grid */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left 8 Columns: Call Traffic Chart + Recent Completed Calls Table */}
          <div className="xl:col-span-8 flex flex-col gap-6">
            {/* Call Traffic Panel */}
            <section
              aria-label="Call traffic"
              className="bg-white border border-[#C3C5D7] rounded-xl p-6 flex flex-col gap-4"
            >
              <header className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h3 className="font-[family-name:var(--font-display)] text-lg leading-6 font-semibold text-[#191B23]">
                    Call Traffic
                  </h3>
                  <p className="text-xs text-[#434654] mt-0.5">
                    {chartMode === 'hourly'
                      ? `${opsSummary.todayCallCount} calls handled today across TeleCMI phone and Web voice`
                      : `Live concurrent sessions sampled every 10s · Updated ${
                          snapshot ? formatTimeWithSeconds(snapshot.serverTime) : '--:--:--'
                        }`}
                  </p>
                </div>

                <div
                  className="inline-flex items-center gap-1 bg-[#F3F3FE] p-1 rounded-lg border border-[#C3C5D7]"
                  role="tablist"
                  aria-label="Traffic timeframe"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={chartMode === 'hourly'}
                    onClick={() => setChartMode('hourly')}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors duration-120 whitespace-nowrap ${
                      chartMode === 'hourly'
                        ? 'bg-white text-[#191B23] shadow-xs'
                        : 'text-[#434654] hover:text-[#191B23]'
                    }`}
                  >
                    24h Volume
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={chartMode === 'concurrent'}
                    onClick={() => setChartMode('concurrent')}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors duration-120 whitespace-nowrap ${
                      chartMode === 'concurrent'
                        ? 'bg-white text-[#191B23] shadow-xs'
                        : 'text-[#434654] hover:text-[#191B23]'
                    }`}
                  >
                    Live 10m
                  </button>
                </div>
              </header>

              {chartMode === 'hourly' ? (
                <div className="flex flex-col gap-2">
                  {/* Subtle hover readout */}
                  <div className="min-h-[18px] text-xs font-mono tabular-nums text-[#434654]">
                    {hoveredHour ? (
                      <span>
                        <strong className="text-[#191B23] font-medium">
                          {hoveredHour.fullLabel}
                        </strong>{' '}
                        · {hoveredHour.totalCalls}{' '}
                        {hoveredHour.totalCalls === 1 ? 'call' : 'calls'} (
                        {hoveredHour.telecmiCalls} TeleCMI, {hoveredHour.webCalls} Web) ·{' '}
                        {formatTokens(hoveredHour.tokens)} tok ·{' '}
                        <strong className="text-[#191B23] font-medium">
                          {formatInr(hoveredHour.spendInr)}
                        </strong>
                      </span>
                    ) : (
                      <span className="font-[family-name:var(--font-sans)]">
                        Hover any bar to inspect hourly volume, tokens, and INR spend
                      </span>
                    )}
                  </div>

                  <div
                    className="h-36 flex items-end justify-between gap-2 pt-4 px-1 border-b border-[#C3C5D7]"
                    onMouseLeave={() => setHoveredHourIdx(null)}
                  >
                    {chartBuckets.map((bucket) => {
                      const fullIdx = hourlyBuckets.findIndex(
                        (hb) => hb.hourMs === bucket.hourMs
                      );
                      const pct =
                        bucket.totalCalls > 0
                          ? Math.max(10, Math.round((bucket.totalCalls / maxHourlyCalls) * 100))
                          : 0;
                      const telePct =
                        bucket.totalCalls > 0
                          ? Math.round((bucket.telecmiCalls / bucket.totalCalls) * 100)
                          : 0;
                      const isHovered = hoveredHourIdx === fullIdx;

                      return (
                        <button
                          key={bucket.hourMs}
                          type="button"
                          onMouseEnter={() => setHoveredHourIdx(fullIdx)}
                          onFocus={() => setHoveredHourIdx(fullIdx)}
                          title={`${bucket.fullLabel} — ${bucket.totalCalls} ${
                            bucket.totalCalls === 1 ? 'call' : 'calls'
                          } (${formatInr(bucket.spendInr)})`}
                          aria-label={`${bucket.fullLabel}, ${bucket.totalCalls} calls`}
                          className="flex-1 h-full flex flex-col justify-end items-center group focus:outline-none"
                        >
                          {bucket.totalCalls > 0 ? (
                            <div
                              className={`w-full rounded-t overflow-hidden flex flex-col-reverse transition-opacity ${
                                isHovered ? 'opacity-100 ring-2 ring-[#003FB1]/40' : 'opacity-95 group-hover:opacity-100'
                              }`}
                              style={{ height: `${pct}%` }}
                            >
                              {bucket.telecmiCalls > 0 && (
                                <div
                                  className="w-full bg-[#1A56DB]"
                                  style={{ height: `${Math.max(15, telePct)}%` }}
                                />
                              )}
                              {bucket.webCalls > 0 && (
                                <div
                                  className="w-full bg-[#2E3039] flex-1"
                                />
                              )}
                            </div>
                          ) : (
                            <div
                              className={`w-full rounded-t h-1.5 transition-colors ${
                                isHovered ? 'bg-[#C3C5D7]' : 'bg-[#EDEDF8]'
                              }`}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between text-[#434654] font-mono text-xs tabular-nums px-1">
                    {chartBuckets.map((bucket, idx) => {
                      const step = chartBuckets.length > 12 ? 3 : 2;
                      const show = idx % step === 0 || idx === chartBuckets.length - 1;
                      return (
                        <span key={bucket.hourMs} className="flex-1 text-center truncate">
                          {show ? `${bucket.label}:00` : ''}
                        </span>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="bg-[#F3F3FE] rounded-lg p-4 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-[#434654] font-mono tabular-nums">
                      {hoveredConcurrent ? (
                        <>
                          <strong className="text-[#191B23]">
                            {formatTimeWithSeconds(hoveredConcurrent.timestamp)}
                          </strong>{' '}
                          · {hoveredConcurrent.totalConcurrent} total ({hoveredConcurrent.telecmiConcurrent} TeleCMI ·{' '}
                          {hoveredConcurrent.webConcurrent} Web)
                        </>
                      ) : (
                        `Sampled every 10s · Updated ${
                          snapshot ? formatTimeWithSeconds(snapshot.serverTime) : '--:--:--'
                        }`
                      )}
                    </span>
                    <span className="font-mono text-[#191B23] tabular-nums">
                      {opsSummary.activeCount} concurrent
                    </span>
                  </div>

                  {trafficSeries.length > 1 && trafficSeries.some((p) => p.totalConcurrent > 0) ? (
                    <div className="w-full overflow-x-auto">
                      <svg
                        viewBox="0 0 720 110"
                        className="w-full h-[110px] min-w-[420px] select-none"
                        role="img"
                        aria-label="Concurrent call traffic over the last 10 minutes"
                        onMouseLeave={() => setHoveredConcurrentIdx(null)}
                      >
                        {Array.from({ length: maxConcurrentY + 1 }, (_, tick) => {
                          const y = 92 - (tick / maxConcurrentY) * 76;
                          return (
                            <line
                              key={tick}
                              x1={0}
                              y1={y}
                              x2={720}
                              y2={y}
                              stroke="#C3C5D7"
                              strokeDasharray={tick === 0 ? undefined : '3 3'}
                              strokeWidth={tick === 0 ? 1.5 : 0.75}
                            />
                          );
                        })}
                        {(() => {
                          const stepX = 720 / (trafficSeries.length - 1);
                          const buildPath = (getVal: (pt: (typeof trafficSeries)[number]) => number) => {
                            let d = '';
                            for (let i = 0; i < trafficSeries.length; i++) {
                              const x = i * stepX;
                              const y = 92 - (getVal(trafficSeries[i]) / maxConcurrentY) * 76;
                              if (i === 0) d += `M ${x} ${y}`;
                              else {
                                const prevY =
                                  92 - (getVal(trafficSeries[i - 1]) / maxConcurrentY) * 76;
                                d += ` L ${x} ${prevY} L ${x} ${y}`;
                              }
                            }
                            return d;
                          };
                          const lineTotal = buildPath((p) => p.totalConcurrent);
                          const lineTele = buildPath((p) => p.telecmiConcurrent);
                          return (
                            <>
                              <path
                                d={`${lineTotal} L 720 92 L 0 92 Z`}
                                fill="#2E3039"
                                fillOpacity={0.1}
                              />
                              <path
                                d={`${lineTele} L 720 92 L 0 92 Z`}
                                fill="#1A56DB"
                                fillOpacity={0.22}
                              />
                              <path d={lineTotal} fill="none" stroke="#2E3039" strokeWidth={2} />
                              <path d={lineTele} fill="none" stroke="#1A56DB" strokeWidth={2} />
                              {trafficSeries.map((pt, i) => (
                                <rect
                                  key={pt.timestamp + i}
                                  x={i * stepX - Math.max(stepX, 8) / 2}
                                  y={0}
                                  width={Math.max(stepX, 8)}
                                  height={100}
                                  fill="transparent"
                                  onMouseEnter={() => setHoveredConcurrentIdx(i)}
                                />
                              ))}
                            </>
                          );
                        })()}
                      </svg>
                    </div>
                  ) : (
                    <div className="h-24 flex items-end border-b-2 border-[#1A56DB]">
                      <span className="text-xs text-[#434654] pb-2">
                        No concurrent calls in the last 10 minutes.
                      </span>
                    </div>
                  )}

                  {trafficSeries.length > 1 && (
                    <div className="flex items-center justify-between font-mono text-xs text-[#434654] tabular-nums">
                      <span>{formatTimeShort(trafficSeries[0].timestamp)}</span>
                      <span>
                        {formatTimeShort(
                          trafficSeries[Math.floor(trafficSeries.length / 2)].timestamp
                        )}
                      </span>
                      <span>
                        {formatTimeShort(trafficSeries[trafficSeries.length - 1].timestamp)}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Recent Completed Calls Table */}
            <section
              aria-label="Recent completed calls"
              className="bg-white border border-[#C3C5D7] rounded-xl overflow-hidden flex flex-col"
            >
              <header className="p-6 border-b border-[#C3C5D7] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-[family-name:var(--font-display)] text-lg leading-6 font-semibold text-[#191B23]">
                    Recent Completed Calls
                  </h3>
                  <p className="text-xs text-[#434654] mt-0.5">
                    Click any call to play its recording, transcript, and AI summary
                  </p>
                </div>
                <span className="text-xs font-medium text-[#434654] tabular-nums">
                  {recordedCalls.length} stored
                </span>
              </header>

              {recordedCalls.length === 0 ? (
                <div className="px-6 py-10 text-center text-sm text-[#434654]">
                  Completed browser and TeleCMI calls will appear here automatically.
                </div>
              ) : (
                <div className="w-full overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#C3C5D7] bg-[#F3F3FE]">
                        <th
                          scope="col"
                          className="py-2.5 px-4 text-xs font-medium text-[#434654]"
                        >
                          Caller &amp; Inquiry
                        </th>
                        <th
                          scope="col"
                          className="py-2.5 px-4 text-xs font-medium text-[#434654] whitespace-nowrap"
                        >
                          Outcome
                        </th>
                        <th
                          scope="col"
                          className="py-2.5 px-4 text-xs font-medium text-[#434654] text-right whitespace-nowrap"
                        >
                          Duration
                        </th>
                        <th
                          scope="col"
                          className="py-2.5 px-4 text-xs font-medium text-[#434654] text-right whitespace-nowrap"
                        >
                          Cost
                        </th>
                        <th
                          scope="col"
                          className="py-2.5 px-4 text-xs font-medium text-[#434654] text-right"
                        >
                          <span className="sr-only">Play</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#C3C5D7]/70">
                      {recordedCalls.slice(0, 8).map((call) => {
                        const ch = call.channel === 'telecmi' ? 'telecmi' : 'web';
                        const cost = calculateCallCost(
                          call.usage,
                          call.durationSeconds,
                          ch,
                          pricing
                        );
                        const outcome = deriveCallOutcome(call);
                        const callerLabel =
                          ch === 'telecmi'
                            ? call.direction === 'outbound'
                              ? call.to || call.from || 'TeleCMI'
                              : call.from || 'TeleCMI'
                            : 'Web Call';

                        return (
                          <tr
                            key={call.id}
                            onClick={() => onOpenRecording(call.id)}
                            className="cursor-pointer hover:bg-[#F3F3FE] transition-colors duration-120"
                          >
                            <td className="py-3.5 px-4 max-w-[360px]">
                              <p className="font-[family-name:var(--font-display)] text-[15px] leading-[22px] font-semibold text-[#191B23] tabular-nums truncate">
                                {callerLabel} · {call.agentName}
                              </p>
                              <p className="text-xs text-[#434654] truncate mt-0.5">
                                {call.overview?.headline ||
                                  `${call.turnCount} turns · ${formatTimeShort(call.startedAt)}`}
                              </p>
                            </td>
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                                  outcome.tone === 'success'
                                    ? 'bg-[#DCFCE7] text-[#14532D]'
                                    : outcome.tone === 'secondary'
                                    ? 'bg-[#DBE1FF] text-[#1B2D61]'
                                    : 'bg-[#EDEDF8] text-[#434654]'
                                }`}
                              >
                                {outcome.label}
                              </span>
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono text-[13px] text-[#434654] tabular-nums whitespace-nowrap">
                              {formatDuration(call.durationSeconds)}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono text-[13px] font-medium text-[#191B23] tabular-nums whitespace-nowrap">
                              {formatInr(cost.totalCostInr)}
                            </td>
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenRecording(call.id);
                                }}
                                aria-label={`Play recording for ${callerLabel}`}
                                className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[#C3C5D7] text-[#434654] hover:text-[#003FB1] hover:border-[#003FB1] transition-colors duration-120"
                              >
                                <Play className="w-4 h-4 fill-current" />
                              </button>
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

          {/* Right 4 Columns: Active Calls + Voice Agent Fleet + Spend Breakdown */}
          <div className="xl:col-span-4 flex flex-col gap-6">
            {/* Active Calls Monitor */}
            <article className="w-full bg-white border border-[#C3C5D7] rounded-xl p-6 flex flex-col gap-4">
              <header className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-[family-name:var(--font-display)] text-lg leading-6 font-semibold text-[#191B23]">
                    Active Calls
                  </h3>
                  <p className="text-xs text-[#434654] mt-0.5">
                    Live Web &amp; TeleCMI trunk sessions
                  </p>
                </div>
                <span className="font-mono text-xs text-[#434654] tabular-nums shrink-0">
                  {activeCallMetrics.length} live
                </span>
              </header>

              {activeCallMetrics.length === 0 ? (
                <>
                  <div className="bg-[#F3F3FE] rounded-lg p-4 flex flex-col gap-1">
                    <p className="font-[family-name:var(--font-display)] text-[15px] font-semibold text-[#191B23]">
                      No active calls
                    </p>
                    <p className="text-xs text-[#434654] leading-relaxed">
                      Start a browser test call or place a TeleCMI phone call to watch live audio, transcript, and INR spend update.
                    </p>
                  </div>

                  <footer className="flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => onStartQuickCall()}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-[#1A56DB] text-white text-sm font-medium hover:bg-[#003FB1] transition-colors duration-120"
                    >
                      <Phone className="w-[18px] h-[18px] shrink-0" />
                      Test Web Call
                    </button>
                    <button
                      type="button"
                      onClick={onOpenTelecmi}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-white text-[#191B23] border border-[#C3C5D7] text-sm font-medium hover:bg-[#F3F3FE] transition-colors duration-120"
                    >
                      <PhoneCall className="w-[18px] h-[18px] shrink-0" />
                      Open TeleCMI Phone
                    </button>
                  </footer>
                </>
              ) : (
                <div className="flex flex-col gap-3">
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
                      <div
                        key={call.id}
                        className="bg-[#F3F3FE] border border-[#C3C5D7]/80 rounded-lg p-3.5 flex flex-col gap-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2 min-w-0">
                            {call.channel === 'telecmi' ? (
                              call.direction === 'outbound' ? (
                                <PhoneOutgoing className="w-4 h-4 text-[#1A56DB] shrink-0 mt-0.5" />
                              ) : (
                                <PhoneIncoming className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                              )
                            ) : (
                              <Volume2 className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                            )}
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-[#191B23] truncate">
                                {call.agentName}{' '}
                                <span className="font-mono font-normal text-xs text-[#434654]">
                                  ·{' '}
                                  {call.channel === 'telecmi'
                                    ? call.direction === 'outbound'
                                      ? call.to
                                      : call.from
                                    : 'Web Call'}
                                </span>
                              </div>
                              {(effectiveCrm?.name || call.callerName) && (
                                <div className="text-xs font-medium text-[#191B23] truncate">
                                  {effectiveCrm?.name || call.callerName}
                                </div>
                              )}
                              <div className="flex items-center gap-1.5 text-xs text-[#434654] mt-0.5">
                                <span className="w-1.5 h-1.5 rounded-full bg-[#15803D] shrink-0" />
                                <span className="text-[#15803D] font-medium">
                                  {getActivityText(call.activity)}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">
                                  {call.turnCount} turns
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div className="text-sm font-mono tabular-nums font-semibold text-[#191B23]">
                              {formatInr(cost.totalCostInr)}
                            </div>
                            <div className="text-xs font-mono tabular-nums text-[#434654]">
                              {formatDuration(durationSeconds)}
                            </div>
                          </div>
                        </div>

                        {effectiveCrm?.status === 'hit' && (
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs bg-white border border-[#C3C5D7]/70 rounded px-2.5 py-1.5">
                            <span className="font-medium text-[#191B23]">CRM</span>
                            {bal.balanceText && (
                              <span
                                className={`font-mono tabular-nums font-medium ${
                                  bal.balanceDue ? 'text-[#B45309]' : 'text-[#15803D]'
                                }`}
                              >
                                {bal.balanceText}
                              </span>
                            )}
                            {bal.ordersCount > 0 && (
                              <span className="font-mono tabular-nums text-[#434654]">
                                {bal.ordersCount} orders
                              </span>
                            )}
                          </div>
                        )}

                        {call.lastUtterance && (
                          <p className="text-xs text-[#434654] bg-white rounded px-2.5 py-1.5 truncate">
                            &ldquo;{call.lastUtterance}&rdquo;
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5">
                          {showCrmToggle && (
                            <button
                              type="button"
                              onClick={() => {
                                const nextOpen = !isCrmExpanded;
                                setExpandedCrmIds((prev) => ({
                                  ...prev,
                                  [call.id]: nextOpen,
                                }));
                                if (
                                  nextOpen &&
                                  !fetchedCrm?.loading &&
                                  !fetchedCrm?.crmInfo &&
                                  !call.crmInfo
                                ) {
                                  void fetchLiveCallCrm(call);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-[#C3C5D7] bg-white text-[#191B23] hover:bg-[#EDEDF8] transition-colors"
                            >
                              <UserSearch className="w-3.5 h-3.5" />
                              {isCrmExpanded ? 'Hide CRM' : 'CRM'}
                            </button>
                          )}

                          {call.canTakeOver &&
                            (confirmHangupId === call.id ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setConfirmHangupId(null)}
                                  className="px-2.5 py-1 text-xs rounded border border-[#C3C5D7] bg-white text-[#434654]"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleQuickHangUp(call.id)}
                                  className="px-2.5 py-1 text-xs font-medium rounded bg-[#BA1A1A] text-white hover:bg-[#93000A]"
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
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-[#C3C5D7] bg-white text-[#191B23] hover:bg-[#EDEDF8]"
                                  >
                                    <Ear className="w-3.5 h-3.5" />
                                    Listen
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    ensureOperatorAccess(() =>
                                      setSoftphoneSession({ call, mode: 'takeover' })
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-[#1A56DB] text-white hover:bg-[#003FB1]"
                                >
                                  <Headphones className="w-3.5 h-3.5" />
                                  {softphoneSession?.call.id === call.id
                                    ? 'Console'
                                    : call.controlMode === 'transfer_requested'
                                    ? 'Accept'
                                    : 'Take Over'}
                                </button>
                                {call.controlMode !== 'human' && (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmHangupId(call.id)}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border border-[#BA1A1A]/30 bg-white text-[#BA1A1A] hover:bg-[#FFDAD6]/40"
                                  >
                                    <PhoneOff className="w-3.5 h-3.5" />
                                    End
                                  </button>
                                )}
                              </>
                            ))}
                        </div>

                        {isCrmExpanded && (
                          <div className="pt-2 border-t border-[#C3C5D7]/60">
                            {fetchedCrm?.error && !effectiveCrm ? (
                              <div className="flex items-center justify-between gap-2 text-xs text-[#78350F] bg-[#FEF3C7] rounded px-2.5 py-1.5">
                                <span>{fetchedCrm.error}</span>
                                {hasPhoneDigits && (
                                  <button
                                    type="button"
                                    onClick={() => void fetchLiveCallCrm(call)}
                                    className="font-medium underline shrink-0"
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
            </article>

            {/* Voice Agent Fleet */}
            <section
              aria-label="Voice agent fleet"
              className="w-full bg-white border border-[#C3C5D7] rounded-xl p-6 flex flex-col gap-4"
            >
              <header className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="font-[family-name:var(--font-display)] text-lg leading-6 font-semibold text-[#191B23]">
                    Voice Agent Fleet
                  </h3>
                  <p className="text-xs text-[#434654] mt-0.5">
                    Channel assignment and per-agent spend
                  </p>
                </div>
                <span className="text-xs font-medium text-[#434654] tabular-nums shrink-0">
                  {agents.length} {agents.length === 1 ? 'agent' : 'agents'}
                </span>
              </header>

              <div className="flex flex-col gap-2">
                {agentFleet.map(
                  ({
                    agent,
                    activeCount,
                    totalCalls,
                    tokens,
                    spendInr,
                    isBoundTelecmi,
                  }) => (
                    <button
                      key={agent.id}
                      type="button"
                      onClick={() => onSelectAgentInStudio(agent.id)}
                      className="w-full text-left bg-[#F3F3FE] border border-[#C3C5D7] rounded-lg p-3.5 flex items-center justify-between gap-2 hover:border-[#003FB1] transition-colors duration-120 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#003FB1]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <AgentAvatar
                          name={agent.name}
                          avatarUrl={agent.avatarUrl}
                          size="sm"
                        />
                        <div className="flex flex-col min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-[family-name:var(--font-display)] text-[15px] font-semibold text-[#191B23] truncate">
                              {agent.name}
                            </span>
                            <span className="text-xs text-[#434654] shrink-0">
                              · {agent.voice}
                            </span>
                          </div>
                          <span
                            className={`text-xs truncate ${
                              activeCount > 0
                                ? 'text-[#15803D] font-medium'
                                : isBoundTelecmi
                                ? 'text-[#003FB1]'
                                : 'text-[#434654]'
                            }`}
                          >
                            {activeCount > 0
                              ? `On call (${activeCount} live) · ${totalCalls} calls`
                              : isBoundTelecmi
                              ? `TeleCMI · ${totalCalls} ${totalCalls === 1 ? 'call' : 'calls'}`
                              : `Ready · ${totalCalls} ${totalCalls === 1 ? 'call' : 'calls'}`}
                          </span>
                        </div>
                      </div>

                      <div className="text-right flex flex-col items-end shrink-0">
                        <span className="font-mono text-[13px] font-medium text-[#191B23] tabular-nums">
                          {formatInr(spendInr)}
                        </span>
                        <span className="font-mono text-xs text-[#434654] tabular-nums">
                          {formatTokens(tokens)} tok
                        </span>
                      </div>
                    </button>
                  )
                )}
              </div>
            </section>

            {/* Spend Breakdown (INR) */}
            <section
              aria-label="Spend breakdown"
              className="w-full bg-white border border-[#C3C5D7] rounded-xl p-6 flex flex-col gap-4"
            >
              <header className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-[family-name:var(--font-display)] text-lg leading-6 font-semibold text-[#191B23]">
                    Spend Breakdown (INR)
                  </h3>
                  <p className="text-xs text-[#434654] mt-0.5">
                    AI tokens converted at ₹{pricing.usdToInr}/USD
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenBilling}
                  className="text-xs font-medium text-[#003FB1] hover:underline whitespace-nowrap shrink-0"
                >
                  Edit Rates
                </button>
              </header>

              {/* Visual Split Bar */}
              <div className="w-full h-2.5 rounded-full bg-[#EDEDF8] overflow-hidden flex">
                <div
                  className="h-full bg-[#2E3039] transition-all"
                  style={{ width: `${aiSharePct}%` }}
                  title={`AI Tokens: ${Math.round(aiSharePct)}%`}
                />
                {telecmiSharePct > 0 && (
                  <div
                    className="h-full bg-[#1A56DB] transition-all"
                    style={{ width: `${telecmiSharePct}%` }}
                    title={`TeleCMI Trunk: ${Math.round(telecmiSharePct)}%`}
                  />
                )}
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-xs text-[#191B23]">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#2E3039] shrink-0" aria-hidden="true" />
                    Gemini Live AI Tokens
                  </span>
                  <span className="font-mono text-xs text-[#191B23] tabular-nums">
                    {formatInr(opsSummary.totalAiInr)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-xs text-[#434654]">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#1A56DB] shrink-0" aria-hidden="true" />
                    TeleCMI Trunk (₹{pricing.telecmiPerMinInr}/min)
                  </span>
                  <span className="font-mono text-xs text-[#434654] tabular-nums">
                    {formatInr(opsSummary.totalTelecmiInr)}
                  </span>
                </div>
              </div>

              <div className="pt-3 border-t border-[#C3C5D7] flex items-center justify-between">
                <span className="font-[family-name:var(--font-display)] text-[15px] font-semibold text-[#191B23]">
                  Total Spend
                </span>
                <span className="font-mono text-[13px] font-medium text-[#191B23] tabular-nums">
                  {formatInr(opsSummary.totalSpendInr)}
                </span>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
