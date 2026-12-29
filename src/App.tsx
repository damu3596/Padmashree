import { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, Check, Menu, Phone, PhoneOff } from 'lucide-react';
import { AgentBuilderPanel } from './components/AgentBuilderPanel';
import { CustomersSearchView } from './components/CustomersSearchView';
import { SipTrunkPanel } from './components/SipTrunkPanel';
import { LeadsEnquiriesView } from './components/LeadsEnquiriesView';
import { LiveOperationsView } from './components/LiveOperationsView';
import { LiveVoiceStage } from './components/LiveVoiceStage';
import { LoginPage } from './components/LoginPage';
import { SessionHistoryView } from './components/SessionHistoryView';
import { SettingsView } from './components/SettingsView';
import { Sidebar, WorkspaceView } from './components/Sidebar';
import { TelecmiPhonePanel } from './components/TelecmiPhonePanel';
import { UsageBillingView } from './components/UsageBillingView';
import { PRIYA_AGENT, STARTER_AGENTS } from './lib/defaultAgents';
import { useLiveVoiceSession } from './hooks/useLiveVoiceSession';
import { DEFAULT_PRICING_CONFIG } from './lib/pricing';
import {
  CallRetentionInfo,
  CallSessionRecord,
  CustomerLead,
  LeadSyncConfig,
  OperatorAuthStatus,
  OperatorSessionInfo,
  PricingConfig,
  VoiceAgent,
} from './types/agent';

const AGENTS_STORAGE_KEY = 'cadence.voice_agents.v1';
const HISTORY_STORAGE_KEY = 'cadence.call_history.v1';
const PRICING_STORAGE_KEY = 'cadence.pricing_config.v1';

const DEFAULT_LEAD_SYNC_CONFIG: LeadSyncConfig = {
  enabled: false,
  targetType: 'google_sheets',
  webhookUrl: '',
  autoSyncOnCapture: true,
  customHeaderName: 'X-Webhook-Secret',
  hasSecretEnv: false,
  lastTestAt: null,
  lastTestOk: null,
  lastTestStatus: null,
  lastTestMessage: null,
};

const TAMIL_SCRIPT_RE = /[\u0B80-\u0BFF]/;
const CHENNAI_SLANG_MARKER = 'CHENNAI SPOKEN TAMIL ONLY';
const PRIYA_CHENNAI_SLANG_LOCK =
  'CHENNAI SPOKEN TAMIL ONLY — SOUND LIKE A REAL HUMAN, NOT AN AI (சென்னை பேச்சுத் தமிழ் மட்டும்):\n' +
  '- Speak strictly in relaxed, everyday Chennai colloquial spoken Tamil with polite "-ங்க / -ங்களா" endings (e.g., "வணக்கங்க, சொல்லுங்க", "பாத்துட்டுச் சொல்றேன்", "குடுத்துறேன்", "போட்டுருக்காங்க", "ஆயிடுச்சு", "வரலைங்களே", "அப்படிங்களா?", "கொஞ்சம் இருங்க", "சரிங்க", "மன்னிச்சுக்கோங்க", "ரொம்ப நன்றிங்க").\n' +
  '- NEVER use stiff textbook Senthamizh ("உதவ முடியும்", "அழைப்பிதழ்", "அச்சிடும் பணி", "விலைப்பட்டியல்", "காத்திருங்கள்", "அனுப்பப்பட்டுள்ளது", "நிச்சயமாக"). Use real spoken words ("கல்யாணப் பத்திரிகை", "அச்சு வேலை", "விலை", "ரெண்டாயிரம்", "அஞ்நூறு").\n' +
  '- Keep replies short, calm, and brisk (1–2 crisp lines per turn) with gentle confirmation cadence on numbers/sizes and warm empathy if delayed.\n' +
  '- Zero English sentences or filler words ("hello", "hi", "ok", "sorry", "thank you", "please", "sir", "madam"). Always reply strictly in natural Chennai spoken Tamil even if the caller speaks English or Tanglish.\n' +
  '- Translate any English CRM/tool "speech" text, status, or error naturally into casual Chennai Tamil instead of reading English.';

function upgradePriyaSaveLeadTool(agent: VoiceAgent): VoiceAgent {
  if (agent.id !== PRIYA_AGENT.id) return agent;
  let nextTools = [...agent.tools];
  let changed = false;

  const freshSaveTool = PRIYA_AGENT.tools.find((t) => t.name === 'saveCrmLead');
  if (freshSaveTool) {
    const existingSaveTool = nextTools.find((t) => t.name === 'saveCrmLead');
    if (!existingSaveTool) {
      nextTools.push(freshSaveTool);
      changed = true;
    } else if (
      !existingSaveTool.parameters.some(
        (p) => p.name === 'eventType' || p.name === 'quantity'
      )
    ) {
      nextTools = nextTools.map((t) =>
        t.name === 'saveCrmLead' ? { ...freshSaveTool, enabled: t.enabled } : t
      );
      changed = true;
    }
  }

  if (nextTools.some((t) => t.name === 'calculatePrintQuote')) {
    nextTools = nextTools.filter((t) => t.name !== 'calculatePrintQuote');
    changed = true;
  }

  const freshQuotationTool = PRIYA_AGENT.tools.find((t) => t.name === 'quotation');
  if (freshQuotationTool && !nextTools.some((t) => t.name === 'quotation')) {
    nextTools.unshift(freshQuotationTool);
    changed = true;
  }

  const freshCustomerLookupTool = PRIYA_AGENT.tools.find((t) => t.name === 'customer_lookup');
  if (freshCustomerLookupTool && !nextTools.some((t) => t.name === 'customer_lookup')) {
    nextTools.unshift(freshCustomerLookupTool);
    changed = true;
  }

  let openingGreeting = agent.openingGreeting;
  let knownCallerGreeting = agent.knownCallerGreeting;
  let outboundGreeting = agent.outboundGreeting;
  let systemInstruction = agent.systemInstruction;
  let knowledgeNotes = agent.knowledgeNotes;

  if (
    !TAMIL_SCRIPT_RE.test(openingGreeting ?? '') ||
    (openingGreeting ?? '').includes('நான் உங்களுக்கு எப்படி உதவ முடியும்')
  ) {
    openingGreeting = PRIYA_AGENT.openingGreeting;
    changed = true;
  }
  if (
    !TAMIL_SCRIPT_RE.test(knownCallerGreeting ?? '') ||
    (knownCallerGreeting ?? '').includes('நான் உங்களுக்கு எப்படி உதவ முடியும்')
  ) {
    knownCallerGreeting = PRIYA_AGENT.knownCallerGreeting;
    changed = true;
  }
  if (
    !TAMIL_SCRIPT_RE.test(outboundGreeting ?? '') ||
    (outboundGreeting ?? '').includes('உங்கள் திருமண அழைப்பிதழ் விசாரணை குறித்து')
  ) {
    outboundGreeting = PRIYA_AGENT.outboundGreeting;
    changed = true;
  }

  if (!systemInstruction.includes(CHENNAI_SLANG_MARKER)) {
    const cleaned = systemInstruction
      .replace(
        /STRICT TAMIL-ONLY LANGUAGE LOCK[\s\S]*?(?=\n\nPADMASHREE CRM|\n\n[A-Z]|$)/i,
        ''
      )
      .replace(
        /LANGUAGE LOCK:\s*\n-\s*Always stay in the caller's language[^\n]*\n?/i,
        ''
      )
      .trim();
    systemInstruction = `${PRIYA_CHENNAI_SLANG_LOCK}\n\n${cleaned}`;
    changed = true;
  }

  if (
    typeof knowledgeNotes === 'string' &&
    (/Languages:\s*English,\s*Tamil/i.test(knowledgeNotes) ||
      knowledgeNotes.includes('Spoken Language: Strictly Tamil only'))
  ) {
    knowledgeNotes = knowledgeNotes
      .replace(
        /Languages:\s*English,[^\n]*/i,
        'Spoken Style: Strictly native Chennai colloquial spoken Tamil only (சென்னை பேச்சுத் தமிழ் மட்டும்). Never use stiff textbook Senthamizh and never speak English, Hindi, or Telugu.'
      )
      .replace(
        /Spoken Language:\s*Strictly Tamil only[^\n]*/i,
        'Spoken Style: Strictly native Chennai colloquial spoken Tamil only (சென்னை பேச்சுத் தமிழ் மட்டும்). Never use stiff textbook Senthamizh and never speak English, Hindi, or Telugu.'
      );
    changed = true;
  }

  return changed
    ? {
        ...agent,
        tools: nextTools,
        openingGreeting,
        knownCallerGreeting,
        outboundGreeting,
        systemInstruction,
        knowledgeNotes,
      }
    : agent;
}

function loadStoredAgents(): VoiceAgent[] {
  try {
    const raw = localStorage.getItem(AGENTS_STORAGE_KEY);
    if (!raw) return STARTER_AGENTS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const upgraded = (parsed as VoiceAgent[]).map(upgradePriyaSaveLeadTool);
      const hasPriya = upgraded.some((a) => a?.id === PRIYA_AGENT.id);
      return hasPriya ? upgraded : [PRIYA_AGENT, ...upgraded];
    }
  } catch {
    // ignore storage errors
  }
  return STARTER_AGENTS;
}

function loadStoredHistory(): CallSessionRecord[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadStoredPricing(): PricingConfig {
  try {
    const raw = localStorage.getItem(PRICING_STORAGE_KEY);
    if (!raw) return DEFAULT_PRICING_CONFIG;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return {
        usdToInr:
          typeof parsed.usdToInr === 'number' && parsed.usdToInr > 0
            ? parsed.usdToInr
            : DEFAULT_PRICING_CONFIG.usdToInr,
        textInputPer1MUsd:
          typeof parsed.textInputPer1MUsd === 'number' &&
          parsed.textInputPer1MUsd >= 0
            ? parsed.textInputPer1MUsd
            : DEFAULT_PRICING_CONFIG.textInputPer1MUsd,
        audioInputPer1MUsd:
          typeof parsed.audioInputPer1MUsd === 'number' &&
          parsed.audioInputPer1MUsd >= 0
            ? parsed.audioInputPer1MUsd
            : DEFAULT_PRICING_CONFIG.audioInputPer1MUsd,
        textOutputPer1MUsd:
          typeof parsed.textOutputPer1MUsd === 'number' &&
          parsed.textOutputPer1MUsd >= 0
            ? parsed.textOutputPer1MUsd
            : DEFAULT_PRICING_CONFIG.textOutputPer1MUsd,
        audioOutputPer1MUsd:
          typeof parsed.audioOutputPer1MUsd === 'number' &&
          parsed.audioOutputPer1MUsd >= 0
            ? parsed.audioOutputPer1MUsd
            : DEFAULT_PRICING_CONFIG.audioOutputPer1MUsd,
        telecmiPerMinInr:
          typeof parsed.telecmiPerMinInr === 'number' &&
          parsed.telecmiPerMinInr >= 0
            ? parsed.telecmiPerMinInr
            : DEFAULT_PRICING_CONFIG.telecmiPerMinInr,
      };
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_PRICING_CONFIG;
}

export default function App() {
  const [agents, setAgents] = useState<VoiceAgent[]>(loadStoredAgents);
  const [selectedAgentId, setSelectedAgentId] = useState<string>(PRIYA_AGENT.id);
  const [history, setHistory] = useState<CallSessionRecord[]>(loadStoredHistory);
  const [serverCalls, setServerCalls] = useState<CallSessionRecord[]>([]);
  const [callRetention, setCallRetention] = useState<CallRetentionInfo | null>(null);
  const [isRefreshingCalls, setIsRefreshingCalls] = useState(false);
  const [leads, setLeads] = useState<CustomerLead[]>([]);
  const [leadSyncConfig, setLeadSyncConfig] = useState<LeadSyncConfig>(
    DEFAULT_LEAD_SYNC_CONFIG
  );
  const [isRefreshingLeads, setIsRefreshingLeads] = useState(false);
  const [pricing, setPricing] = useState<PricingConfig>(loadStoredPricing);
  const [activeView, setActiveView] = useState<WorkspaceView>('operations');
  const [liveConcurrentCount, setLiveConcurrentCount] = useState(0);
  const [opsStreamConnected, setOpsStreamConnected] = useState(false);
  const [opsSoundAlerts, setOpsSoundAlerts] = useState(true);
  const [opsIsRinging, setOpsIsRinging] = useState(false);
  const [focusedCallId, setFocusedCallId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [mobilePane, setMobilePane] = useState<'configure' | 'stage'>('configure');
  const [savedNotice, setSavedNotice] = useState(false);
  const [latestCapturedLead, setLatestCapturedLead] = useState<CustomerLead | null>(
    null
  );
  const [latestCompletedCall, setLatestCompletedCall] =
    useState<CallSessionRecord | null>(null);
  const [authStatus, setAuthStatus] = useState<OperatorAuthStatus | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  // Session token lives strictly in React memory (never persisted to localStorage/sessionStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [operatorSession, setOperatorSession] = useState<OperatorSessionInfo | null>(null);
  const [skippedClaimPrompt, setSkippedClaimPrompt] = useState(false);
  const [showClaimLoginScreen, setShowClaimLoginScreen] = useState(false);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/operator/auth/status');
      if (res.ok) {
        setAuthStatus((await res.json()) as OperatorAuthStatus);
      }
    } catch {
      // ignore transient network error
    } finally {
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    void refreshAuthStatus();
  }, [refreshAuthStatus]);

  const allowedViews: WorkspaceView[] | undefined = operatorSession
    ? operatorSession.role === 'admin'
      ? undefined
      : operatorSession.allowedViews
    : undefined;

  const canAccessView = useCallback(
    (view: WorkspaceView) => {
      if (!allowedViews) return true;
      return allowedViews.includes(view);
    },
    [allowedViews]
  );

  // If a signed-in user loses access to the currently active tab, route to their first allowed tab
  useEffect(() => {
    if (allowedViews && !allowedViews.includes(activeView)) {
      setActiveView(allowedViews[0] ?? 'operations');
    }
  }, [activeView, allowedViews]);

  const handleAuthenticated = useCallback(
    (token: string, session: OperatorSessionInfo) => {
      setAuthToken(token);
      setOperatorSession(session);
      setShowClaimLoginScreen(false);
      setSkippedClaimPrompt(true);
      void refreshAuthStatus();
      if (session.role !== 'admin' && !session.allowedViews.includes(activeView)) {
        setActiveView(session.allowedViews[0] ?? 'operations');
      }
    },
    [activeView, refreshAuthStatus]
  );

  const handleSignOut = useCallback(() => {
    setAuthToken(null);
    setOperatorSession(null);
    setShowClaimLoginScreen(false);
    setActiveView('operations');
  }, []);

  const handleChangeViewGuarded = useCallback(
    (view: WorkspaceView) => {
      if (canAccessView(view)) {
        setActiveView(view);
      }
    },
    [canAccessView]
  );

  const selectedAgent =
    agents.find((a) => a.id === selectedAgentId) ?? agents[0];

  const fetchServerCalls = useCallback(async () => {
    setIsRefreshingCalls(true);
    try {
      const res = await fetch('/api/calls');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.calls)) {
          setServerCalls(data.calls as CallSessionRecord[]);
        }
        if (data.retention && typeof data.retention === 'object') {
          setCallRetention(data.retention as CallRetentionInfo);
        }
      }
    } catch {
      // ignore transient network errors
    } finally {
      setIsRefreshingCalls(false);
    }
  }, []);

  const fetchLeads = useCallback(async () => {
    setIsRefreshingLeads(true);
    try {
      const res = await fetch('/api/leads');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.leads)) {
          setLeads(data.leads as CustomerLead[]);
        }
        if (data.syncConfig && typeof data.syncConfig === 'object') {
          setLeadSyncConfig(data.syncConfig as LeadSyncConfig);
        }
      }
    } catch {
      // ignore transient network errors
    } finally {
      setIsRefreshingLeads(false);
    }
  }, []);

  useEffect(() => {
    void fetchServerCalls();
    void fetchLeads();
  }, [fetchLeads, fetchServerCalls]);

  // Merge server-stored recorded calls (with WAV audio + AI overview) with any legacy local-only calls
  const allRecordedCalls = (() => {
    const map = new Map<string, CallSessionRecord>();
    for (const localCall of history) {
      map.set(localCall.id, localCall);
    }
    for (const remoteCall of serverCalls) {
      map.set(remoteCall.id, remoteCall);
    }
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
    );
  })();

  const hasPendingOverviews = allRecordedCalls.some(
    (c) => c.overviewStatus === 'pending'
  );

  // Auto-poll while any newly finished call is still generating its AI overview
  useEffect(() => {
    if (!hasPendingOverviews && activeView !== 'history' && activeView !== 'billing') {
      return;
    }
    const intervalMs = hasPendingOverviews ? 3000 : 30000;
    const timer = window.setInterval(() => {
      void fetchServerCalls();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [activeView, fetchServerCalls, hasPendingOverviews]);

  useEffect(() => {
    if (activeView === 'history' || activeView === 'billing') {
      void fetchServerCalls();
    } else if (activeView === 'leads') {
      void fetchLeads();
    }
  }, [activeView, fetchLeads, fetchServerCalls]);

  useEffect(() => {
    try {
      localStorage.setItem(AGENTS_STORAGE_KEY, JSON.stringify(agents));
    } catch {
      // ignore storage quota errors
    }
  }, [agents]);

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history));
    } catch {
      // ignore storage quota errors
    }
  }, [history]);

  useEffect(() => {
    try {
      localStorage.setItem(PRICING_STORAGE_KEY, JSON.stringify(pricing));
    } catch {
      // ignore storage quota errors
    }
  }, [pricing]);

  const handleSessionComplete = useCallback(
    (record: CallSessionRecord) => {
      setLatestCompletedCall(record);
      setHistory((prev) => {
        const filtered = prev.filter((item) => item.id !== record.id);
        return [record, ...filtered].slice(0, 50);
      });
      // Give the server a brief moment to finalize the WAV file and kick off overview generation
      window.setTimeout(() => {
        void fetchServerCalls();
        void fetchLeads();
      }, 600);
    },
    [fetchLeads, fetchServerCalls]
  );

  const handleLeadCaptured = useCallback((captured: CustomerLead) => {
    setLatestCapturedLead(captured);
    setLeads((prev) => {
      const exists = prev.some((l) => l.id === captured.id);
      return exists
        ? prev.map((l) => (l.id === captured.id ? captured : l))
        : [captured, ...prev];
    });
    // Refresh shortly after to reflect background webhook sync completion
    window.setTimeout(() => {
      void fetchLeads();
    }, 1500);
  }, [fetchLeads]);

  const handleAnalyzeCall = useCallback(
    async (callId: string, options?: { retranscribe?: boolean }) => {
      const res = await fetch(`/api/calls/${encodeURIComponent(callId)}/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ retranscribe: Boolean(options?.retranscribe) }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not analyze call recording.');
      }
      if (data.call) {
        setServerCalls((prev) => {
          const exists = prev.some((c) => c.id === callId);
          return exists
            ? prev.map((c) => (c.id === callId ? data.call : c))
            : [data.call, ...prev];
        });
      }
    },
    []
  );

  const handleDeleteCall = useCallback(async (callId: string) => {
    setHistory((prev) => prev.filter((s) => s.id !== callId));
    setServerCalls((prev) => prev.filter((s) => s.id !== callId));
    try {
      await fetch(`/api/calls/${encodeURIComponent(callId)}`, {
        method: 'DELETE',
      });
    } catch {
      // ignore network error
    }
  }, []);

  const handleOpenRecording = useCallback((callId: string) => {
    setFocusedCallId(callId);
    setActiveView('history');
    void fetchServerCalls();
  }, [fetchServerCalls]);

  const liveSession = useLiveVoiceSession({
    onSessionComplete: handleSessionComplete,
    onLeadCaptured: handleLeadCaptured,
  });

  const isCallActive =
    liveSession.connectionState === 'live' ||
    liveSession.connectionState === 'connecting';

  const handleUpdateAgent = (updated: VoiceAgent) => {
    setAgents((prev) =>
      prev.map((a) => (a.id === updated.id ? updated : a))
    );
    void fetch('/api/sip/sync-agent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agent: updated }),
    }).catch(() => undefined);
  };

  const handleCreateAgent = () => {
    const count = agents.length + 1;
    const newAgent: VoiceAgent = {
      id: `agent-${Date.now()}`,
      name: `Agent ${count}`,
      role: 'Custom Voice Assistant',
      voice: 'Zephyr',
      model: 'gemini-3.8-live',
      thinkingLevel: 'MEDIUM',
      openingGreeting:
        'Hello! Thanks for calling. How can I help you today?',
      systemInstruction:
        'You are a helpful, articulate voice assistant. Speak naturally in short, clear sentences without reading out formatting or symbols. Listen carefully and help the caller accomplish their goal.',
      knowledgeNotes: '',
      behavior: {
        conciseResponses: true,
        askClarifyingQuestions: true,
        confirmBeforeActions: true,
        speakFirstOnConnect: true,
      },
      tools: [],
      updatedAt: new Date().toISOString(),
    };
    setAgents((prev) => [newAgent, ...prev]);
    setSelectedAgentId(newAgent.id);
    setActiveView('studio');
    setMobilePane('configure');
  };

  const handleDuplicateAgent = () => {
    if (!selectedAgent) return;
    const copy: VoiceAgent = {
      ...selectedAgent,
      id: `agent-${Date.now()}`,
      name: `${selectedAgent.name} Copy`,
      updatedAt: new Date().toISOString(),
    };
    setAgents((prev) => [copy, ...prev]);
    setSelectedAgentId(copy.id);
  };

  const handleDeleteAgent = () => {
    if (agents.length <= 1 || !selectedAgent) return;
    const remaining = agents.filter((a) => a.id !== selectedAgent.id);
    setAgents(remaining);
    setSelectedAgentId(remaining[0].id);
  };

  const handleBindTelecmiAgent = useCallback(async (agentToBind: VoiceAgent) => {
    await fetch('/api/telecmi/active-agent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agent: agentToBind }),
    });
  }, []);

  const handleManualSaveConfirm = () => {
    try {
      localStorage.setItem(AGENTS_STORAGE_KEY, JSON.stringify(agents));
      if (selectedAgent) {
        void handleBindTelecmiAgent(selectedAgent);
      }
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 1800);
    } catch {
      // ignore
    }
  };

  const handlePrimaryCallAction = () => {
    if (isCallActive) {
      liveSession.endCall();
      return;
    }
    setActiveView('studio');
    setMobilePane('stage');
    if (selectedAgent) {
      void liveSession.startCall(selectedAgent);
    }
  };

  // Full-screen Login / First-Run Setup Gate
  if (!authChecked) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#F8F9FA] text-sm text-slate-500">
        Loading Cadence...
      </div>
    );
  }

  if (
    authStatus &&
    ((authStatus.authRequired && !operatorSession) ||
      (authStatus.canClaimAdmin && (!skippedClaimPrompt || showClaimLoginScreen) && !operatorSession))
  ) {
    return (
      <LoginPage
        authStatus={authStatus}
        onAuthenticated={handleAuthenticated}
        onContinueUnclaimed={
          authStatus.canClaimAdmin
            ? () => {
                setSkippedClaimPrompt(true);
                setShowClaimLoginScreen(false);
              }
            : undefined
        }
      />
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-[#FAF8FF] text-[#191B23]">
      {/* Sidebar navigation */}
      <Sidebar
        agents={agents}
        selectedAgentId={selectedAgent.id}
        activeView={activeView}
        allowedViews={allowedViews}
        currentUser={operatorSession}
        authRequired={Boolean(authStatus?.authRequired)}
        leadsCount={leads.length}
        historyCount={allRecordedCalls.length}
        liveConcurrentCount={Math.max(
          liveConcurrentCount,
          isCallActive ? 1 : 0
        )}
        isCallActive={isCallActive}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        onSelectAgent={(id) => {
          setSelectedAgentId(id);
          liveSession.clearTranscript();
        }}
        onCreateAgent={handleCreateAgent}
        onChangeView={handleChangeViewGuarded}
        onSignOut={operatorSession ? handleSignOut : undefined}
        onOpenLoginSetup={() => setShowClaimLoginScreen(true)}
      />

      {/* Main studio column */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Top Context Header */}
        <header className="h-16 px-4 sm:px-6 bg-white border-b border-[#C3C5D7] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden inline-flex items-center justify-center w-9 h-9 -ml-2 rounded-lg border border-[#C3C5D7] text-[#434654] hover:bg-[#F3F3FE] shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-[#434654] whitespace-nowrap shrink-0">
                {activeView === 'operations'
                  ? 'Operations'
                  : activeView === 'leads'
                  ? 'CRM'
                  : activeView === 'studio'
                  ? 'Agents'
                  : activeView === 'telecmi' || activeView === 'sip_trunk'
                  ? 'Telephony'
                  : activeView === 'billing'
                  ? 'Billing'
                  : activeView === 'settings'
                  ? 'Admin'
                  : 'Workspace'}
              </span>
              <span aria-hidden="true" className="text-[#434654] shrink-0">
                /
              </span>
              <h1 className="font-[family-name:var(--font-display)] text-[15px] font-semibold text-[#191B23] truncate">
                {activeView === 'operations'
                  ? 'Live Operations'
                  : activeView === 'leads'
                  ? 'Leads & Enquiries'
                  : activeView === 'studio'
                  ? selectedAgent.name
                  : activeView === 'telecmi'
                  ? 'TeleCMI Phone'
                  : activeView === 'sip_trunk'
                  ? 'SIP Trunk'
                  : activeView === 'billing'
                  ? 'Usage & Charges (INR)'
                  : activeView === 'settings'
                  ? 'Settings & Users'
                  : 'Call Recordings'}
              </h1>
              {activeView === 'studio' && (
                <span className="hidden md:inline text-xs text-[#434654] truncate ml-1">
                  · {selectedAgent.voice}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {activeView === 'operations' && (
              <>
                <span
                  role="status"
                  className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 ${
                    opsStreamConnected
                      ? 'bg-[#DCFCE7] text-[#14532D]'
                      : 'bg-[#FEF3C7] text-[#78350F]'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      opsStreamConnected ? 'bg-[#15803D]' : 'bg-[#B45309]'
                    }`}
                    aria-hidden="true"
                  />
                  {opsStreamConnected ? 'Live Stream Connected' : 'Reconnecting...'}
                </span>

                <button
                  type="button"
                  onClick={() => setOpsSoundAlerts((v) => !v)}
                  title={
                    opsSoundAlerts
                      ? 'Mute transfer ring alert'
                      : 'Enable transfer ring alert'
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg border transition-colors duration-120 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#003FB1] ${
                    opsSoundAlerts
                      ? 'bg-white text-[#191B23] border-[#C3C5D7] hover:bg-[#F3F3FE]'
                      : 'bg-[#FEF3C7] text-[#78350F] border-[#B45309]/40 hover:bg-[#FEF3C7]/80'
                  }`}
                >
                  {opsSoundAlerts ? (
                    <Bell
                      className={`w-[18px] h-[18px] shrink-0 ${
                        opsIsRinging ? 'text-[#B45309] animate-bounce' : 'text-[#191B23]'
                      }`}
                    />
                  ) : (
                    <BellOff className="w-[18px] h-[18px] shrink-0" />
                  )}
                  <span className="hidden sm:inline">
                    {opsSoundAlerts
                      ? opsIsRinging
                        ? 'Ringing...'
                        : 'Ring On'
                      : 'Ring Muted'}
                  </span>
                </button>
              </>
            )}

            {activeView === 'studio' && (
              <button
                type="button"
                onClick={handleManualSaveConfirm}
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-[#C3C5D7] bg-white text-[#191B23] hover:bg-[#F3F3FE] transition-colors duration-120 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#003FB1]"
              >
                {savedNotice ? (
                  <>
                    <Check className="w-4 h-4 text-[#15803D]" />
                    Saved
                  </>
                ) : (
                  'Save Agent'
                )}
              </button>
            )}

            {canAccessView('studio') && (
              <button
                type="button"
                onClick={handlePrimaryCallAction}
                className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg transition-colors duration-120 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#003FB1] ${
                  isCallActive
                    ? 'bg-[#BA1A1A] text-white hover:bg-[#93000A]'
                    : 'bg-[#1A56DB] text-white hover:bg-[#003FB1]'
                }`}
              >
                {isCallActive ? (
                  <>
                    <PhoneOff className="w-[18px] h-[18px] shrink-0" />
                    End Call
                  </>
                ) : (
                  <>
                    <Phone className="w-[18px] h-[18px] shrink-0" />
                    Test Live Call
                  </>
                )}
              </button>
            )}
          </div>
        </header>

        {/* Mobile pane switcher when in Studio view */}
        {activeView === 'studio' && (
          <div className="xl:hidden px-4 py-2 bg-white border-b border-slate-200 flex items-center gap-1">
            <button
              type="button"
              onClick={() => setMobilePane('configure')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                mobilePane === 'configure'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              Configure Agent
            </button>
            <button
              type="button"
              onClick={() => setMobilePane('stage')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                mobilePane === 'stage'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              Live Voice Test
            </button>
          </div>
        )}

        {/* Main workspace viewport */}
        {activeView === 'operations' ? (
          <LiveOperationsView
            agents={agents}
            recordedCalls={allRecordedCalls}
            pricing={pricing}
            externalAuthStatus={authStatus}
            externalAuthToken={authToken}
            externalOperatorSession={operatorSession}
            onExternalSessionChange={(token, session) => {
              setAuthToken(token);
              setOperatorSession(session);
            }}
            onExternalAuthRefresh={refreshAuthStatus}
            onOpenSettings={
              canAccessView('settings') ? () => setActiveView('settings') : undefined
            }
            onStartQuickCall={(agentId) => {
              const target =
                (agentId ? agents.find((a) => a.id === agentId) : selectedAgent) ??
                selectedAgent;
              if (target && canAccessView('studio')) {
                setSelectedAgentId(target.id);
                setActiveView('studio');
                setMobilePane('stage');
                void liveSession.startCall(target);
              }
            }}
            onOpenTelecmi={() => handleChangeViewGuarded('telecmi')}
            onOpenBilling={() => handleChangeViewGuarded('billing')}
            onOpenRecording={handleOpenRecording}
            onSelectAgentInStudio={(agentId) => {
              if (!canAccessView('studio')) return;
              setSelectedAgentId(agentId);
              setActiveView('studio');
            }}
            onActiveCallCountChange={setLiveConcurrentCount}
            soundAlerts={opsSoundAlerts}
            onToggleSoundAlerts={() => setOpsSoundAlerts((v) => !v)}
            onStreamConnectedChange={setOpsStreamConnected}
            onRingingChange={setOpsIsRinging}
          />
        ) : activeView === 'leads' ? (
          <LeadsEnquiriesView
            leads={leads}
            syncConfig={leadSyncConfig}
            isLoading={isRefreshingLeads}
            onRefresh={() => void fetchLeads()}
            onLeadsChange={setLeads}
            onSyncConfigChange={setLeadSyncConfig}
            onOpenRecording={handleOpenRecording}
            onOpenStudio={() => {
              setActiveView('studio');
              setMobilePane('stage');
            }}
          />
        ) : activeView === 'studio' ? (
          <main className="flex-1 flex min-h-0 overflow-hidden">
            {/* Left/Center Agent Builder */}
            <div
              className={`flex-1 min-w-0 h-full overflow-hidden ${
                mobilePane === 'configure' ? 'block' : 'hidden xl:block'
              }`}
            >
              <AgentBuilderPanel
                agent={selectedAgent}
                isCallActive={isCallActive}
                canDelete={agents.length > 1}
                latestCapturedLead={latestCapturedLead}
                latestCompletedCall={latestCompletedCall}
                onDismissLeadEvent={() => setLatestCapturedLead(null)}
                onDismissCallEvent={() => setLatestCompletedCall(null)}
                onLeadsMutated={() => void fetchLeads()}
                onChange={handleUpdateAgent}
                onDuplicate={handleDuplicateAgent}
                onDelete={handleDeleteAgent}
              />
            </div>

            {/* Right Live Voice Test Stage */}
            <div
              className={`w-full xl:w-[430px] 2xl:w-[470px] shrink-0 h-full overflow-hidden ${
                mobilePane === 'stage' ? 'block' : 'hidden xl:block'
              }`}
            >
              <LiveVoiceStage
                agent={selectedAgent}
                connectionState={liveSession.connectionState}
                activityState={liveSession.activityState}
                isMuted={liveSession.isMuted}
                durationSeconds={liveSession.durationSeconds}
                liveUsage={liveSession.liveUsage}
                pricing={pricing}
                transcript={liveSession.transcript}
                errorMessage={liveSession.errorMessage}
                lastRecordedCall={allRecordedCalls[0] ?? null}
                inputAnalyserRef={liveSession.inputAnalyserRef}
                outputAnalyserRef={liveSession.outputAnalyserRef}
                onStartCall={(mode) => void liveSession.startCall(selectedAgent, mode)}
                onEndCall={liveSession.endCall}
                onToggleMute={liveSession.toggleMute}
                onSendText={liveSession.sendTextMessage}
                onClearTranscript={liveSession.clearTranscript}
                onOpenRecording={handleOpenRecording}
              />
            </div>
          </main>
        ) : activeView === 'telecmi' ? (
          <TelecmiPhonePanel
            agents={agents}
            selectedAgent={selectedAgent}
            pricing={pricing}
            onBindAgent={handleBindTelecmiAgent}
          />
        ) : activeView === 'sip_trunk' ? (
          <SipTrunkPanel
            agents={agents}
            selectedAgent={selectedAgent}
          />
        ) : activeView === 'billing' ? (
          <UsageBillingView
            webSessions={allRecordedCalls}
            pricing={pricing}
            onChangePricing={setPricing}
            onOpenStudio={() => setActiveView('studio')}
            onOpenRecording={handleOpenRecording}
          />
        ) : activeView === 'customers' ? (
          <CustomersSearchView
            authToken={authToken}
            onRequireAuth={() => {
              setAuthToken(null);
              setOperatorSession(null);
            }}
            onOpenDialpad={() => handleChangeViewGuarded('operations')}
          />
        ) : activeView === 'settings' ? (
          <SettingsView
            authStatus={authStatus}
            session={operatorSession}
            authToken={authToken}
            pricing={pricing}
            onChangePricing={setPricing}
            onSessionChange={(token, session) => {
              setAuthToken(token);
              setOperatorSession(session);
            }}
            onAuthStatusRefresh={refreshAuthStatus}
          />
        ) : (
          <SessionHistoryView
            key={focusedCallId ?? 'all-recordings'}
            sessions={allRecordedCalls}
            pricing={pricing}
            retention={callRetention}
            initialSelectedId={focusedCallId}
            isRefreshing={isRefreshingCalls}
            onRefresh={() => void fetchServerCalls()}
            onAnalyzeCall={handleAnalyzeCall}
            onDeleteSession={(id) => void handleDeleteCall(id)}
            onOpenStudio={() => handleChangeViewGuarded('studio')}
          />
        )}
      </div>
    </div>
  );
}
