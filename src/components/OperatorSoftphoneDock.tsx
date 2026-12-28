import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Ear,
  Headphones,
  Mic,
  MicOff,
  PhoneOff,
  UserSearch,
  Volume2,
  X,
} from 'lucide-react';
import type {
  CallControlMode,
  LiveCallerCrmInfo,
  TranscriptEntry,
} from '../types/agent';
import { CustomerCrmDetails } from './CustomerCrmDetails';

export type SoftphoneSessionMode = 'monitor' | 'takeover';

interface OperatorSoftphoneDockProps {
  callId: string;
  initialMode: SoftphoneSessionMode;
  operatorName: string;
  authToken?: string | null;
  initialCallerPhone: string;
  initialCallerName?: string | null;
  initialAgentName: string;
  initialReason?: string | null;
  initialDepartment?: string | null;
  liveCrmInfo?: LiveCallerCrmInfo | null;
  onRequireAuth?: () => void;
  onClose: () => void;
}

type DockState = 'connecting' | 'monitoring' | 'live' | 'returned' | 'ended' | 'error';

const MONITOR_TAG_CALLER = 0x01;
const MONITOR_TAG_AGENT = 0x02;

function downsampleFloatToInt16(
  floatSamples: Float32Array,
  fromRate: number,
  toRate: number
): Int16Array<ArrayBuffer> {
  if (fromRate === toRate) {
    const out = new Int16Array(floatSamples.length);
    for (let i = 0; i < floatSamples.length; i++) {
      const s = Math.max(-1, Math.min(1, floatSamples[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.floor(floatSamples.length / ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(floatSamples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) {
      sum += floatSamples[j];
    }
    const avg = Math.max(-1, Math.min(1, sum / (end - start)));
    out[i] = avg < 0 ? avg * 0x8000 : avg * 0x7fff;
  }
  return out;
}

function calcRmsLevel(int16: Int16Array): number {
  if (int16.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < int16.length; i++) {
    const norm = int16[i] / 32768;
    sumSq += norm * norm;
  }
  return Math.min(100, Math.round(Math.sqrt(sumSq / int16.length) * 280));
}

function formatTimer(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function OperatorSoftphoneDock({
  callId,
  initialMode,
  operatorName,
  authToken,
  initialCallerPhone,
  initialCallerName,
  initialAgentName,
  initialReason,
  initialDepartment,
  liveCrmInfo,
  onRequireAuth,
  onClose,
}: OperatorSoftphoneDockProps) {
  const [dockState, setDockState] = useState<DockState>('connecting');
  const [statusMessage, setStatusMessage] = useState<string>(
    initialMode === 'monitor'
      ? 'Joining call in silent listen-in mode...'
      : 'Connecting to live call...'
  );
  const [micError, setMicError] = useState<string | null>(null);
  const [inlineNotice, setInlineNotice] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [hearCaller, setHearCaller] = useState(true);
  const [hearAgent, setHearAgent] = useState(true);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [callerLevel, setCallerLevel] = useState(0);
  const [agentLevel, setAgentLevel] = useState(0);
  const [callerPhone, setCallerPhone] = useState(initialCallerPhone);
  const [callerName, setCallerName] = useState<string | null>(initialCallerName ?? null);
  const [agentName, setAgentName] = useState(initialAgentName);
  const [remoteOperatorName, setRemoteOperatorName] = useState<string | null>(null);
  const [remoteControlMode, setRemoteControlMode] = useState<CallControlMode>('ai');
  const [reason, setReason] = useState<string | null>(initialReason ?? null);
  const [department, setDepartment] = useState<string | null>(initialDepartment ?? null);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [confirmHangup, setConfirmHangup] = useState(false);
  const [rightPane, setRightPane] = useState<'customer' | 'transcript'>(() =>
    liveCrmInfo || (initialCallerPhone || '').replace(/\D/g, '').length >= 10
      ? 'customer'
      : 'transcript'
  );
  const [fetchedCrm, setFetchedCrm] = useState<LiveCallerCrmInfo | null>(null);
  const [quotationsData, setQuotationsData] = useState<unknown>(null);
  const [crmLoading, setCrmLoading] = useState(false);
  const [crmError, setCrmError] = useState<string | null>(null);

  const effectiveCrm = liveCrmInfo ?? fetchedCrm ?? null;
  const mobile10 = (() => {
    const d = (callerPhone || effectiveCrm?.mobile || '').replace(/\D/g, '');
    return d.length >= 10 ? d.slice(-10) : '';
  })();

  const fetchCustomerCrm = useCallback(async () => {
    if (!mobile10) return;
    setCrmLoading(true);
    setCrmError(null);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    try {
      const [crmRes, quoteRes] = await Promise.all([
        fetch('/api/padmashree/customer-lookup', {
          method: 'POST',
          headers,
          body: JSON.stringify({ mobile: mobile10 }),
        }),
        fetch('/api/padmashree/quotations', {
          method: 'POST',
          headers,
          body: JSON.stringify({ mobile: mobile10 }),
        }).catch(() => null),
      ]);
      if (crmRes.status === 401) {
        onRequireAuth?.();
        setCrmError('Sign in required to load customer details.');
        return;
      }
      const crmPayload = (await crmRes.json().catch(() => null)) as {
        crmInfo?: LiveCallerCrmInfo | null;
        error?: string;
      } | null;
      if (quoteRes && quoteRes.ok) {
        const qp = (await quoteRes.json().catch(() => null)) as { data?: unknown } | null;
        setQuotationsData(qp?.data ?? qp);
      }
      if (!crmRes.ok) {
        setCrmError(crmPayload?.error || 'Could not load customer details.');
        return;
      }
      if (crmPayload?.crmInfo) {
        setFetchedCrm(crmPayload.crmInfo);
        if (crmPayload.crmInfo.name) setCallerName(crmPayload.crmInfo.name);
      }
    } catch {
      setCrmError('Network error while loading customer details.');
    } finally {
      setCrmLoading(false);
    }
  }, [authToken, mobile10, onRequireAuth]);

  useEffect(() => {
    if (liveCrmInfo?.name) {
      setCallerName(liveCrmInfo.name);
    }
  }, [liveCrmInfo?.name]);

  useEffect(() => {
    if (rightPane === 'customer' && mobile10 && !effectiveCrm && !crmLoading && !crmError) {
      void fetchCustomerCrm();
    }
  }, [rightPane, mobile10, effectiveCrm, crmLoading, crmError, fetchCustomerCrm]);

  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const callerCursorRef = useRef(0);
  const agentCursorRef = useRef(0);
  const mutedRef = useRef(false);
  const hearCallerRef = useRef(true);
  const hearAgentRef = useRef(true);
  const dockStateRef = useRef<DockState>('connecting');
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const levelDecayRef = useRef<number | null>(null);

  mutedRef.current = muted;
  hearCallerRef.current = hearCaller;
  hearAgentRef.current = hearAgent;
  dockStateRef.current = dockState;

  const stopMicCapture = useCallback(() => {
    try {
      processorRef.current?.disconnect();
    } catch {
      // ignore
    }
    processorRef.current = null;
    try {
      sourceNodeRef.current?.disconnect();
    } catch {
      // ignore
    }
    sourceNodeRef.current = null;
    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) {
        track.stop();
      }
      micStreamRef.current = null;
    }
    setMicLevel(0);
  }, []);

  const stopMedia = useCallback(() => {
    stopMicCapture();
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    callerCursorRef.current = 0;
    agentCursorRef.current = 0;
    setCallerLevel(0);
    setAgentLevel(0);
  }, [stopMicCapture]);

  const ensureAudioContext = useCallback(async () => {
    if (!audioCtxRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtxRef.current = new AudioCtx();
    }
    if (audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  const playPcm16kTrack = useCallback((buffer: ArrayBuffer, track: 'caller' | 'agent') => {
    const ctx = audioCtxRef.current;
    if (!ctx || buffer.byteLength < 2) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const evenBytes = buffer.byteLength - (buffer.byteLength % 2);
    if (evenBytes < 2) return;
    const int16 = new Int16Array(buffer, 0, evenBytes / 2);
    const level = calcRmsLevel(int16);
    if (track === 'caller') {
      setCallerLevel(level);
      if (!hearCallerRef.current && dockStateRef.current === 'monitoring') return;
    } else {
      setAgentLevel(level);
      if (!hearAgentRef.current && dockStateRef.current === 'monitoring') return;
    }

    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }

    const audioBuffer = ctx.createBuffer(1, float32.length, 16000);
    audioBuffer.copyToChannel(float32, 0);

    const node = ctx.createBufferSource();
    node.buffer = audioBuffer;
    node.connect(ctx.destination);

    const cursorRef = track === 'caller' ? callerCursorRef : agentCursorRef;
    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, cursorRef.current);
    const cappedStart = startAt > now + 0.45 ? now + 0.02 : startAt;
    node.start(cappedStart);
    cursorRef.current = cappedStart + audioBuffer.duration;
  }, []);

  const startMicCapture = useCallback(
    async (ws: WebSocket) => {
      try {
        const ctx = await ensureAudioContext();
        if (!navigator.mediaDevices?.getUserMedia) {
          setMicError(
            'Microphone requires HTTPS (or localhost). You can still hear audio and read the live transcript — enable HTTPS on your VPS domain to speak.'
          );
          return;
        }
        if (micStreamRef.current) return;

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        micStreamRef.current = stream;

        const source = ctx.createMediaStreamSource(stream);
        sourceNodeRef.current = source;

        const processor = ctx.createScriptProcessor(2048, 1, 1);
        processorRef.current = processor;

        processor.onaudioprocess = (event) => {
          if (ws.readyState !== WebSocket.OPEN) return;
          if (dockStateRef.current !== 'live') return;
          const input = event.inputBuffer.getChannelData(0);
          const pcm16 = downsampleFloatToInt16(input, ctx.sampleRate, 16000);
          if (mutedRef.current) {
            setMicLevel(0);
            return;
          }
          setMicLevel(calcRmsLevel(pcm16));
          ws.send(pcm16.buffer);
        };

        const silentGain = ctx.createGain();
        silentGain.gain.value = 0;
        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(ctx.destination);
        setMicError(null);
      } catch (err) {
        setMicError(
          err instanceof Error
            ? `Mic unavailable: ${err.message}. Check browser mic permission (HTTPS required on VPS).`
            : 'Unable to access microphone. Check browser permissions.'
        );
      }
    },
    [ensureAudioContext]
  );

  useEffect(() => {
    let active = true;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws/operator`);
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;

    ws.onopen = () => {
      if (!active) return;
      ws.send(
        JSON.stringify({
          action: initialMode === 'monitor' ? 'monitor' : 'takeover',
          callId,
          operatorName: operatorName.trim() || 'Staff Operator',
          token: authToken || undefined,
        })
      );
    };

    ws.onmessage = (event) => {
      if (!active) return;
      if (event.data instanceof ArrayBuffer) {
        if (dockStateRef.current === 'monitoring') {
          if (event.data.byteLength <= 1) return;
          const bytes = new Uint8Array(event.data);
          const tag = bytes[0];
          const pcmSlice = event.data.slice(1);
          if (tag === MONITOR_TAG_CALLER) {
            playPcm16kTrack(pcmSlice, 'caller');
          } else if (tag === MONITOR_TAG_AGENT) {
            playPcm16kTrack(pcmSlice, 'agent');
          }
        } else {
          playPcm16kTrack(event.data, 'caller');
        }
        return;
      }

      try {
        const msg = JSON.parse(String(event.data)) as {
          type?: string;
          code?: string;
          message?: string;
          callerPhone?: string;
          callerName?: string | null;
          agentName?: string;
          operatorName?: string | null;
          controlMode?: CallControlMode;
          transferDepartment?: string | null;
          transferReason?: string | null;
          transcript?: TranscriptEntry[];
          entry?: TranscriptEntry;
          muted?: boolean;
        };

        if (msg.type === 'monitor_confirmed') {
          setDockState('monitoring');
          setInlineNotice(null);
          setStatusMessage('Listening silently — neither caller nor AI can hear you.');
          if (msg.callerPhone) setCallerPhone(msg.callerPhone);
          if (msg.callerName !== undefined) setCallerName(msg.callerName);
          if (msg.agentName) setAgentName(msg.agentName);
          if (msg.operatorName !== undefined) setRemoteOperatorName(msg.operatorName);
          if (msg.controlMode) setRemoteControlMode(msg.controlMode);
          if (msg.transferDepartment !== undefined) setDepartment(msg.transferDepartment);
          if (msg.transferReason !== undefined) setReason(msg.transferReason);
          if (Array.isArray(msg.transcript)) setTranscript(msg.transcript);
          void ensureAudioContext();
        } else if (msg.type === 'takeover_confirmed') {
          setDockState('live');
          setInlineNotice(null);
          setRemoteControlMode('human');
          setRemoteOperatorName(msg.operatorName ?? operatorName);
          setStatusMessage('You are live with the caller — AI is paused.');
          if (msg.callerPhone) setCallerPhone(msg.callerPhone);
          if (msg.callerName !== undefined) setCallerName(msg.callerName);
          if (msg.agentName) setAgentName(msg.agentName);
          if (msg.transferDepartment !== undefined) setDepartment(msg.transferDepartment);
          if (msg.transferReason !== undefined) setReason(msg.transferReason);
          if (Array.isArray(msg.transcript)) setTranscript(msg.transcript);
          void startMicCapture(ws);
        } else if (msg.type === 'mode_changed') {
          if (msg.controlMode) setRemoteControlMode(msg.controlMode);
          if (msg.operatorName !== undefined) setRemoteOperatorName(msg.operatorName);
        } else if (msg.type === 'transcript_entry' && msg.entry) {
          const incoming = msg.entry;
          setTranscript((prev) => {
            const idx = prev.findIndex((item) => item.id === incoming.id);
            if (idx >= 0) {
              const copy = [...prev];
              copy[idx] = incoming;
              return copy;
            }
            return [...prev.slice(-79), incoming];
          });
        } else if (msg.type === 'mute_updated') {
          setMuted(Boolean(msg.muted));
        } else if (msg.type === 'returned_to_ai') {
          stopMicCapture();
          setDockState('returned');
          setRemoteControlMode('ai');
          setRemoteOperatorName(null);
          setStatusMessage(`Call handed back to ${agentName}.`);
        } else if (msg.type === 'call_ended') {
          stopMedia();
          setDockState('ended');
          setStatusMessage('The call has ended and the recording is saved.');
        } else if (msg.type === 'operator_error') {
          if (msg.code === 'AUTH_REQUIRED' || msg.code === 'AUTH_INVALID') {
            onRequireAuth?.();
          }
          // If operator tried to barge in while monitoring and another operator owns the call, keep monitoring
          if (dockStateRef.current === 'monitoring' && msg.code !== 'AUTH_REQUIRED' && msg.code !== 'AUTH_INVALID') {
            setInlineNotice(msg.message || 'Unable to barge into this call right now.');
            return;
          }
          stopMedia();
          setDockState('error');
          setStatusMessage(msg.message || 'Unable to connect to this call.');
        }
      } catch {
        // ignore malformed control message
      }
    };

    ws.onclose = () => {
      if (!active) return;
      stopMedia();
      setDockState((prev) =>
        prev === 'live' || prev === 'monitoring' || prev === 'connecting' ? 'ended' : prev
      );
    };

    ws.onerror = () => {
      if (!active) return;
      setDockState('error');
      setStatusMessage('WebSocket connection error while joining call.');
    };

    return () => {
      active = false;
      stopMedia();
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
      wsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callId, initialMode]);

  useEffect(() => {
    if (dockState !== 'live' && dockState !== 'monitoring') return;
    const t = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [dockState]);

  useEffect(() => {
    levelDecayRef.current = window.setInterval(() => {
      setCallerLevel((v) => (v > 4 ? Math.max(0, v - 14) : 0));
      setAgentLevel((v) => (v > 4 ? Math.max(0, v - 14) : 0));
    }, 120);
    return () => {
      if (levelDecayRef.current !== null) window.clearInterval(levelDecayRef.current);
    };
  }, []);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [transcript.length]);

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ action: 'mute', callId, muted: next }));
    }
  };

  const handleBargeIn = () => {
    setInlineNotice(null);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          action: 'takeover',
          callId,
          operatorName: operatorName.trim() || 'Staff Operator',
          token: authToken || undefined,
        })
      );
    }
  };

  const handleHandBack = () => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ action: 'handback', callId }));
    } else {
      onClose();
    }
  };

  const handleHangUp = () => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ action: 'hangup', callId }));
    }
    setConfirmHangup(false);
  };

  const isMonitoring = dockState === 'monitoring';
  const anotherHumanOwnsCall = isMonitoring && remoteControlMode === 'human';

  return (
    <section
      aria-label="Live operator softphone console"
      className={`bg-white border-2 rounded-lg overflow-hidden shadow-sm ${
        isMonitoring ? 'border-slate-700' : 'border-[#2563EB]'
      }`}
    >
      <div
        className={`px-6 py-3.5 border-b flex flex-wrap items-center justify-between gap-3 ${
          isMonitoring ? 'bg-slate-50 border-slate-200' : 'bg-blue-50/70 border-blue-100'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-9 h-9 rounded-full text-white flex items-center justify-center shrink-0 ${
              isMonitoring ? 'bg-slate-800' : 'bg-[#2563EB]'
            }`}
          >
            {isMonitoring ? <Ear className="w-4 h-4" /> : <Headphones className="w-4 h-4" />}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
              <span>
                {callerName ? `${callerName} (${callerPhone})` : callerPhone || 'Live Caller'}
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-full ${
                  dockState === 'live'
                    ? 'bg-emerald-100 text-emerald-800'
                    : dockState === 'monitoring'
                    ? 'bg-slate-200 text-slate-800'
                    : dockState === 'error'
                    ? 'bg-red-100 text-red-800'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {(dockState === 'live' || dockState === 'monitoring') && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full animate-pulse ${
                      dockState === 'live' ? 'bg-emerald-600' : 'bg-slate-700'
                    }`}
                  />
                )}
                {dockState === 'live'
                  ? 'Live with you'
                  : dockState === 'monitoring'
                  ? 'Silent Listen-In'
                  : dockState === 'connecting'
                  ? 'Joining...'
                  : dockState === 'returned'
                  ? 'Returned to AI'
                  : dockState === 'ended'
                  ? 'Call ended'
                  : 'Error'}
              </span>
            </div>
            <p className="text-xs text-slate-600 truncate mt-0.5">
              {department ? `${department} · ` : ''}
              {isMonitoring && anotherHumanOwnsCall
                ? `Currently handled by ${remoteOperatorName || 'Staff'} · listening silently`
                : reason || statusMessage}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <span className="text-sm font-mono tabular-nums font-semibold text-slate-900">
            {formatTimer(elapsedSec)}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close softphone console"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-white/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Audio controls & level meters */}
        <div className="lg:col-span-5 space-y-4">
          {micError && !isMonitoring && (
            <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{micError}</span>
            </div>
          )}

          {inlineNotice && (
            <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{inlineNotice}</span>
            </div>
          )}

          <div className="space-y-3 bg-[#F8F9FA] border border-slate-200 rounded-md p-3.5">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5 text-[#16A34A]" />
                  Caller Audio
                </span>
                <div className="flex items-center gap-2">
                  {isMonitoring && (
                    <button
                      type="button"
                      onClick={() => setHearCaller((v) => !v)}
                      className="text-[10px] font-medium underline text-slate-500 hover:text-slate-900"
                    >
                      {hearCaller ? 'Mute' : 'Unmute'}
                    </button>
                  )}
                  <span className="font-mono text-slate-400">{callerLevel}%</span>
                </div>
              </div>
              <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-100 ${
                    hearCaller || !isMonitoring ? 'bg-[#16A34A]' : 'bg-slate-400'
                  }`}
                  style={{ width: `${callerLevel}%` }}
                />
              </div>
            </div>

            {isMonitoring ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <Bot className="w-3.5 h-3.5 text-[#2563EB]" />
                    {remoteControlMode === 'human'
                      ? `${remoteOperatorName || 'Operator'} Audio`
                      : `${agentName} (AI) Audio`}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setHearAgent((v) => !v)}
                      className="text-[10px] font-medium underline text-slate-500 hover:text-slate-900"
                    >
                      {hearAgent ? 'Mute' : 'Unmute'}
                    </button>
                    <span className="font-mono text-slate-400">{agentLevel}%</span>
                  </div>
                </div>
                <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-100 ${
                      hearAgent ? 'bg-[#2563EB]' : 'bg-slate-400'
                    }`}
                    style={{ width: `${agentLevel}%` }}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    {muted ? (
                      <MicOff className="w-3.5 h-3.5 text-[#DC2626]" />
                    ) : (
                      <Mic className="w-3.5 h-3.5 text-[#2563EB]" />
                    )}
                    Your Mic ({muted ? 'Muted' : 'Live'})
                  </span>
                  <span className="font-mono text-slate-400">{micLevel}%</span>
                </div>
                <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-100 ${
                      muted ? 'bg-slate-400' : 'bg-[#2563EB]'
                    }`}
                    style={{ width: `${micLevel}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {dockState === 'monitoring' ? (
            <div className="space-y-2">
              <button
                type="button"
                onClick={handleBargeIn}
                disabled={anotherHumanOwnsCall}
                title={
                  anotherHumanOwnsCall
                    ? `Call is currently owned by ${remoteOperatorName || 'another operator'}`
                    : 'Pause the AI and start speaking live with the caller'
                }
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md bg-[#2563EB] text-white hover:bg-[#1D4ED8] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                <Headphones className="w-3.5 h-3.5" />
                {anotherHumanOwnsCall
                  ? `Owned by ${remoteOperatorName || 'Staff'}`
                  : 'Barge In & Take Over'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-full px-3 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              >
                Stop Listening
              </button>
            </div>
          ) : dockState === 'live' ? (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleToggleMute}
                  className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border transition-colors ${
                    muted
                      ? 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                      : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  {muted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                  {muted ? 'Unmute Mic' : 'Mute Mic'}
                </button>
                <button
                  type="button"
                  onClick={handleHandBack}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-blue-200 bg-blue-50 text-[#2563EB] hover:bg-blue-100 transition-colors"
                >
                  <Bot className="w-3.5 h-3.5" />
                  Hand Back to AI
                </button>
              </div>

              {confirmHangup ? (
                <div className="flex items-center justify-between gap-2 p-2 rounded-md bg-red-50 border border-red-200">
                  <span className="text-xs text-red-900 font-medium">End this live call?</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirmHangup(false)}
                      className="px-2.5 py-1 text-xs rounded border border-slate-200 bg-white text-slate-700"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleHangUp}
                      className="px-2.5 py-1 text-xs font-medium rounded bg-[#DC2626] text-white hover:bg-red-700"
                    >
                      End Now
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmHangup(true)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md bg-[#DC2626] text-white hover:bg-red-700 transition-colors"
                >
                  <PhoneOff className="w-3.5 h-3.5" />
                  Hang Up Call
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="w-full px-3 py-2 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            >
              Close Console
            </button>
          )}
        </div>

        {/* Right: Customer CRM Dashboard & Live Transcript switcher */}
        <div className="lg:col-span-7 flex flex-col border border-slate-200 rounded-md overflow-hidden bg-[#F8F9FA]">
          <div className="px-3 py-2 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 p-0.5 rounded-md bg-slate-100 border border-slate-200">
              <button
                type="button"
                onClick={() => setRightPane('customer')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                  rightPane === 'customer'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserSearch className="w-3 h-3 text-[#2563EB]" />
                Customer Info
                {effectiveCrm?.status === 'hit' && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setRightPane('transcript')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                  rightPane === 'transcript'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Live Transcript ({transcript.length})
              </button>
            </div>
            <span className="text-[11px] font-mono text-slate-400">
              {rightPane === 'customer' ? mobile10 || 'No phone' : `${transcript.length} events`}
            </span>
          </div>

          {rightPane === 'customer' ? (
            <div className="p-3 max-h-72 overflow-y-auto space-y-2">
              {crmError && !effectiveCrm ? (
                <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 flex items-center justify-between gap-2">
                  <span>{crmError}</span>
                  {mobile10 && (
                    <button
                      type="button"
                      onClick={() => void fetchCustomerCrm()}
                      className="text-[11px] font-medium underline shrink-0"
                    >
                      Retry
                    </button>
                  )}
                </div>
              ) : (
                <CustomerCrmDetails
                  crmInfo={effectiveCrm}
                  quotationsData={quotationsData}
                  compact
                  loading={crmLoading}
                  onRefresh={mobile10 ? () => void fetchCustomerCrm() : undefined}
                />
              )}
            </div>
          ) : (
            <div className="p-3 space-y-2 max-h-72 overflow-y-auto text-xs">
              {transcript.length === 0 ? (
                <p className="text-slate-400 text-center py-6">
                  No transcript captured yet for this call.
                </p>
              ) : (
                transcript.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded px-2.5 py-1.5 ${
                      item.role === 'user'
                        ? 'bg-white border border-slate-200 text-slate-900'
                        : item.role === 'agent'
                        ? 'bg-blue-50 border border-blue-100 text-slate-900'
                        : 'bg-slate-100 text-slate-600 italic'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-0.5">
                      <span>
                        {item.role === 'user'
                          ? callerName || 'Caller'
                          : item.role === 'agent'
                          ? agentName
                          : 'System'}
                      </span>
                      <span className="font-mono font-normal">{item.timestamp}</span>
                    </div>
                    <p className="leading-relaxed whitespace-pre-wrap">{item.text}</p>
                  </div>
                ))
              )}
              <div ref={transcriptEndRef} />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
