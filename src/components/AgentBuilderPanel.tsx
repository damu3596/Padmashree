import { FormEvent, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Globe,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  Wand2,
} from 'lucide-react';
import { TOOL_LIBRARY, VOICE_PROFILES } from '../lib/defaultAgents';
import {
  AgentTool,
  AgentToolWebhookConfig,
  CallSessionRecord,
  CustomerLead,
  LiveModelId,
  SarvamSpeaker,
  ThinkingLevelOption,
  ToolParameter,
  ToolWebhookBodyFormat,
  ToolWebhookMethod,
  VoiceAgent,
  VoiceEngineId,
  VoiceName,
} from '../types/agent';
import { AgentAutomationsTab } from './AgentAutomationsTab';
import { AgentKnowledgeTab } from './AgentKnowledgeTab';

type BuilderTab = 'persona' | 'voice' | 'tools' | 'knowledge' | 'automations';

const SARVAM_SPEAKERS: Array<{
  id: SarvamSpeaker;
  label: string;
  gender: 'Female' | 'Male';
  note: string;
  sampleLine: string;
}> = [
  {
    id: 'priya',
    label: 'Priya',
    gender: 'Female',
    note: 'Warm conversational Indian voice',
    sampleLine: 'வணக்கம்! ஸ்ரீ பத்மாவதி பிரஸ்ஸில் இருந்து பிரியா பேசுறேன். உங்களுக்கு என்ன உதவி வேணும்?',
  },
  {
    id: 'kavitha',
    label: 'Kavitha',
    gender: 'Female',
    note: 'Natural clear South Indian tone',
    sampleLine: 'வணக்கம்! நான் கவிதா. உங்களுக்கு பிரிண்டிங் கொட்டேஷன் பத்தி விவரம் சொல்லட்டுமா?',
  },
  {
    id: 'shruti',
    label: 'Shruti',
    gender: 'Female',
    note: 'Polite customer-support voice',
    sampleLine: 'வணக்கம்! உங்க ஆர்டர் ஸ்டேட்டஸ் தெரிஞ்சுக்க போன் நம்பர் சொல்லுங்க.',
  },
  {
    id: 'ritu',
    label: 'Ritu',
    gender: 'Female',
    note: 'Crisp reception and enquiry voice',
    sampleLine: 'வணக்கம்! கால் பண்ணினதுக்கு நன்றி. எப்படி உதவலாம்?',
  },
  {
    id: 'pooja',
    label: 'Pooja',
    gender: 'Female',
    note: 'Soft friendly assistant voice',
    sampleLine: 'வணக்கம்! எத்தனை கார்டு பிரிண்ட் பண்ணணும்னு சொல்லுங்க.',
  },
  {
    id: 'roopa',
    label: 'Roopa',
    gender: 'Female',
    note: 'Measured formal tone',
    sampleLine: 'வணக்கம்! உங்க தேவையைச் சொன்னா உடனே ரேட் சொல்றேன்.',
  },
  {
    id: 'gokul',
    label: 'Gokul',
    gender: 'Male',
    note: 'Natural South Indian male tone',
    sampleLine: 'வணக்கம்! ஸ்ரீ பத்மாவதி பிரஸ்ஸில் இருந்து கோகுல் பேசுறேன்.',
  },
  {
    id: 'vijay',
    label: 'Vijay',
    gender: 'Male',
    note: 'Clear sales and support voice',
    sampleLine: 'வணக்கம்! என்ன பிரிண்டிங் ஒர்க் வேணும்னு சொல்லுங்க சார்.',
  },
  {
    id: 'mani',
    label: 'Mani',
    gender: 'Male',
    note: 'Friendly everyday male voice',
    sampleLine: 'வணக்கம்! உங்களுக்கு உடனே கொட்டேஷன் ரெடி பண்ணித் தரேன்.',
  },
  {
    id: 'shubh',
    label: 'Shubh',
    gender: 'Male',
    note: 'Balanced multilingual voice',
    sampleLine: 'வணக்கம்! நான் ஷுப். உங்களுக்கு எப்படி உதவலாம்?',
  },
];

const SARVAM_LANGUAGES: Array<{ code: string; label: string }> = [
  { code: 'ta-IN', label: 'Tamil (ta-IN)' },
  { code: 'en-IN', label: 'English - India (en-IN)' },
  { code: 'hi-IN', label: 'Hindi (hi-IN)' },
  { code: 'te-IN', label: 'Telugu (te-IN)' },
  { code: 'kn-IN', label: 'Kannada (kn-IN)' },
  { code: 'ml-IN', label: 'Malayalam (ml-IN)' },
  { code: 'auto', label: 'Auto-detect' },
];

interface AgentBuilderPanelProps {
  agent: VoiceAgent;
  isCallActive: boolean;
  canDelete: boolean;
  latestCapturedLead?: CustomerLead | null;
  latestCompletedCall?: CallSessionRecord | null;
  onDismissLeadEvent?: () => void;
  onDismissCallEvent?: () => void;
  onLeadsMutated?: () => void;
  onChange: (updated: VoiceAgent) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

export function AgentBuilderPanel({
  agent,
  isCallActive,
  canDelete,
  latestCapturedLead,
  latestCompletedCall,
  onDismissLeadEvent,
  onDismissCallEvent,
  onLeadsMutated,
  onChange,
  onDuplicate,
  onDelete,
}: AgentBuilderPanelProps) {
  const [activeTab, setActiveTab] = useState<BuilderTab>('persona');

  // AI Draft Generator state
  const [goalPrompt, setGoalPrompt] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [generateSuccess, setGenerateSuccess] = useState(false);

  // Voice preview playback state
  const [loadingVoice, setLoadingVoice] = useState<string | null>(null);
  const [playingVoice, setPlayingVoice] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [sarvamConfigured, setSarvamConfigured] = useState<boolean | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/voice-engines/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data && typeof data.sarvamConfigured === 'boolean') {
          setSarvamConfigured(data.sarvamConfigured);
        }
      })
      .catch(() => {
        if (active) setSarvamConfigured(null);
      });
    return () => {
      active = false;
    };
  }, []);

  // Custom tool form state
  const [showCustomToolForm, setShowCustomToolForm] = useState(false);
  const [newToolName, setNewToolName] = useState('');
  const [newToolDesc, setNewToolDesc] = useState('');
  const [newToolParams, setNewToolParams] = useState<ToolParameter[]>([
    { name: 'query', type: 'STRING', description: 'Primary input value', required: true },
  ]);
  const [newToolWebhookEnabled, setNewToolWebhookEnabled] = useState(false);
  const [newToolWebhookUrl, setNewToolWebhookUrl] = useState('');
  const [newToolWebhookMethod, setNewToolWebhookMethod] = useState<ToolWebhookMethod>('POST');
  const [newToolBodyFormat, setNewToolBodyFormat] = useState<ToolWebhookBodyFormat>('json');
  const [newToolAuthHeader, setNewToolAuthHeader] = useState('');
  const [newToolAuthBodyField, setNewToolAuthBodyField] = useState('');
  const [newToolAuthEnvVar, setNewToolAuthEnvVar] = useState('');
  const [newToolTimeoutMs, setNewToolTimeoutMs] = useState(5000);

  // Per-tool definition, webhook editor, env status & test state
  const [editingToolDefId, setEditingToolDefId] = useState<string | null>(null);
  const [editingWebhookToolId, setEditingWebhookToolId] = useState<string | null>(null);
  const [testingToolId, setTestingToolId] = useState<string | null>(null);
  const [envStatuses, setEnvStatuses] = useState<
    Record<string, { checking: boolean; valid?: boolean; configured?: boolean; error?: string }>
  >({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Record<
      string,
      {
        ok: boolean;
        statusCode?: number;
        latencyMs?: number;
        message: string;
        preview?: string;
      }
    >
  >({});

  // Inline delete confirmation state (avoids window.confirm)
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const updateField = <K extends keyof VoiceAgent>(
    field: K,
    value: VoiceAgent[K]
  ) => {
    onChange({
      ...agent,
      [field]: value,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleGenerateFromGoal = async (e: FormEvent) => {
    e.preventDefault();
    if (!goalPrompt.trim() || isGenerating) return;
    setIsGenerating(true);
    setGenerateError(null);
    setGenerateSuccess(false);

    try {
      const res = await fetch('/api/agents/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goal: goalPrompt.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not generate agent configuration.');
      }

      onChange({
        ...agent,
        name: data.name || agent.name,
        role: data.role || agent.role,
        voice: data.voice || agent.voice,
        openingGreeting: data.openingGreeting || agent.openingGreeting,
        systemInstruction: data.systemInstruction || agent.systemInstruction,
        knowledgeNotes: data.knowledgeNotes || agent.knowledgeNotes,
        tools: Array.isArray(data.tools) && data.tools.length > 0 ? data.tools : agent.tools,
        updatedAt: new Date().toISOString(),
      });
      setGenerateSuccess(true);
      setTimeout(() => setGenerateSuccess(false), 3000);
    } catch (err) {
      setGenerateError(
        err instanceof Error ? err.message : 'Failed to draft agent configuration.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const stopVoicePreview = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setPlayingVoice(null);
  };

  const handlePreviewVoice = async (voice: VoiceName, fallbackLine: string) => {
    if (playingVoice === voice) {
      stopVoicePreview();
      return;
    }
    stopVoicePreview();
    setPreviewError(null);
    setLoadingVoice(voice);

    try {
      const previewText =
        agent.openingGreeting.trim().length > 8
          ? agent.openingGreeting.trim().slice(0, 260)
          : fallbackLine;

      const res = await fetch('/api/voice/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voice,
          text: previewText,
          style: 'Natural, conversational spoken delivery',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not synthesize voice preview.');
      }

      const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
      audioRef.current = audio;
      setPlayingVoice(voice);
      audio.onended = () => {
        setPlayingVoice(null);
        audioRef.current = null;
      };
      audio.onerror = () => {
        setPlayingVoice(null);
        audioRef.current = null;
        setPreviewError('Audio playback failed in this browser.');
      };
      await audio.play();
    } catch (err) {
      setPreviewError(
        err instanceof Error ? err.message : 'Voice preview request failed.'
      );
      setPlayingVoice(null);
    } finally {
      setLoadingVoice(null);
    }
  };

  const handlePreviewSarvamVoice = async (speaker: SarvamSpeaker, fallbackLine: string) => {
    const key = `sarvam:${speaker}`;
    if (playingVoice === key) {
      stopVoicePreview();
      return;
    }
    stopVoicePreview();
    setPreviewError(null);
    setLoadingVoice(key);

    try {
      const hasTamil = /[\u0B80-\u0BFF]/.test(agent.openingGreeting || '');
      const selectedLang = agent.sarvamLanguageCode || 'ta-IN';
      const previewText =
        agent.openingGreeting.trim().length > 8
          ? agent.openingGreeting.trim().slice(0, 260)
          : fallbackLine;

      const res = await fetch('/api/voice/preview-sarvam', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          speaker,
          text: previewText,
          languageCode: selectedLang,
          pace: agent.sarvamPace ?? 1.0,
          tamilOnly: selectedLang === 'ta-IN' || hasTamil,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not synthesize Sarvam voice preview.');
      }

      const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
      audioRef.current = audio;
      setPlayingVoice(key);
      audio.onended = () => {
        setPlayingVoice(null);
        audioRef.current = null;
      };
      audio.onerror = () => {
        setPlayingVoice(null);
        audioRef.current = null;
        setPreviewError('Audio playback failed in this browser.');
      };
      await audio.play();
    } catch (err) {
      setPreviewError(
        err instanceof Error ? err.message : 'Sarvam voice preview request failed.'
      );
      setPlayingVoice(null);
    } finally {
      setLoadingVoice(null);
    }
  };

  const handleToggleTool = (toolId: string) => {
    updateField(
      'tools',
      agent.tools.map((t) =>
        t.id === toolId ? { ...t, enabled: !t.enabled } : t
      )
    );
  };

  const handleRemoveTool = (toolId: string) => {
    updateField(
      'tools',
      agent.tools.filter((t) => t.id !== toolId)
    );
  };

  const handleAddPresetTool = (preset: (typeof TOOL_LIBRARY)[number]) => {
    const newTool: AgentTool = {
      ...preset,
      id: `tool-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      enabled: true,
    };
    updateField('tools', [...agent.tools, newTool]);
  };

  const handleCreateCustomTool = (e: FormEvent) => {
    e.preventDefault();
    const cleanName = newToolName.trim().replace(/[^a-zA-Z0-9_]/g, '');
    if (!cleanName || !newToolDesc.trim()) return;

    const validParams = newToolParams.filter((p) => p.name.trim().length > 0);
    const trimmedWebhookUrl = newToolWebhookUrl.trim();
    const webhook: AgentToolWebhookConfig | undefined =
      newToolWebhookEnabled && trimmedWebhookUrl
        ? {
            url: trimmedWebhookUrl,
            method: newToolWebhookMethod,
            ...(newToolBodyFormat === 'form' ? { bodyFormat: 'form' } : {}),
            ...(newToolAuthHeader.trim() ? { authHeaderName: newToolAuthHeader.trim() } : {}),
            ...(newToolAuthBodyField.trim()
              ? { authBodyField: newToolAuthBodyField.trim().replace(/[^A-Za-z0-9_]/g, '') }
              : {}),
            ...(newToolAuthEnvVar.trim()
              ? { authEnvVar: newToolAuthEnvVar.trim().toUpperCase() }
              : {}),
            timeoutMs: Math.max(1000, Math.min(8000, Number(newToolTimeoutMs) || 5000)),
          }
        : undefined;

    const customTool: AgentTool = {
      id: `tool-custom-${Date.now()}`,
      name: cleanName,
      description: newToolDesc.trim(),
      enabled: true,
      parameters: validParams.map((p) => ({
        ...p,
        name: p.name.trim().replace(/[^a-zA-Z0-9_]/g, ''),
      })),
      ...(webhook ? { webhook } : {}),
    };

    updateField('tools', [...agent.tools, customTool]);
    setNewToolName('');
    setNewToolDesc('');
    setNewToolParams([
      { name: 'query', type: 'STRING', description: 'Primary input value', required: true },
    ]);
    setNewToolWebhookEnabled(false);
    setNewToolWebhookUrl('');
    setNewToolWebhookMethod('POST');
    setNewToolBodyFormat('json');
    setNewToolAuthHeader('');
    setNewToolAuthBodyField('');
    setNewToolAuthEnvVar('');
    setNewToolTimeoutMs(5000);
    setShowCustomToolForm(false);
  };

  const handleUpdateToolWebhook = (toolId: string, webhook?: AgentToolWebhookConfig) => {
    updateField(
      'tools',
      agent.tools.map((t) => (t.id === toolId ? { ...t, webhook } : t))
    );
  };

  const handleUpdateToolDef = (
    toolId: string,
    patch: Partial<Pick<AgentTool, 'description' | 'parameters'>>
  ) => {
    updateField(
      'tools',
      agent.tools.map((t) => (t.id === toolId ? { ...t, ...patch } : t))
    );
  };

  const checkEnvVarStatus = async (envVarName?: string) => {
    const clean = (envVarName ?? '').trim().toUpperCase();
    if (!clean) return;
    setEnvStatuses((prev) => ({ ...prev, [clean]: { checking: true } }));
    try {
      const res = await fetch(`/api/tools/env-status?name=${encodeURIComponent(clean)}`);
      const data = (await res.json()) as {
        valid?: boolean;
        configured?: boolean;
        error?: string;
      };
      setEnvStatuses((prev) => ({
        ...prev,
        [clean]: {
          checking: false,
          valid: Boolean(data.valid),
          configured: Boolean(data.configured),
          error: data.error,
        },
      }));
    } catch {
      setEnvStatuses((prev) => ({
        ...prev,
        [clean]: { checking: false, error: 'Could not check server status.' },
      }));
    }
  };

  const copySnippet = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(id);
      setTimeout(() => setCopiedKey((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleTestToolWebhook = async (tool: AgentTool) => {
    if (!tool.webhook?.url.trim() || testingToolId) return;
    setTestingToolId(tool.id);

    const sampleArgs: Record<string, unknown> =
      tool.name === 'customer_lookup'
        ? { mobile: '9999999999' }
        : tool.name === 'quotation'
        ? { action: 'options' }
        : {};
    if (tool.name !== 'customer_lookup' && tool.name !== 'quotation') {
      for (const p of tool.parameters) {
        if (!p.name) continue;
        if (p.type === 'NUMBER') sampleArgs[p.name] = 1000;
        else if (p.type === 'BOOLEAN') sampleArgs[p.name] = true;
        else sampleArgs[p.name] = 'sample';
      }
    }

    try {
      const res = await fetch('/api/tools/test-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ webhook: tool.webhook, sampleArgs }),
      });
      const data = await res.json();
      setTestResults((prev) => ({
        ...prev,
        [tool.id]: {
          ok: Boolean(data.ok),
          statusCode: data.statusCode,
          latencyMs: data.latencyMs,
          message: data.ok
            ? `Connected (HTTP ${data.statusCode ?? 200} · ${data.latencyMs ?? 0}ms)`
            : data.error || `Request failed (HTTP ${data.statusCode ?? res.status})`,
          preview:
            data.data !== undefined
              ? JSON.stringify(data.data, null, 2).slice(0, 500)
              : typeof data.responsePreview === 'string'
              ? data.responsePreview.slice(0, 300)
              : undefined,
        },
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [tool.id]: {
          ok: false,
          message: err instanceof Error ? err.message : 'Unable to reach test endpoint.',
        },
      }));
    } finally {
      setTestingToolId(null);
    }
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(agent, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${agent.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'voice-agent'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const availablePresetTools = TOOL_LIBRARY.filter(
    (preset) => !agent.tools.some((t) => t.name === preset.name)
  );

  const hasPendingAgentEvent = Boolean(
    (latestCapturedLead &&
      (!latestCapturedLead.agentId || latestCapturedLead.agentId === agent.id)) ||
      (latestCompletedCall && latestCompletedCall.agentId === agent.id)
  );

  const tabs: { id: BuilderTab; label: string; dot?: boolean }[] = [
    { id: 'persona', label: 'Persona & Prompt' },
    { id: 'voice', label: 'Voice & Model' },
    { id: 'tools', label: `Tools (${agent.tools.filter((t) => t.enabled).length})` },
    { id: 'knowledge', label: 'Knowledge Base' },
    { id: 'automations', label: 'Automations', dot: hasPendingAgentEvent },
  ];

  return (
    <div className="flex flex-col h-full min-w-0 bg-[#F8F9FA]">
      {/* Segmented workspace tabs */}
      <div className="px-6 pt-5 pb-4 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-4">
        <div
          role="tablist"
          aria-label="Agent configuration sections"
          className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>{tab.label}</span>
                {tab.dot && (
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-[#2563EB]"
                  />
                )}
              </button>
            );
          })}
        </div>

        {isCallActive && (
          <span className="text-xs text-amber-700">
            End the active call to apply configuration changes
          </span>
        )}
      </div>

      {/* Main scrolling configuration body */}
      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div
          className={`${
            activeTab === 'automations' ? 'max-w-5xl' : 'max-w-3xl'
          } space-y-6`}
        >
          {/* TAB 1: PERSONA & PROMPT */}
          {activeTab === 'persona' && (
            <>
              {/* Plain-English AI Builder */}
              <form
                onSubmit={handleGenerateFromGoal}
                className="bg-white border border-slate-200 rounded-lg p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Draft Agent from a Goal
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Describe who your voice agent should be and we will generate the greeting, spoken prompt, voice match, and tools.
                    </p>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="text"
                    value={goalPrompt}
                    onChange={(e) => setGoalPrompt(e.target.value)}
                    disabled={isCallActive || isGenerating}
                    placeholder="e.g., A friendly dental clinic receptionist that schedules cleanings and checks insurance..."
                    className="flex-1 px-3.5 py-2 text-sm bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB] focus:bg-white transition-colors"
                  />
                  <button
                    type="submit"
                    disabled={isCallActive || isGenerating || !goalPrompt.trim()}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
                  >
                    {isGenerating ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        Drafting...
                      </>
                    ) : generateSuccess ? (
                      <>
                        <Check className="w-4 h-4 shrink-0" />
                        Draft Applied
                      </>
                    ) : (
                      <>
                        <Wand2 className="w-4 h-4 shrink-0" />
                        Generate Persona
                      </>
                    )}
                  </button>
                </div>

                {generateError && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 text-xs text-[#DC2626]"
                  >
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{generateError}</span>
                  </div>
                )}
              </form>

              {/* Identity fields */}
              <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="agent-name"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Agent Name
                    </label>
                    <input
                      id="agent-name"
                      type="text"
                      disabled={isCallActive}
                      value={agent.name}
                      onChange={(e) => updateField('name', e.target.value)}
                      placeholder="Clara"
                      className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] disabled:bg-slate-50 disabled:text-slate-500 transition-colors"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="agent-role"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Role Title
                    </label>
                    <input
                      id="agent-role"
                      type="text"
                      disabled={isCallActive}
                      value={agent.role}
                      onChange={(e) => updateField('role', e.target.value)}
                      placeholder="Concierge & Booking Desk"
                      className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] disabled:bg-slate-50 disabled:text-slate-500 transition-colors"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="agent-greeting"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Inbound Opening Greeting
                    </label>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400">
                      {agent.openingGreeting.length} chars
                    </span>
                  </div>
                  <input
                    id="agent-greeting"
                    type="text"
                    disabled={isCallActive}
                    value={agent.openingGreeting}
                    onChange={(e) =>
                      updateField('openingGreeting', e.target.value)
                    }
                    placeholder="வணக்கம்! ஸ்ரீ பத்மாவதி பிரஸ்ஸிலிருந்து நான் பிரியா, AI அசிஸ்டென்ட் பேசுறேன்."
                    className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] disabled:bg-slate-50 disabled:text-slate-500 transition-colors"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="agent-known-caller-greeting"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Returning Caller Greeting (Optional)
                    </label>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400">
                      {(agent.knownCallerGreeting ?? '').length} chars
                    </span>
                  </div>
                  <input
                    id="agent-known-caller-greeting"
                    type="text"
                    disabled={isCallActive || agent.behavior.greetCallerByName === false}
                    value={agent.knownCallerGreeting ?? ''}
                    onChange={(e) =>
                      updateField('knownCallerGreeting', e.target.value)
                    }
                    placeholder="Vanakkam {{name}}! Welcome back to Sri Padmavathi Press. How can I help you today?"
                    className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] disabled:bg-slate-50 disabled:text-slate-500 transition-colors"
                  />
                  <p className="text-[11px] text-slate-500">
                    Use <span className="font-mono">{'{{name}}'}</span> to insert the caller&apos;s name automatically when their incoming number matches a lead (phone or WhatsApp, last 10 digits) on TeleCMI or SIP trunk calls.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="agent-outbound-greeting"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Outbound Sales Opening Greeting (Optional)
                    </label>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400">
                      {(agent.outboundGreeting ?? '').length} chars
                    </span>
                  </div>
                  <input
                    id="agent-outbound-greeting"
                    type="text"
                    disabled={isCallActive}
                    value={agent.outboundGreeting ?? ''}
                    onChange={(e) =>
                      updateField('outboundGreeting', e.target.value)
                    }
                    placeholder="Used automatically when placing outbound TeleCMI calls"
                    className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] disabled:bg-slate-50 disabled:text-slate-500 transition-colors"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="agent-instructions"
                      className="block text-xs font-medium text-slate-700"
                    >
                      System Instructions
                    </label>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400">
                      {agent.systemInstruction.length.toLocaleString()} chars
                    </span>
                  </div>
                  <textarea
                    id="agent-instructions"
                    rows={12}
                    disabled={isCallActive}
                    value={agent.systemInstruction}
                    onChange={(e) =>
                      updateField('systemInstruction', e.target.value)
                    }
                    placeholder="Define how your agent speaks, handles edge cases, and uses its tools..."
                    className="w-full px-3.5 py-2.5 text-sm leading-relaxed bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] disabled:bg-slate-50 disabled:text-slate-500 transition-colors resize-y"
                  />
                  <p className="text-[11px] text-slate-500">
                    Edits auto-save immediately and apply to both live web calls and phone calls. Connected Knowledge Base sources (including uploaded Excel/CSV files) are injected automatically.
                  </p>
                </div>

                {/* Spoken conversation behavior controls */}
                <div className="pt-4 border-t border-slate-100 space-y-3">
                  <h4 className="text-xs font-semibold text-slate-900">
                    Spoken Delivery Rules
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(
                      [
                        {
                          key: 'speakFirstOnConnect',
                          label: 'Speak opening greeting on connect',
                        },
                        {
                          key: 'conciseResponses',
                          label: 'Keep spoken turns concise (1–3 sentences)',
                        },
                        {
                          key: 'askClarifyingQuestions',
                          label: 'Ask one clarifying question at a time',
                        },
                        {
                          key: 'confirmBeforeActions',
                          label: 'Confirm key details before running tools',
                        },
                        {
                          key: 'greetCallerByName',
                          label: 'Look up incoming caller in Leads & greet by name',
                        },
                        {
                          key: 'autoEndCall',
                          label: 'Hang up automatically after closing greeting',
                        },
                      ] as const
                    ).map((item) => (
                      <label
                        key={item.key}
                        className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer select-none"
                      >
                        <input
                          type="checkbox"
                          disabled={isCallActive}
                          checked={
                            item.key === 'greetCallerByName'
                              ? agent.behavior.greetCallerByName !== false
                              : Boolean(agent.behavior[item.key])
                          }
                          onChange={(e) =>
                            updateField('behavior', {
                              ...agent.behavior,
                              [item.key]: e.target.checked,
                            })
                          }
                          className="mt-1 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                        />
                        <span className="text-xs leading-5">{item.label}</span>
                      </label>
                    ))}
                  </div>

                  {agent.behavior.autoEndCall && (
                    <div className="mt-3 pt-3 border-t border-slate-100 space-y-3 bg-[#F8F9FA] rounded-lg p-3.5">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor="agent-closing-greeting"
                            className="block text-xs font-medium text-slate-700"
                          >
                            Closing Greeting / End Note (Optional)
                          </label>
                          <span className="text-[11px] font-mono tabular-nums text-slate-400">
                            {(agent.closingGreeting ?? '').length} chars
                          </span>
                        </div>
                        <input
                          id="agent-closing-greeting"
                          type="text"
                          disabled={isCallActive}
                          value={agent.closingGreeting ?? ''}
                          onChange={(e) =>
                            updateField('closingGreeting', e.target.value)
                          }
                          placeholder="e.g. ரொம்ப நன்றிங்க, இனிய நாள்! / Thank you for calling, have a great day!"
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] disabled:bg-slate-50 disabled:text-slate-500 transition-colors"
                        />
                        <p className="text-[11px] text-slate-500">
                          When the conversation wraps up, the agent speaks this closing message and hangs up automatically once audio finishes playing (works on SIP Trunk, TeleCMI, and Web test calls).
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label
                            htmlFor="agent-end-call-delay"
                            className="block text-xs font-medium text-slate-700"
                          >
                            Wait After Closing Audio
                          </label>
                          <select
                            id="agent-end-call-delay"
                            disabled={isCallActive}
                            value={String(agent.behavior.endCallDelaySeconds ?? 1.5)}
                            onChange={(e) =>
                              updateField('behavior', {
                                ...agent.behavior,
                                endCallDelaySeconds: Number(e.target.value),
                              })
                            }
                            className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] disabled:bg-slate-50 disabled:text-slate-500"
                          >
                            <option value="0.5">0.5 seconds (instant)</option>
                            <option value="1">1.0 second</option>
                            <option value="1.5">1.5 seconds (recommended)</option>
                            <option value="2">2.0 seconds</option>
                            <option value="3">3.0 seconds</option>
                          </select>
                        </div>

                        <div className="space-y-1">
                          <label
                            htmlFor="agent-idle-timeout"
                            className="block text-xs font-medium text-slate-700"
                          >
                            Auto-Hangup on Caller Silence
                          </label>
                          <select
                            id="agent-idle-timeout"
                            disabled={isCallActive}
                            value={String(agent.behavior.idleTimeoutSeconds ?? 0)}
                            onChange={(e) =>
                              updateField('behavior', {
                                ...agent.behavior,
                                idleTimeoutSeconds: Number(e.target.value),
                              })
                            }
                            className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] disabled:bg-slate-50 disabled:text-slate-500"
                          >
                            <option value="0">Off (end only after goodbye)</option>
                            <option value="15">15 seconds of silence</option>
                            <option value="20">20 seconds of silence</option>
                            <option value="30">30 seconds of silence</option>
                            <option value="45">45 seconds of silence</option>
                            <option value="60">60 seconds of silence</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {/* TAB 2: VOICE & MODEL */}
          {activeTab === 'voice' && (
            <>
              {/* Engine Provider Switcher */}
              <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Voice Engine Provider
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Use native Gemini Live audio or Sarvam AI streaming STT/TTS tuned for Indian languages and Tamil telephony.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(
                    [
                      {
                        id: 'gemini-live' as VoiceEngineId,
                        title: 'Gemini Live',
                        meta: 'Native speech-to-speech',
                        desc: 'Ultra-low latency single-stream voice with built-in reasoning and tool calling.',
                      },
                      {
                        id: 'sarvam' as VoiceEngineId,
                        title: 'Sarvam AI (Saaras v4 + Bulbul v3)',
                        meta: 'Indian speech pipeline',
                        desc: 'Dedicated Tamil & Indian-accent STT, fast tool-calling turn logic, and Bulbul v3 voices.',
                      },
                    ]
                  ).map((engineOption) => {
                    const currentEngine: VoiceEngineId = agent.voiceEngine || 'gemini-live';
                    const active = currentEngine === engineOption.id;
                    return (
                      <button
                        key={engineOption.id}
                        type="button"
                        disabled={isCallActive}
                        onClick={() => {
                          stopVoicePreview();
                          setPreviewError(null);
                          onChange({
                            ...agent,
                            voiceEngine: engineOption.id,
                            sarvamSpeaker: agent.sarvamSpeaker || 'priya',
                            sarvamLanguageCode: agent.sarvamLanguageCode || 'ta-IN',
                            sarvamPace: agent.sarvamPace ?? 1.0,
                            updatedAt: new Date().toISOString(),
                          });
                        }}
                        className={`text-left p-4 rounded-lg border transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
                          active
                            ? 'border-[#2563EB] bg-[#2563EB]/[0.03]'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="text-sm font-semibold text-slate-900">
                          {engineOption.title}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                          {engineOption.meta}
                        </div>
                        <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                          {engineOption.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {(agent.voiceEngine || 'gemini-live') === 'sarvam' && sarvamConfigured === false && (
                  <div
                    role="status"
                    className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900"
                  >
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      <span className="font-mono font-semibold">SARVAM_API_KEY</span> is not configured on the server yet. Add it to your server environment variables (<span className="font-mono">.env</span> / Secrets) and restart before placing calls or playing previews.
                    </span>
                  </div>
                )}
              </div>

              {(agent.voiceEngine || 'gemini-live') === 'sarvam' ? (
                <>
                  {/* Sarvam Language & Pace */}
                  <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Sarvam Speech Settings
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Configure transcription language and Bulbul v3 speaking speed for web, TeleCMI, and SIP calls.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="sarvam-language-select"
                          className="block text-xs font-medium text-slate-700"
                        >
                          Primary Language
                        </label>
                        <select
                          id="sarvam-language-select"
                          disabled={isCallActive}
                          value={agent.sarvamLanguageCode || 'ta-IN'}
                          onChange={(e) => updateField('sarvamLanguageCode', e.target.value)}
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB] disabled:opacity-60"
                        >
                          {SARVAM_LANGUAGES.map((lang) => (
                            <option key={lang.code} value={lang.code}>
                              {lang.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label
                            htmlFor="sarvam-pace-slider"
                            className="block text-xs font-medium text-slate-700"
                          >
                            Speaking Pace
                          </label>
                          <span className="text-xs font-mono text-slate-600 tabular-nums">
                            {(agent.sarvamPace ?? 1.0).toFixed(2)}x
                          </span>
                        </div>
                        <input
                          id="sarvam-pace-slider"
                          type="range"
                          min={0.75}
                          max={1.4}
                          step={0.05}
                          disabled={isCallActive}
                          value={agent.sarvamPace ?? 1.0}
                          onChange={(e) => updateField('sarvamPace', Number(e.target.value))}
                          className="w-full accent-[#2563EB] disabled:opacity-60 mt-2"
                        />
                        <div className="flex justify-between text-[11px] text-slate-400">
                          <span>Slower (0.75x)</span>
                          <span>Normal (1.00x)</span>
                          <span>Faster (1.40x)</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Sarvam Speaker Selection */}
                  <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          Bulbul v3 Voice Selection
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Choose a Sarvam speaker and preview how your agent&apos;s greeting sounds.
                        </p>
                      </div>
                    </div>

                    {previewError && (
                      <div
                        role="alert"
                        className="mx-6 mt-4 flex items-center gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800"
                      >
                        <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0" />
                        <span>{previewError}</span>
                      </div>
                    )}

                    <div className="divide-y divide-slate-200">
                      {SARVAM_SPEAKERS.map((speaker) => {
                        const selectedSpeaker = agent.sarvamSpeaker || 'priya';
                        const isSelected = selectedSpeaker === speaker.id;
                        const previewKey = `sarvam:${speaker.id}`;
                        const isLoading = loadingVoice === previewKey;
                        const isPlaying = playingVoice === previewKey;

                        return (
                          <div
                            key={speaker.id}
                            className={`px-6 py-4 flex items-center justify-between gap-4 transition-colors ${
                              isSelected ? 'bg-[#F8FAFC]' : 'bg-white hover:bg-slate-50/70'
                            }`}
                          >
                            <button
                              type="button"
                              disabled={isCallActive}
                              onClick={() => updateField('sarvamSpeaker', speaker.id)}
                              className="flex-1 text-left flex items-start gap-3.5 min-w-0 disabled:cursor-not-allowed"
                            >
                              <span
                                className={`mt-1 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                  isSelected
                                    ? 'border-[#2563EB] bg-[#2563EB]'
                                    : 'border-slate-300 bg-white'
                                }`}
                              >
                                {isSelected && (
                                  <span className="w-1.5 h-1.5 rounded-full bg-white" />
                                )}
                              </span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 text-sm">
                                  <span className="font-semibold text-slate-900">
                                    {speaker.label}
                                  </span>
                                  <span aria-hidden="true" className="text-slate-300">
                                    ·
                                  </span>
                                  <span className="text-xs text-slate-600">
                                    {speaker.gender}
                                  </span>
                                </div>
                                <p className="text-xs text-slate-500 mt-0.5">
                                  {speaker.note}
                                </p>
                              </div>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                handlePreviewSarvamVoice(speaker.id, speaker.sampleLine)
                              }
                              disabled={loadingVoice !== null && !isLoading}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
                            >
                              {isLoading ? (
                                <>
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  Synthesizing
                                </>
                              ) : isPlaying ? (
                                <>
                                  <Square className="w-3 h-3 fill-current" />
                                  Stop
                                </>
                              ) : (
                                <>
                                  <Play className="w-3 h-3 fill-current" />
                                  Preview
                                </>
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          Voice Selection
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Choose a studio voice and play a live sample using your agent&apos;s greeting.
                        </p>
                      </div>
                    </div>

                    {previewError && (
                      <div
                        role="alert"
                        className="mx-6 mt-4 flex items-center gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800"
                      >
                        <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0" />
                        <span>{previewError}</span>
                      </div>
                    )}

                    <div className="divide-y divide-slate-200">
                      {VOICE_PROFILES.map((profile) => {
                        const isSelected = agent.voice === profile.name;
                        const isLoading = loadingVoice === profile.name;
                        const isPlaying = playingVoice === profile.name;

                        return (
                          <div
                            key={profile.name}
                            className={`px-6 py-4 flex items-center justify-between gap-4 transition-colors ${
                              isSelected ? 'bg-[#F8FAFC]' : 'bg-white hover:bg-slate-50/70'
                            }`}
                          >
                            <button
                              type="button"
                              disabled={isCallActive}
                              onClick={() => updateField('voice', profile.name)}
                              className="flex-1 text-left flex items-start gap-3.5 min-w-0 disabled:cursor-not-allowed"
                            >
                              <span
                                className={`mt-1 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                  isSelected
                                    ? 'border-[#2563EB] bg-[#2563EB]'
                                    : 'border-slate-300 bg-white'
                                }`}
                              >
                                {isSelected && (
                                  <span className="w-1.5 h-1.5 rounded-full bg-white" />
                                )}
                              </span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 text-sm">
                                  <span className="font-semibold text-slate-900">
                                    {profile.name}
                                  </span>
                                  <span aria-hidden="true" className="text-slate-300">
                                    ·
                                  </span>
                                  <span className="text-xs text-slate-600 truncate">
                                    {profile.tone}
                                  </span>
                                </div>
                                <p className="text-xs text-slate-500 mt-0.5">
                                  {profile.bestFor}
                                </p>
                              </div>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                handlePreviewVoice(profile.name, profile.sampleLine)
                              }
                              disabled={loadingVoice !== null && !isLoading}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
                            >
                              {isLoading ? (
                                <>
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  Synthesizing
                                </>
                              ) : isPlaying ? (
                                <>
                                  <Square className="w-3 h-3 fill-current" />
                                  Stop
                                </>
                              ) : (
                                <>
                                  <Play className="w-3 h-3 fill-current" />
                                  Preview
                                </>
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Real-time Model Engine */}
                  <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Real-Time Voice Engine
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Select between low-latency conversational voice or extended reasoning for complex tool workflows.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {(
                        [
                          {
                            id: 'gemini-3.8-live',
                            title: 'Standard Real-Time Voice',
                            meta: 'gemini-3.8-live',
                            desc: 'Fastest turn-taking latency for natural reception, coaching, and everyday calls.',
                          },
                          {
                            id: 'gemini-3.8-live-extended-thinking',
                            title: 'Extended Thinking Voice',
                            meta: 'gemini-3.8-live-extended-thinking',
                            desc: 'Non-blocking reasoning and multi-step tool orchestration while speaking smoothly.',
                          },
                        ] as { id: LiveModelId; title: string; meta: string; desc: string }[]
                      ).map((option) => {
                        const active = agent.model === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            disabled={isCallActive}
                            onClick={() => updateField('model', option.id)}
                            className={`text-left p-4 rounded-lg border transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
                              active
                                ? 'border-[#2563EB] bg-[#2563EB]/[0.03]'
                                : 'border-slate-200 bg-white hover:border-slate-300'
                            }`}
                          >
                            <div className="text-sm font-semibold text-slate-900">
                              {option.title}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                              {option.meta}
                            </div>
                            <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                              {option.desc}
                            </p>
                          </button>
                        );
                      })}
                    </div>

                    {agent.model === 'gemini-3.8-live-extended-thinking' && (
                      <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="text-xs font-medium text-slate-900">
                            Reasoning Depth
                          </div>
                          <div className="text-xs text-slate-500">
                            Controls how deeply the agent evaluates complex questions and tools.
                          </div>
                        </div>
                        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
                          {(['LOW', 'MEDIUM', 'HIGH'] as ThinkingLevelOption[]).map(
                            (lvl) => (
                              <button
                                key={lvl}
                                type="button"
                                disabled={isCallActive}
                                onClick={() => updateField('thinkingLevel', lvl)}
                                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                                  agent.thinkingLevel === lvl
                                    ? 'bg-white text-slate-900 shadow-xs'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                {lvl.charAt(0) + lvl.slice(1).toLowerCase()}
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          )}

          {/* TAB 3: TOOLS & ACTIONS */}
          {activeTab === 'tools' && (
            <>
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Live Function Tools
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Enabled tools can be called automatically by your agent during a live voice conversation.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isCallActive}
                    onClick={() => setShowCustomToolForm((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Custom Tool
                  </button>
                </div>

                {/* Custom tool creation drawer */}
                {showCustomToolForm && (
                  <form
                    onSubmit={handleCreateCustomTool}
                    className="p-6 bg-[#F8F9FA] border-b border-slate-200 space-y-4"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-700">
                          Function Name (camelCase)
                        </label>
                        <input
                          type="text"
                          required
                          value={newToolName}
                          onChange={(e) => setNewToolName(e.target.value)}
                          placeholder="checkInventory"
                          className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB]"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-700">
                          Description
                        </label>
                        <input
                          type="text"
                          required
                          value={newToolDesc}
                          onChange={(e) => setNewToolDesc(e.target.value)}
                          placeholder="Check if an item is in stock at a store location"
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-[#2563EB]"
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-slate-700">
                          Parameters
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setNewToolParams((prev) => [
                              ...prev,
                              { name: '', type: 'STRING', description: '', required: true },
                            ])
                          }
                          className="text-xs font-medium text-[#2563EB] hover:underline"
                        >
                          + Add parameter
                        </button>
                      </div>

                      {newToolParams.map((param, idx) => (
                        <div
                          key={idx}
                          className="grid grid-cols-12 gap-2 items-center"
                        >
                          <input
                            type="text"
                            value={param.name}
                            onChange={(e) =>
                              setNewToolParams((prev) =>
                                prev.map((p, i) =>
                                  i === idx ? { ...p, name: e.target.value } : p
                                )
                              )
                            }
                            placeholder="paramName"
                            className="col-span-4 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                          />
                          <select
                            value={param.type}
                            onChange={(e) =>
                              setNewToolParams((prev) =>
                                prev.map((p, i) =>
                                  i === idx
                                    ? {
                                        ...p,
                                        type: e.target.value as ToolParameter['type'],
                                      }
                                    : p
                                )
                              )
                            }
                            className="col-span-3 px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                          >
                            <option value="STRING">String</option>
                            <option value="NUMBER">Number</option>
                            <option value="BOOLEAN">Boolean</option>
                          </select>
                          <input
                            type="text"
                            value={param.description}
                            onChange={(e) =>
                              setNewToolParams((prev) =>
                                prev.map((p, i) =>
                                  i === idx
                                    ? { ...p, description: e.target.value }
                                    : p
                                )
                              )
                            }
                            placeholder="Description"
                            className="col-span-4 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setNewToolParams((prev) =>
                                prev.filter((_, i) => i !== idx)
                              )
                            }
                            aria-label="Remove parameter"
                            className="col-span-1 p-1.5 text-slate-400 hover:text-[#DC2626] flex justify-center"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>

                    {/* Optional external REST API connection */}
                    <div className="pt-3 border-t border-slate-200 space-y-3">
                      <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={newToolWebhookEnabled}
                          onChange={(e) => setNewToolWebhookEnabled(e.target.checked)}
                          className="rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                        />
                        <Globe className="w-3.5 h-3.5 text-slate-500" />
                        <span>Connect live external REST API (e.g. price calculator)</span>
                      </label>

                      {newToolWebhookEnabled && (
                        <div className="p-3.5 bg-white border border-slate-200 rounded-lg space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                            <div className="sm:col-span-3 space-y-1">
                              <label className="block text-[11px] font-medium text-slate-600">
                                Method
                              </label>
                              <select
                                value={newToolWebhookMethod}
                                onChange={(e) =>
                                  setNewToolWebhookMethod(e.target.value as ToolWebhookMethod)
                                }
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                              >
                                <option value="POST">POST</option>
                                <option value="GET">GET</option>
                              </select>
                            </div>
                            <div className="sm:col-span-3 space-y-1">
                              <label className="block text-[11px] font-medium text-slate-600">
                                Body Format
                              </label>
                              <select
                                value={newToolBodyFormat}
                                disabled={newToolWebhookMethod === 'GET'}
                                onChange={(e) =>
                                  setNewToolBodyFormat(e.target.value as ToolWebhookBodyFormat)
                                }
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md disabled:opacity-50"
                              >
                                <option value="json">JSON</option>
                                <option value="form">Form URL-Encoded</option>
                              </select>
                            </div>
                            <div className="sm:col-span-6 space-y-1">
                              <label className="block text-[11px] font-medium text-slate-600">
                                HTTPS Endpoint URL
                              </label>
                              <input
                                type="url"
                                required={newToolWebhookEnabled}
                                value={newToolWebhookUrl}
                                onChange={(e) => setNewToolWebhookUrl(e.target.value)}
                                placeholder="https://padmashree.com/api/customer_lookup/"
                                className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB]"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                            <div className="sm:col-span-3 space-y-1">
                              <label className="block text-[11px] font-medium text-slate-600">
                                Auth Header (optional)
                              </label>
                              <input
                                type="text"
                                value={newToolAuthHeader}
                                onChange={(e) => setNewToolAuthHeader(e.target.value)}
                                placeholder="X-API-Key"
                                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                              />
                            </div>
                            <div className="sm:col-span-3 space-y-1">
                              <label className="block text-[11px] font-medium text-slate-600">
                                Auth Body Field (optional)
                              </label>
                              <input
                                type="text"
                                value={newToolAuthBodyField}
                                onChange={(e) => setNewToolAuthBodyField(e.target.value)}
                                placeholder="key"
                                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                              />
                            </div>
                            <div className="sm:col-span-4 space-y-1">
                              <label className="block text-[11px] font-medium text-slate-600">
                                Server .env Var Name
                              </label>
                              <input
                                type="text"
                                value={newToolAuthEnvVar}
                                onChange={(e) => setNewToolAuthEnvVar(e.target.value)}
                                placeholder="EXT_API_PADMASHREE_CRM_KEY"
                                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                              />
                            </div>
                            <div className="sm:col-span-2 space-y-1">
                              <label className="block text-[11px] font-medium text-slate-600">
                                Timeout (ms)
                              </label>
                              <input
                                type="number"
                                min={1000}
                                max={8000}
                                step={500}
                                value={newToolTimeoutMs}
                                onChange={(e) => setNewToolTimeoutMs(Number(e.target.value))}
                                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                              />
                            </div>
                          </div>
                          <p className="text-[11px] text-slate-500">
                            Store any secret token in your server&apos;s <span className="font-mono">.env</span> file (starting with <span className="font-mono">CALCULATOR_</span>, <span className="font-mono">TOOL_API_</span>, <span className="font-mono">ESTIMATOR_</span>, or <span className="font-mono">EXT_API_</span>) — never paste raw API keys here or in the AI prompt.
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setShowCustomToolForm(false)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-4 py-1.5 text-xs font-medium rounded-md bg-[#2563EB] text-white hover:bg-[#1D4ED8]"
                      >
                        Save Tool
                      </button>
                    </div>
                  </form>
                )}

                {/* Active agent tools list */}
                {agent.tools.length === 0 ? (
                  <div className="px-6 py-10 text-center">
                    <p className="text-sm font-medium text-slate-900">
                      No tools attached yet
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      Add a preset tool below or create a custom function so your voice agent can take action during calls.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {agent.tools.map((tool) => {
                      const isEditingDef = editingToolDefId === tool.id;
                      const isEditingApi = editingWebhookToolId === tool.id;
                      const testOutcome = testResults[tool.id];
                      const isTesting = testingToolId === tool.id;
                      const envVarKey = tool.webhook?.authEnvVar?.trim().toUpperCase() || '';
                      const envStatus = envVarKey ? envStatuses[envVarKey] : undefined;
                      return (
                        <div key={tool.id} className="px-6 py-4 space-y-3">
                          <div className="flex items-start justify-between gap-4">
                            <div className="flex items-start gap-3 min-w-0">
                              <input
                                type="checkbox"
                                disabled={isCallActive}
                                checked={tool.enabled}
                                onChange={() => handleToggleTool(tool.id)}
                                aria-label={`Enable ${tool.name}`}
                                className="mt-1 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                              />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-sm font-mono font-medium text-slate-900">
                                    {tool.name}
                                  </span>
                                  <span aria-hidden="true" className="text-slate-300">
                                    ·
                                  </span>
                                  <span className="text-xs text-slate-500">
                                    {tool.enabled ? 'Enabled' : 'Disabled'}
                                  </span>
                                  {tool.webhook?.url && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono rounded bg-blue-50 text-[#2563EB] border border-blue-100">
                                      <Globe className="w-3 h-3" />
                                      {tool.webhook.method} API
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                                  {tool.description}
                                </p>
                                {tool.webhook?.url && (
                                  <div className="mt-1 text-[11px] font-mono text-slate-500 truncate max-w-xl">
                                    {tool.webhook.url}
                                  </div>
                                )}
                                {tool.parameters.length > 0 && (
                                  <div className="mt-1.5 text-[11px] font-mono text-slate-400">
                                    Args:{' '}
                                    {tool.parameters
                                      .map(
                                        (p) =>
                                          `${p.name}${p.required ? '*' : ''} (${p.type.toLowerCase()})`
                                      )
                                      .join(', ')}
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={isCallActive}
                                onClick={() =>
                                  setEditingToolDefId((prev) =>
                                    prev === tool.id ? null : tool.id
                                  )
                                }
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap disabled:opacity-40 ${
                                  isEditingDef
                                    ? 'border-[#2563EB] bg-blue-50 text-[#2563EB]'
                                    : 'border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                                }`}
                              >
                                <Pencil className="w-3 h-3" />
                                Edit Tool
                              </button>
                              <button
                                type="button"
                                disabled={isCallActive}
                                onClick={() => {
                                  const next = editingWebhookToolId === tool.id ? null : tool.id;
                                  setEditingWebhookToolId(next);
                                  if (next && tool.webhook?.authEnvVar) {
                                    void checkEnvVarStatus(tool.webhook.authEnvVar);
                                  }
                                }}
                                className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap disabled:opacity-40 ${
                                  isEditingApi
                                    ? 'border-[#2563EB] bg-blue-50 text-[#2563EB]'
                                    : 'border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                                }`}
                              >
                                {tool.webhook?.url ? 'Edit API' : 'Connect API'}
                              </button>
                              {tool.webhook?.url && (
                                <button
                                  type="button"
                                  disabled={isTesting}
                                  onClick={() => handleTestToolWebhook(tool)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-blue-200 bg-blue-50 text-[#2563EB] hover:bg-blue-100 disabled:opacity-50 transition-colors whitespace-nowrap"
                                >
                                  {isTesting && <Loader2 className="w-3 h-3 animate-spin" />}
                                  Test API
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isCallActive}
                                onClick={() => handleRemoveTool(tool.id)}
                                aria-label={`Remove ${tool.name}`}
                                className="p-1.5 rounded text-slate-400 hover:text-[#DC2626] hover:bg-red-50 disabled:opacity-40 transition-colors shrink-0"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          {isEditingDef && (
                            <div className="ml-7 p-3.5 bg-[#F8F9FA] border border-slate-200 rounded-lg space-y-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-semibold text-slate-700">
                                  Edit Description &amp; Parameters ({tool.name})
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setEditingToolDefId(null)}
                                  className="text-[11px] font-medium text-slate-500 hover:text-slate-900"
                                >
                                  Done
                                </button>
                              </div>

                              <div className="space-y-1">
                                <label className="block text-[11px] font-medium text-slate-600">
                                  Tool Description &amp; Allowed Options (sent to AI)
                                </label>
                                <textarea
                                  rows={5}
                                  maxLength={1800}
                                  value={tool.description}
                                  onChange={(e) =>
                                    handleUpdateToolDef(tool.id, { description: e.target.value })
                                  }
                                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB] resize-y"
                                />
                                <p className="text-[11px] text-slate-400">
                                  {tool.description.length}/1800 characters — click &ldquo;Save Agent&rdquo; in the top bar after editing.
                                </p>
                              </div>

                              <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                  <span className="text-[11px] font-medium text-slate-600">
                                    Parameters ({tool.parameters.length})
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleUpdateToolDef(tool.id, {
                                        parameters: [
                                          ...tool.parameters,
                                          {
                                            name: '',
                                            type: 'STRING',
                                            description: '',
                                            required: false,
                                          },
                                        ],
                                      })
                                    }
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2563EB] hover:text-[#1D4ED8]"
                                  >
                                    <Plus className="w-3 h-3" />
                                    Add parameter
                                  </button>
                                </div>

                                <div className="space-y-2">
                                  {tool.parameters.map((param, pIdx) => (
                                    <div
                                      key={pIdx}
                                      className="grid grid-cols-12 gap-2 items-start bg-white border border-slate-200 rounded-md p-2"
                                    >
                                      <input
                                        type="text"
                                        placeholder="name"
                                        value={param.name}
                                        onChange={(e) => {
                                          const next = [...tool.parameters];
                                          next[pIdx] = {
                                            ...param,
                                            name: e.target.value.replace(/[^a-zA-Z0-9_]/g, ''),
                                          };
                                          handleUpdateToolDef(tool.id, { parameters: next });
                                        }}
                                        className="col-span-3 px-2 py-1 text-[11px] font-mono border border-slate-200 rounded"
                                      />
                                      <select
                                        value={param.type}
                                        onChange={(e) => {
                                          const next = [...tool.parameters];
                                          next[pIdx] = {
                                            ...param,
                                            type: e.target.value as ToolParameter['type'],
                                          };
                                          handleUpdateToolDef(tool.id, { parameters: next });
                                        }}
                                        className="col-span-2 px-1.5 py-1 text-[11px] border border-slate-200 rounded bg-white"
                                      >
                                        <option value="STRING">STRING</option>
                                        <option value="NUMBER">NUMBER</option>
                                        <option value="BOOLEAN">BOOLEAN</option>
                                      </select>
                                      <input
                                        type="text"
                                        maxLength={600}
                                        placeholder="Allowed values / description"
                                        value={param.description}
                                        onChange={(e) => {
                                          const next = [...tool.parameters];
                                          next[pIdx] = { ...param, description: e.target.value };
                                          handleUpdateToolDef(tool.id, { parameters: next });
                                        }}
                                        className="col-span-5 px-2 py-1 text-[11px] border border-slate-200 rounded"
                                      />
                                      <div className="col-span-2 flex items-center justify-end gap-1.5 pt-1">
                                        <label
                                          className="inline-flex items-center gap-1 text-[10px] text-slate-600 cursor-pointer"
                                          title="Required"
                                        >
                                          <input
                                            type="checkbox"
                                            checked={param.required}
                                            onChange={(e) => {
                                              const next = [...tool.parameters];
                                              next[pIdx] = { ...param, required: e.target.checked };
                                              handleUpdateToolDef(tool.id, { parameters: next });
                                            }}
                                            className="rounded border-slate-300 text-[#2563EB]"
                                          />
                                          Req
                                        </label>
                                        <button
                                          type="button"
                                          aria-label={`Remove parameter ${param.name || pIdx + 1}`}
                                          onClick={() =>
                                            handleUpdateToolDef(tool.id, {
                                              parameters: tool.parameters.filter(
                                                (_, i) => i !== pIdx
                                              ),
                                            })
                                          }
                                          className="p-0.5 text-slate-400 hover:text-[#DC2626]"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </div>
                          )}

                          {isEditingApi && (
                            <div className="ml-7 p-3.5 bg-[#F8F9FA] border border-slate-200 rounded-lg space-y-3">
                              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                                <div className="sm:col-span-3 space-y-1">
                                  <label className="block text-[11px] font-medium text-slate-600">
                                    Method
                                  </label>
                                  <select
                                    value={tool.webhook?.method ?? 'POST'}
                                    onChange={(e) =>
                                      handleUpdateToolWebhook(tool.id, {
                                        url: tool.webhook?.url ?? '',
                                        method: e.target.value as ToolWebhookMethod,
                                        bodyFormat: tool.webhook?.bodyFormat,
                                        authHeaderName: tool.webhook?.authHeaderName,
                                        authBodyField: tool.webhook?.authBodyField,
                                        authEnvVar: tool.webhook?.authEnvVar,
                                        timeoutMs: tool.webhook?.timeoutMs ?? 5000,
                                      })
                                    }
                                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                                  >
                                    <option value="POST">POST</option>
                                    <option value="GET">GET</option>
                                  </select>
                                </div>
                                <div className="sm:col-span-3 space-y-1">
                                  <label className="block text-[11px] font-medium text-slate-600">
                                    Body Format
                                  </label>
                                  <select
                                    value={tool.webhook?.bodyFormat ?? 'json'}
                                    disabled={(tool.webhook?.method ?? 'POST') === 'GET'}
                                    onChange={(e) =>
                                      tool.webhook?.url &&
                                      handleUpdateToolWebhook(tool.id, {
                                        ...tool.webhook,
                                        bodyFormat: e.target.value as ToolWebhookBodyFormat,
                                      })
                                    }
                                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md disabled:opacity-50"
                                  >
                                    <option value="json">JSON</option>
                                    <option value="form">Form URL-Encoded</option>
                                  </select>
                                </div>
                                <div className="sm:col-span-6 space-y-1">
                                  <label className="block text-[11px] font-medium text-slate-600">
                                    HTTPS Endpoint URL
                                  </label>
                                  <input
                                    type="url"
                                    value={tool.webhook?.url ?? ''}
                                    onChange={(e) =>
                                      handleUpdateToolWebhook(
                                        tool.id,
                                        e.target.value.trim()
                                          ? {
                                              url: e.target.value,
                                              method: tool.webhook?.method ?? 'POST',
                                              bodyFormat: tool.webhook?.bodyFormat,
                                              authHeaderName: tool.webhook?.authHeaderName,
                                              authBodyField: tool.webhook?.authBodyField,
                                              authEnvVar: tool.webhook?.authEnvVar,
                                              timeoutMs: tool.webhook?.timeoutMs ?? 5000,
                                            }
                                          : undefined
                                      )
                                    }
                                    placeholder="https://padmashree.com/api/customer_lookup/"
                                    className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#2563EB]"
                                  />
                                </div>
                              </div>
                              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                                <div className="sm:col-span-3 space-y-1">
                                  <label className="block text-[11px] font-medium text-slate-600">
                                    Auth Header (optional)
                                  </label>
                                  <input
                                    type="text"
                                    value={tool.webhook?.authHeaderName ?? ''}
                                    onChange={(e) =>
                                      tool.webhook?.url &&
                                      handleUpdateToolWebhook(tool.id, {
                                        ...tool.webhook,
                                        authHeaderName: e.target.value || undefined,
                                      })
                                    }
                                    placeholder="X-API-Key"
                                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                                  />
                                </div>
                                <div className="sm:col-span-3 space-y-1">
                                  <label className="block text-[11px] font-medium text-slate-600">
                                    Auth Body Field
                                  </label>
                                  <input
                                    type="text"
                                    value={tool.webhook?.authBodyField ?? ''}
                                    onChange={(e) =>
                                      tool.webhook?.url &&
                                      handleUpdateToolWebhook(tool.id, {
                                        ...tool.webhook,
                                        authBodyField:
                                          e.target.value.replace(/[^A-Za-z0-9_]/g, '') || undefined,
                                      })
                                    }
                                    placeholder="key"
                                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                                  />
                                </div>
                                <div className="sm:col-span-4 space-y-1">
                                  <label className="block text-[11px] font-medium text-slate-600">
                                    Server .env Var Name
                                  </label>
                                  <input
                                    type="text"
                                    value={tool.webhook?.authEnvVar ?? ''}
                                    onChange={(e) =>
                                      tool.webhook?.url &&
                                      handleUpdateToolWebhook(tool.id, {
                                        ...tool.webhook,
                                        authEnvVar: e.target.value.toUpperCase() || undefined,
                                      })
                                    }
                                    placeholder="EXT_API_PADMASHREE_CRM_KEY"
                                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                                  />
                                </div>
                                <div className="sm:col-span-2 space-y-1">
                                  <label className="block text-[11px] font-medium text-slate-600">
                                    Timeout (ms)
                                  </label>
                                  <input
                                    type="number"
                                    min={1000}
                                    max={8000}
                                    step={500}
                                    value={tool.webhook?.timeoutMs ?? 5000}
                                    onChange={(e) =>
                                      tool.webhook?.url &&
                                      handleUpdateToolWebhook(tool.id, {
                                        ...tool.webhook,
                                        timeoutMs: Number(e.target.value) || 5000,
                                      })
                                    }
                                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                                  />
                                </div>
                              </div>
                              {envVarKey && (
                                <div
                                  className={`p-2.5 rounded-md border text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                                    envStatus?.configured
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                      : 'bg-amber-50 border-amber-200 text-amber-900'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    {envStatus?.checking ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                    ) : envStatus?.configured ? (
                                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    ) : (
                                      <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                    )}
                                    <span>
                                      {envStatus?.checking
                                        ? `Checking ${envVarKey}…`
                                        : envStatus?.configured
                                        ? `${envVarKey} is configured on the server.`
                                        : envStatus?.error
                                        ? envStatus.error
                                        : `${envVarKey} is not set yet. Add it in Settings → Secrets (AI Studio) or /opt/cadence/.env on your VPS, then restart cadence.`}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {!envStatus?.configured && !envStatus?.checking && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void copySnippet(
                                            `env-${tool.id}`,
                                            `${envVarKey}=YOUR_NEW_RANDOM_KEY`
                                          )
                                        }
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-300 bg-white text-amber-900 hover:bg-amber-100"
                                      >
                                        {copiedKey === `env-${tool.id}` ? (
                                          <Check className="w-3 h-3" />
                                        ) : (
                                          <Copy className="w-3 h-3" />
                                        )}
                                        {copiedKey === `env-${tool.id}` ? 'Copied' : 'Copy .env line'}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={envStatus?.checking}
                                      onClick={() => void checkEnvVarStatus(envVarKey)}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                                    >
                                      <RefreshCw className="w-3 h-3" />
                                      Check status
                                    </button>
                                  </div>
                                </div>
                              )}
                              <p className="text-[11px] text-slate-500">
                                For security, secret keys stay strictly in your server&apos;s <span className="font-mono">.env</span> / <span className="font-medium">Settings → Secrets</span> — never enter raw API keys in the dashboard or AI prompt.
                              </p>
                            </div>
                          )}

                          {testOutcome && (
                            <div
                              className={`ml-7 p-3 rounded-lg border text-xs space-y-1.5 ${
                                testOutcome.ok
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                  : 'bg-red-50 border-red-200 text-red-900'
                              }`}
                            >
                              <div className="font-medium flex items-center justify-between gap-2">
                                <span className="flex items-center gap-1.5">
                                  {testOutcome.ok ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                  ) : (
                                    <AlertCircle className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
                                  )}
                                  <span>{testOutcome.message}</span>
                                </span>
                                {testOutcome.preview && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void copySnippet(`preview-${tool.id}`, testOutcome.preview!)
                                    }
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-black/10 bg-white/80 text-[11px] font-medium text-slate-700 hover:bg-white shrink-0"
                                  >
                                    {copiedKey === `preview-${tool.id}` ? (
                                      <Check className="w-3 h-3" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                    {copiedKey === `preview-${tool.id}` ? 'Copied' : 'Copy JSON'}
                                  </button>
                                )}
                              </div>
                              {testOutcome.preview && (
                                <pre className="p-2 rounded bg-white/80 border border-black/5 text-[11px] font-mono overflow-x-auto max-h-36">
                                  {testOutcome.preview}
                                </pre>
                              )}
                              {!testOutcome.ok &&
                                envVarKey &&
                                testOutcome.message.includes(envVarKey) && (
                                  <div className="pt-1 flex flex-wrap items-center gap-2 text-[11px]">
                                    <span className="font-mono bg-white/80 px-2 py-0.5 rounded border border-red-200">
                                      {envVarKey}=&lt;your-new-random-key&gt;
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void copySnippet(
                                          `err-env-${tool.id}`,
                                          `${envVarKey}=YOUR_NEW_RANDOM_KEY`
                                        )
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-red-200 bg-white text-red-900 hover:bg-red-100"
                                    >
                                      {copiedKey === `err-env-${tool.id}` ? (
                                        <Check className="w-3 h-3" />
                                      ) : (
                                        <Copy className="w-3 h-3" />
                                      )}
                                      {copiedKey === `err-env-${tool.id}` ? 'Copied' : 'Copy line'}
                                    </button>
                                  </div>
                                )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Preset Tool Library */}
              {availablePresetTools.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">
                      Ready-to-Use Tool Templates
                    </h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Attach simulated business actions to test realistic end-to-end voice workflows immediately.
                    </p>
                  </div>

                  <div className="divide-y divide-slate-100 border-t border-slate-100">
                    {availablePresetTools.map((preset) => (
                      <div
                        key={preset.name}
                        className="py-3 flex items-center justify-between gap-4"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-mono font-medium text-slate-900">
                            {preset.name}
                          </div>
                          <div className="text-xs text-slate-500 truncate mt-0.5">
                            {preset.description}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isCallActive}
                          onClick={() => handleAddPresetTool(preset)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40 whitespace-nowrap shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Attach
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {/* TAB 4: KNOWLEDGE BASE */}
          {activeTab === 'knowledge' && (
            <AgentKnowledgeTab
              agent={agent}
              isCallActive={isCallActive}
              onUpdateKnowledgeNotes={(notes) => updateField('knowledgeNotes', notes)}
            />
          )}

          {/* TAB 5: AGENT-SPECIFIC AUTOMATIONS */}
          {activeTab === 'automations' && (
            <AgentAutomationsTab
              agent={agent}
              isCallActive={isCallActive}
              latestCapturedLead={latestCapturedLead}
              latestCompletedCall={latestCompletedCall}
              onDismissLeadEvent={onDismissLeadEvent}
              onDismissCallEvent={onDismissCallEvent}
              onLeadsMutated={onLeadsMutated}
            />
          )}

          {/* Utility footer actions */}
          <div className="pt-2 pb-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isCallActive}
                onClick={onDuplicate}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
              >
                <Copy className="w-3.5 h-3.5" />
                Duplicate Agent
              </button>

              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Export JSON
              </button>
            </div>

            {canDelete && (
              <div className="flex items-center gap-2">
                {confirmingDelete ? (
                  <>
                    <span className="text-xs text-slate-600">
                      Delete {agent.name}?
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmingDelete(false);
                        onDelete();
                      }}
                      className="px-3 py-1.5 text-xs font-medium rounded-md bg-[#DC2626] text-white hover:bg-[#B91C1C] whitespace-nowrap shrink-0"
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingDelete(false)}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={isCallActive}
                    onClick={() => setConfirmingDelete(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg text-slate-500 hover:text-[#DC2626] hover:bg-red-50 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Agent
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
