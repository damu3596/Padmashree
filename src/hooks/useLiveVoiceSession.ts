import { useCallback, useEffect, useRef, useState } from 'react';
import {
  base64Int16ToFloat32,
  downsampleTo16kHz,
  float32ToInt16Base64,
} from '../lib/audio';
import { getGoogleSheetsAccessToken } from '../lib/googleSheetsAuth';
import { EMPTY_TOKEN_USAGE } from '../lib/pricing';
import {
  CallSessionRecord,
  CustomerLead,
  TokenUsage,
  TranscriptEntry,
  VoiceAgent,
} from '../types/agent';

export type CallConnectionState =
  | 'idle'
  | 'connecting'
  | 'live'
  | 'error';

export type AgentActivityState =
  | 'standby'
  | 'listening'
  | 'thinking'
  | 'speaking';

interface UseLiveVoiceSessionOptions {
  onSessionComplete?: (record: CallSessionRecord) => void;
  onLeadCaptured?: (lead: CustomerLead) => void;
}

export function useLiveVoiceSession({
  onSessionComplete,
  onLeadCaptured,
}: UseLiveVoiceSessionOptions = {}) {
  const [connectionState, setConnectionState] =
    useState<CallConnectionState>('idle');
  const [activityState, setActivityState] =
    useState<AgentActivityState>('standby');
  const [isMuted, setIsMuted] = useState(false);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [liveUsage, setLiveUsage] = useState<TokenUsage>(EMPTY_TOKEN_USAGE);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const inputAnalyserRef = useRef<AnalyserNode | null>(null);
  const outputAnalyserRef = useRef<AnalyserNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const isMutedRef = useRef<boolean>(false);
  const activeAgentRef = useRef<VoiceAgent | null>(null);
  const activeCallModeRef = useRef<'inbound' | 'outbound'>('inbound');
  const serverCallIdRef = useRef<string | null>(null);
  const sessionStartRef = useRef<number | null>(null);
  const transcriptRef = useRef<TranscriptEntry[]>([]);
  const liveUsageRef = useRef<TokenUsage>(EMPTY_TOKEN_USAGE);
  const currentTurnRoleRef = useRef<'user' | 'agent' | null>(null);
  const onSessionCompleteRef = useRef(onSessionComplete);
  const onLeadCapturedRef = useRef(onLeadCaptured);

  useEffect(() => {
    onSessionCompleteRef.current = onSessionComplete;
  }, [onSessionComplete]);

  useEffect(() => {
    onLeadCapturedRef.current = onLeadCaptured;
  }, [onLeadCaptured]);

  useEffect(() => {
    transcriptRef.current = transcript;
  }, [transcript]);

  // Call duration timer
  useEffect(() => {
    if (connectionState !== 'live') return;
    const interval = window.setInterval(() => {
      if (sessionStartRef.current) {
        setDurationSeconds(
          Math.max(0, Math.floor((Date.now() - sessionStartRef.current) / 1000))
        );
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [connectionState]);

  const stopQueuedOutputAudio = useCallback(() => {
    for (const source of activeSourcesRef.current) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // already stopped
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
  }, []);

  const appendTranscriptFragment = useCallback(
    (role: 'user' | 'agent', fragment: string) => {
      if (!fragment) return;
      const now = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      setTranscript((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.role === role && currentTurnRoleRef.current === role) {
          const updated = [...prev];
          updated[updated.length - 1] = {
            ...last,
            text: `${last.text}${fragment}`,
          };
          return updated;
        }
        currentTurnRoleRef.current = role;
        return [
          ...prev,
          {
            id: `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            role,
            text: fragment.trimStart(),
            timestamp: now,
          },
        ];
      });
    },
    []
  );

  const appendToolEntry = useCallback(
    (name: string, args: Record<string, unknown>, result: Record<string, unknown>) => {
      currentTurnRoleRef.current = null;
      const now = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setTranscript((prev) => [
        ...prev,
        {
          id: `tool-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: 'tool',
          text: `Executed ${name}`,
          timestamp: now,
          toolName: name,
          toolArgs: args,
          toolResult: result,
        },
      ]);
    },
    []
  );

  const playPcmChunk = useCallback((base64Data: string) => {
    const outCtx = outputAudioCtxRef.current;
    if (!outCtx) return;

    if (outCtx.state === 'suspended') {
      void outCtx.resume().catch(() => undefined);
    }

    const float32 = base64Int16ToFloat32(base64Data);
    if (float32.length === 0) return;

    const buffer = outCtx.createBuffer(1, float32.length, 24000);
    buffer.copyToChannel(float32, 0);

    const source = outCtx.createBufferSource();
    source.buffer = buffer;

    if (outputAnalyserRef.current) {
      source.connect(outputAnalyserRef.current);
      outputAnalyserRef.current.connect(outCtx.destination);
    } else {
      source.connect(outCtx.destination);
    }

    const now = outCtx.currentTime;
    const startTime = Math.max(now + 0.01, nextStartTimeRef.current);
    nextStartTimeRef.current = startTime + buffer.duration;

    activeSourcesRef.current.add(source);
    setActivityState('speaking');

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        setActivityState((curr) => (curr === 'speaking' ? 'listening' : curr));
      }
    };

    source.start(startTime);
  }, []);

  const cleanupResources = useCallback(
    (saveHistory: boolean) => {
      stopQueuedOutputAudio();

      if (processorRef.current) {
        processorRef.current.onaudioprocess = null;
        try {
          processorRef.current.disconnect();
        } catch {
          // ignore
        }
        processorRef.current = null;
      }

      if (mediaStreamRef.current) {
        for (const track of mediaStreamRef.current.getTracks()) {
          track.stop();
        }
        mediaStreamRef.current = null;
      }

      if (inputAudioCtxRef.current) {
        void inputAudioCtxRef.current.close().catch(() => undefined);
        inputAudioCtxRef.current = null;
      }

      if (outputAudioCtxRef.current) {
        void outputAudioCtxRef.current.close().catch(() => undefined);
        outputAudioCtxRef.current = null;
      }

      inputAnalyserRef.current = null;
      outputAnalyserRef.current = null;

      if (wsRef.current) {
        try {
          if (wsRef.current.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({ type: 'stop' }));
          }
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }

      if (
        saveHistory &&
        activeAgentRef.current &&
        sessionStartRef.current &&
        (transcriptRef.current.length > 0 ||
          Date.now() - sessionStartRef.current > 3000)
      ) {
        const agent = activeAgentRef.current;
        const entries = transcriptRef.current;
        const duration = Math.max(
          1,
          Math.floor((Date.now() - sessionStartRef.current) / 1000)
        );
        const turnCount = entries.filter((e) => e.role !== 'tool').length;
        const toolCallCount = entries.filter((e) => e.role === 'tool').length;

        onSessionCompleteRef.current?.({
          id: serverCallIdRef.current || `call_${Date.now()}`,
          channel: 'web',
          direction: activeCallModeRef.current,
          from: 'Browser Mic',
          to: agent.name,
          agentId: agent.id,
          agentName: agent.name,
          voice: agent.voice,
          model: agent.model,
          startedAt: new Date(sessionStartRef.current).toISOString(),
          endedAt: new Date().toISOString(),
          durationSeconds: duration,
          turnCount,
          toolCallCount,
          usage: { ...liveUsageRef.current },
          hasRecording: true,
          audioUrl: serverCallIdRef.current
            ? `/api/calls/${encodeURIComponent(serverCallIdRef.current)}/audio`
            : null,
          overviewStatus: 'pending',
          transcript: entries,
        });
      }

      serverCallIdRef.current = null;
      sessionStartRef.current = null;
      currentTurnRoleRef.current = null;
      setIsMuted(false);
      isMutedRef.current = false;
      setActivityState('standby');
    },
    [stopQueuedOutputAudio]
  );

  const startCall = useCallback(
    async (agent: VoiceAgent, callMode: 'inbound' | 'outbound' = 'inbound') => {
      cleanupResources(false);
      setErrorMessage(null);
      setTranscript([]);
      transcriptRef.current = [];
      setLiveUsage(EMPTY_TOKEN_USAGE);
      liveUsageRef.current = EMPTY_TOKEN_USAGE;
      setDurationSeconds(0);
      setConnectionState('connecting');
      setActivityState('standby');
      activeAgentRef.current = agent;
      activeCallModeRef.current = callMode;
      serverCallIdRef.current = null;

      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error(
            'Microphone access is not supported in this browser context.'
          );
        }

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        mediaStreamRef.current = stream;

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;

        const inputCtx = new AudioCtx({ sampleRate: 16000 });
        const outputCtx = new AudioCtx({ sampleRate: 24000 });
        // Resume immediately inside the user click gesture so autoplay policy never silences or stalls greetings
        void inputCtx.resume().catch(() => undefined);
        void outputCtx.resume().catch(() => undefined);
        inputAudioCtxRef.current = inputCtx;
        outputAudioCtxRef.current = outputCtx;

        const inAnalyser = inputCtx.createAnalyser();
        inAnalyser.fftSize = 256;
        inAnalyser.smoothingTimeConstant = 0.8;
        inputAnalyserRef.current = inAnalyser;

        const outAnalyser = outputCtx.createAnalyser();
        outAnalyser.fftSize = 256;
        outAnalyser.smoothingTimeConstant = 0.8;
        outputAnalyserRef.current = outAnalyser;

        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${protocol}//${window.location.host}/ws/live`);
        wsRef.current = ws;

        ws.onopen = () => {
          const googleAccessToken = getGoogleSheetsAccessToken();
          ws.send(
            JSON.stringify({
              type: 'start',
              agent,
              callMode,
              ...(googleAccessToken ? { googleAccessToken } : {}),
            })
          );
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data);

            if (msg.type === 'ready') {
              if (typeof msg.callId === 'string' && msg.callId) {
                serverCallIdRef.current = msg.callId;
              }
              sessionStartRef.current = Date.now();
              setConnectionState('live');
              setActivityState('listening');

              // Wire microphone capture stream once Gemini Live is ready
              const source = inputCtx.createMediaStreamSource(stream);
              const processor = inputCtx.createScriptProcessor(4096, 1, 1);
              processorRef.current = processor;

              // Silent gain node keeps processor active without playing mic back to speakers
              const silentGain = inputCtx.createGain();
              silentGain.gain.value = 0;

              source.connect(inAnalyser);
              inAnalyser.connect(processor);
              processor.connect(silentGain);
              silentGain.connect(inputCtx.destination);

              processor.onaudioprocess = (audioEvent) => {
                if (
                  isMutedRef.current ||
                  !wsRef.current ||
                  wsRef.current.readyState !== WebSocket.OPEN
                ) {
                  return;
                }
                const rawChannel = audioEvent.inputBuffer.getChannelData(0);
                const resampled = downsampleTo16kHz(
                  rawChannel,
                  inputCtx.sampleRate
                );
                const base64Pcm = float32ToInt16Base64(resampled);
                wsRef.current.send(
                  JSON.stringify({ type: 'audio', data: base64Pcm })
                );
              };
              return;
            }

            if (msg.type === 'audio' && typeof msg.data === 'string') {
              playPcmChunk(msg.data);
              return;
            }

            if (msg.type === 'input_transcript' && typeof msg.text === 'string') {
              appendTranscriptFragment('user', msg.text);
              return;
            }

            if (msg.type === 'output_transcript' && typeof msg.text === 'string') {
              appendTranscriptFragment('agent', msg.text);
              return;
            }

            if (msg.type === 'interrupted') {
              stopQueuedOutputAudio();
              currentTurnRoleRef.current = null;
              setActivityState('listening');
              return;
            }

            if (msg.type === 'turn_complete') {
              currentTurnRoleRef.current = null;
              const outCtx = outputAudioCtxRef.current;
              if (activeSourcesRef.current.size === 0 || (outCtx && outCtx.state === 'suspended')) {
                setActivityState('listening');
              }
              return;
            }

            if (msg.type === 'interaction_status') {
              if (msg.status === 'in_progress' && activeSourcesRef.current.size === 0) {
                setActivityState('thinking');
              } else if (msg.status === 'idle' && activeSourcesRef.current.size === 0) {
                setActivityState('listening');
              }
              return;
            }

            if (msg.type === 'usage' && msg.usage && typeof msg.usage === 'object') {
              const incoming = msg.usage as TokenUsage;
              liveUsageRef.current = incoming;
              setLiveUsage(incoming);
              return;
            }

            if (msg.type === 'end_call') {
              const delayMs =
                typeof msg.delayMs === 'number' && Number.isFinite(msg.delayMs)
                  ? Math.max(300, Math.min(5000, msg.delayMs))
                  : 1500;
              const startedWait = Date.now();
              const checkDrainAndHangup = () => {
                const outCtx = outputAudioCtxRef.current;
                const audioDrained =
                  activeSourcesRef.current.size === 0 ||
                  !outCtx ||
                  outCtx.state === 'suspended';
                if (audioDrained || Date.now() - startedWait >= 12000) {
                  setTimeout(() => {
                    if (wsRef.current) {
                      cleanupResources(true);
                      setConnectionState('idle');
                      setActivityState('standby');
                    }
                  }, delayMs);
                  return;
                }
                setTimeout(checkDrainAndHangup, 150);
              };
              checkDrainAndHangup();
              return;
            }

            if (msg.type === 'tool_call') {
              appendToolEntry(
                String(msg.name ?? 'tool'),
                (msg.args ?? {}) as Record<string, unknown>,
                (msg.result ?? {}) as Record<string, unknown>
              );
              return;
            }

            if (msg.type === 'lead_captured' && msg.lead && typeof msg.lead === 'object') {
              onLeadCapturedRef.current?.(msg.lead as CustomerLead);
              return;
            }

            if (msg.type === 'error') {
              setErrorMessage(
                String(msg.message ?? 'Voice session failed to connect.')
              );
              setConnectionState('error');
              cleanupResources(true);
              return;
            }

            if (msg.type === 'closed') {
              setConnectionState((curr) => (curr === 'error' ? 'error' : 'idle'));
              cleanupResources(true);
            }
          } catch {
            // ignore malformed frame
          }
        };

        ws.onerror = () => {
          setErrorMessage(
            'Unable to establish live audio stream with the server.'
          );
          setConnectionState('error');
          cleanupResources(false);
        };

        ws.onclose = () => {
          setConnectionState((curr) => (curr === 'error' ? 'error' : 'idle'));
          cleanupResources(true);
        };
      } catch (err) {
        const message =
          err instanceof Error
            ? err.name === 'NotAllowedError'
              ? 'Microphone permission was denied. Please allow microphone access in your browser to start a voice call.'
              : err.message
            : 'Could not start voice call.';
        setErrorMessage(message);
        setConnectionState('error');
        cleanupResources(false);
      }
    },
    [
      appendToolEntry,
      appendTranscriptFragment,
      cleanupResources,
      playPcmChunk,
      stopQueuedOutputAudio,
    ]
  );

  const endCall = useCallback(() => {
    setConnectionState('idle');
    cleanupResources(true);
  }, [cleanupResources]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      isMutedRef.current = next;
      return next;
    });
  }, []);

  const sendTextMessage = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (
        !trimmed ||
        !wsRef.current ||
        wsRef.current.readyState !== WebSocket.OPEN
      ) {
        return;
      }
      currentTurnRoleRef.current = null;
      appendTranscriptFragment('user', trimmed);
      currentTurnRoleRef.current = null;
      wsRef.current.send(JSON.stringify({ type: 'text', text: trimmed }));
    },
    [appendTranscriptFragment]
  );

  useEffect(() => {
    return () => {
      cleanupResources(false);
    };
  }, [cleanupResources]);

  return {
    connectionState,
    activityState,
    isMuted,
    durationSeconds,
    transcript,
    liveUsage,
    errorMessage,
    inputAnalyserRef,
    outputAnalyserRef,
    startCall,
    endCall,
    toggleMute,
    sendTextMessage,
    clearTranscript: () => {
      setTranscript([]);
      setLiveUsage(EMPTY_TOKEN_USAGE);
      liveUsageRef.current = EMPTY_TOKEN_USAGE;
    },
  };
}
