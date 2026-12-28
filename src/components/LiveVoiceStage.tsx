import { FormEvent, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Send,
  Trash2,
  Wrench,
} from 'lucide-react';
import type { RefObject } from 'react';
import type {
  AgentActivityState,
  CallConnectionState,
} from '../hooks/useLiveVoiceSession';
import {
  calculateCallCost,
  formatInr,
  formatTokens,
  formatUsd,
} from '../lib/pricing';
import {
  CallSessionRecord,
  PricingConfig,
  TokenUsage,
  TranscriptEntry,
  VoiceAgent,
} from '../types/agent';
import { StructuredRecordView } from './CustomerCrmDetails';
import { AgentAvatar } from './AgentAvatar';
import { VoiceVisualizer } from './VoiceVisualizer';

interface LiveVoiceStageProps {
  agent: VoiceAgent;
  connectionState: CallConnectionState;
  activityState: AgentActivityState;
  isMuted: boolean;
  durationSeconds: number;
  liveUsage: TokenUsage;
  pricing: PricingConfig;
  transcript: TranscriptEntry[];
  errorMessage: string | null;
  lastRecordedCall?: CallSessionRecord | null;
  inputAnalyserRef: RefObject<AnalyserNode | null>;
  outputAnalyserRef: RefObject<AnalyserNode | null>;
  onStartCall: (callMode: 'inbound' | 'outbound') => void;
  onEndCall: () => void;
  onToggleMute: () => void;
  onSendText: (text: string) => void;
  onClearTranscript: () => void;
  onOpenRecording?: (callId: string) => void;
}

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getActivityLabel(
  connectionState: CallConnectionState,
  activityState: AgentActivityState,
  isMuted: boolean
): string {
  if (connectionState === 'connecting') return 'Connecting audio session...';
  if (connectionState === 'error') return 'Connection unavailable';
  if (connectionState !== 'live') return 'Ready for voice test';
  if (activityState === 'speaking') return 'Agent speaking';
  if (activityState === 'thinking') return 'Reasoning & running tools';
  if (isMuted) return 'Microphone muted';
  return 'Listening to microphone';
}

export function LiveVoiceStage({
  agent,
  connectionState,
  activityState,
  isMuted,
  durationSeconds,
  liveUsage,
  pricing,
  transcript,
  errorMessage,
  lastRecordedCall,
  inputAnalyserRef,
  outputAnalyserRef,
  onStartCall,
  onEndCall,
  onToggleMute,
  onSendText,
  onClearTranscript,
  onOpenRecording,
}: LiveVoiceStageProps) {
  const [textInput, setTextInput] = useState('');
  const [callMode, setCallMode] = useState<'inbound' | 'outbound'>('inbound');
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcript]);

  const isLive = connectionState === 'live';
  const isConnecting = connectionState === 'connecting';
  const hasOutboundGreeting = Boolean(agent.outboundGreeting?.trim());
  const liveCost = calculateCallCost(liveUsage, durationSeconds, 'web', pricing);

  const handleSubmitText = (e: FormEvent) => {
    e.preventDefault();
    if (!textInput.trim() || !isLive) return;
    onSendText(textInput);
    setTextInput('');
  };

  return (
    <section
      aria-label="Live Voice Test Stage"
      className="flex flex-col h-full bg-white border-l border-slate-200"
    >
      {/* Agent identity & real session status */}
      <div className="p-6 border-b border-slate-200 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <AgentAvatar
              name={agent.name}
              avatarUrl={agent.avatarUrl}
              size="lg"
            />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 truncate">
                {agent.name}
              </h2>
              <p className="text-xs text-slate-500 truncate mt-0.5">
                {agent.role || 'Custom Voice Agent'}
              </p>
              <div className="flex items-center gap-2 text-xs text-slate-500 mt-1.5">
                {isLive && (
                  <span
                    className="w-2 h-2 rounded-full bg-[#16A34A] shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span className={isLive ? 'text-[#16A34A] font-medium' : ''}>
                  {getActivityLabel(connectionState, activityState, isMuted)}
                </span>
                {isLive && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-500">Recording</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="text-right shrink-0">
            <div className="text-sm font-mono tabular-nums font-medium text-slate-900">
              {formatDuration(durationSeconds)}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {agent.voice} · 24 kHz
            </div>
          </div>
        </div>

        {/* Real-time Web Audio visualizer */}
        <VoiceVisualizer
          connectionState={connectionState}
          activityState={activityState}
          isMuted={isMuted}
          inputAnalyserRef={inputAnalyserRef}
          outputAnalyserRef={outputAnalyserRef}
        />

        {/* Real-time token consumption and INR charge readout */}
        <div className="grid grid-cols-2 divide-x divide-slate-200 border border-slate-200 rounded-lg bg-[#F8F9FA]">
          <div className="px-3.5 py-2.5 min-w-0">
            <div className="text-[11px] font-medium text-slate-500">
              Tokens Consumed
            </div>
            <div className="text-sm font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
              {formatTokens(liveUsage.totalTokens)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 truncate mt-0.5">
              In {formatTokens(liveUsage.totalInputTokens)} · Out{' '}
              {formatTokens(liveUsage.totalOutputTokens)}
            </div>
          </div>
          <div className="px-3.5 py-2.5 min-w-0 text-right">
            <div className="text-[11px] font-medium text-slate-500">
              Est. Call Charge
            </div>
            <div className="text-sm font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
              {formatInr(liveCost.totalCostInr)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500 truncate mt-0.5">
              {formatUsd(liveCost.aiCostUsd)} · ₹{pricing.usdToInr}/$
            </div>
          </div>
        </div>

        {/* Inbound / Outbound test greeting toggle */}
        {hasOutboundGreeting && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-slate-500">Test Call Flow</span>
            <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
              <button
                type="button"
                disabled={isLive || isConnecting}
                onClick={() => setCallMode('inbound')}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                  callMode === 'inbound'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Inbound
              </button>
              <button
                type="button"
                disabled={isLive || isConnecting}
                onClick={() => setCallMode('outbound')}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                  callMode === 'outbound'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Outbound Sales
              </button>
            </div>
          </div>
        )}

        {/* Primary call controls */}
        <div className="flex items-center gap-3">
          {!isLive && !isConnecting ? (
            <button
              type="button"
              onClick={() => onStartCall(hasOutboundGreeting ? callMode : 'inbound')}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-[#2563EB] text-white hover:bg-[#1D4ED8] transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
            >
              <Phone className="w-4 h-4 shrink-0" />
              Start Voice Call
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onToggleMute}
                disabled={isConnecting}
                className={`flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
                  isMuted
                    ? 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {isMuted ? (
                  <>
                    <MicOff className="w-4 h-4 shrink-0" />
                    Unmute
                  </>
                ) : (
                  <>
                    <Mic className="w-4 h-4 shrink-0" />
                    Mute
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={onEndCall}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-[#DC2626] text-white hover:bg-[#B91C1C] transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#DC2626]"
              >
                {isConnecting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    Cancel Connection
                  </>
                ) : (
                  <>
                    <PhoneOff className="w-4 h-4 shrink-0" />
                    End Call
                  </>
                )}
              </button>
            </>
          )}
        </div>

        {/* Real error message banner (no fake fallback) */}
        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800"
          >
            <AlertCircle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
            <p className="leading-relaxed">{errorMessage}</p>
          </div>
        )}
      </div>

      {/* Live transcript header */}
      <div className="px-6 py-3 border-b border-slate-200 flex items-center justify-between bg-[#F8F9FA]">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <span className="font-medium text-slate-900">Live Transcript</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            {transcript.length} {transcript.length === 1 ? 'event' : 'events'}
          </span>
        </div>
        {transcript.length > 0 && !isLive && (
          <button
            type="button"
            onClick={onClearTranscript}
            className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
        )}
      </div>

      {/* Direct access to saved WAV recording, transcript & AI overview */}
      {!isLive && !isConnecting && lastRecordedCall && onOpenRecording && (
        <div className="px-6 py-3 border-b border-slate-200 bg-white flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-900 truncate">
              {lastRecordedCall.overview?.headline || 'Latest call recorded'}
            </div>
            <div className="text-[11px] text-slate-500 truncate mt-0.5">
              {lastRecordedCall.hasRecording ? 'WAV audio saved' : 'Transcript saved'} ·{' '}
              {lastRecordedCall.overviewStatus === 'ready'
                ? 'AI overview ready'
                : lastRecordedCall.overviewStatus === 'pending'
                ? 'Generating AI overview...'
                : 'Ready to inspect'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenRecording(lastRecordedCall.id)}
            className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-[#F8F9FA] text-slate-900 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            View Recording
          </button>
        </div>
      )}

      {/* Transcript stream */}
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4 min-h-0">
        {transcript.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-8 px-4">
            <p className="text-sm font-medium text-slate-900">
              {isLive
                ? 'Call connected — speak naturally into your microphone'
                : `Test ${agent.name} in a live voice conversation`}
            </p>
            <p className="text-xs text-slate-500 mt-1.5 max-w-xs leading-relaxed">
              {isLive
                ? 'You can interrupt at any time. Spoken words and live tool calls will appear here.'
                : 'Start a call to hear the greeting, test interruptions, and watch tool calls execute in real time.'}
            </p>
          </div>
        ) : (
          transcript.map((entry) => {
            if (entry.role === 'tool') {
              return (
                <div
                  key={entry.id}
                  className="p-3.5 rounded-lg bg-[#F8F9FA] border border-slate-200 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-1.5 font-medium text-slate-900 font-mono">
                      <Wrench className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                      {entry.toolName}
                    </span>
                    <span className="font-mono tabular-nums text-slate-400">
                      {entry.timestamp}
                    </span>
                  </div>
                  {entry.toolArgs && Object.keys(entry.toolArgs).length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        Parameters
                      </div>
                      <StructuredRecordView data={entry.toolArgs} compact />
                    </div>
                  )}
                  {entry.toolResult && (
                    <div className="space-y-1 pt-1 border-t border-slate-200/80">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        Response
                      </div>
                      <StructuredRecordView data={entry.toolResult} compact />
                    </div>
                  )}
                </div>
              );
            }

            const isUser = entry.role === 'user';
            return (
              <div key={entry.id} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span
                    className={`font-medium ${
                      isUser ? 'text-slate-900' : 'text-[#2563EB]'
                    }`}
                  >
                    {isUser ? 'You' : agent.name}
                  </span>
                  <span className="font-mono tabular-nums text-slate-400">
                    {entry.timestamp}
                  </span>
                </div>
                <p
                  className={`text-sm leading-relaxed rounded-lg px-3.5 py-2.5 ${
                    isUser
                      ? 'bg-[#F8F9FA] text-slate-800 border border-slate-200'
                      : 'bg-white text-slate-900 border border-slate-200'
                  }`}
                >
                  {entry.text}
                </p>
              </div>
            );
          })
        )}
        <div ref={transcriptEndRef} />
      </div>

      {/* Text fallback input during active voice call */}
      <form
        onSubmit={handleSubmitText}
        className="p-4 border-t border-slate-200 bg-white flex items-center gap-2"
      >
        <input
          type="text"
          value={textInput}
          onChange={(e) => setTextInput(e.target.value)}
          disabled={!isLive}
          placeholder={
            isLive
              ? 'Type a message to inject mid-call...'
              : 'Start a voice call to talk or send text'
          }
          className="flex-1 px-3 py-2 text-sm bg-[#F8F9FA] border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 disabled:opacity-60 focus:outline-none focus:border-[#2563EB] focus:bg-white transition-colors"
        />
        <button
          type="submit"
          disabled={!isLive || !textInput.trim()}
          aria-label="Send message to live agent"
          className="p-2.5 rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </section>
  );
}
