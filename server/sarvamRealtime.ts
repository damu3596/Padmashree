import { WebSocket } from 'ws';
import type { GoogleGenAI, FunctionDeclaration, Type } from '@google/genai';
import type { CustomerLead, SarvamSpeaker, VoiceAgent } from '../src/types/agent';

const SARVAM_STT_WS_BASE = 'wss://api.sarvam.ai/speech-to-text-realtime/ws';
const SARVAM_TTS_WS_URL =
  'wss://api.sarvam.ai/text-to-speech/ws?model=bulbul:v3&send_completion_event=true';
const SARVAM_STT_MODEL = 'saaras:v4';
const SARVAM_LLM_MODEL = 'gemini-3.5-flash-lite';
const MAX_HISTORY_MESSAGES = 10;
const MAX_TOOL_ROUNDS = 4;
const LLM_ROUND_TIMEOUT_MS = 10_000;
const TTS_TURN_TIMEOUT_MS = 15_000;
const TTS_IDLE_AFTER_AUDIO_MS = 700;
const STT_VAD_THRESHOLD = '0.65';
const STT_SILENCE_DURATION_MS = '850';
const STT_MIN_SPEECH_DURATION_MS = '400';
const STT_PREFIX_PADDING_MS = '300';
const STT_SPEECH_END_FALLBACK_MS = 750;
const TTS_MIN_BUFFER_SIZE = 30;
const TTS_MAX_CHUNK_LENGTH = 120;

const HOLDING_PHRASE_REGEX =
  /கொஞ்சம்\s*இருங்க|ஒரு\s*(நிமிஷம்|நொடி)|இருங்க\s*(பாக்கு|பார்க்க|செக்|சொல்)|பாத்?து(ட்டு)?\s*(உங்களுக்கு\s*)?(சொல்றேன்|சொல்லுறேன்|தரேன்)|சரிபார்த்து(ட்டு)?\s*(உங்களுக்கு\s*)?(சொல்றேன்|சொல்லுறேன்)|செக்\s*பண்(ண|ற|ணிட்டு)|பார்த்துச்?\s*சொல்|உடனே\s*(பாத்து|பார்த்து|செக்)|one\s*moment|hold\s*on|let\s*me\s*check|checking\s*(now|that|the)|please\s*wait|just\s*a\s*(sec|second|moment)/i;

const NON_SPEECH_TAG_REGEX =
  /[\[\(<]\s*(?:noise|music|silence|static|cough|coughing|breath|breathing|sigh|applause|laughter|laugh|inaudible|unintelligible|blank_audio|background(?:\s+noise)?|snort|sneeze|throat\s*clearing|crosstalk|beep|ringing)\s*[\]\)>]/gi;

const STANDALONE_FILLER_REGEX =
  /^(?:ம்+|உம்+|அம்+|uh+|um+|ah+|hm+|hmm+|er+|mm+)$/iu;

export interface Pcm16kNoiseGateResult {
  buffer: Buffer;
  isSpeech: boolean;
  rms: number;
  durationMs: number;
}

export interface Pcm16kNoiseGate {
  process: (pcm16k: Buffer) => Pcm16kNoiseGateResult;
  reset: () => void;
}

/**
 * Lightweight zero-allocation-friendly telephony noise suppressor for 16 kHz PCM16:
 * 1) 2-stage 140 Hz high-pass filter cuts 50/60 Hz hum, fan/AC rumble, and mic thumps
 *    while preserving >85% of human vocal frequencies.
 * 2) Adaptive RMS noise gate with 20 ms sub-frames, dual-threshold onset (instant on
 *    strong speech, 2-frame confirm on soft onset), and 320 ms hangover so trailing
 *    syllables and phone-number digits are never clipped.
 * Always returns a Buffer of the exact same byte length (replacing rejected noise
 * frames with digital silence) so downstream STT/Live VAD clocks stay continuous.
 */
export function createPcm16kNoiseGate(): Pcm16kNoiseGate {
  const SAMPLE_RATE = 16000;
  const SUB_FRAME_SAMPLES = 320; // 20 ms
  const SUB_FRAME_MS = 20;
  const HANGOVER_MS = 320;
  const BASE_OPEN_RMS = 460;
  const BASE_INSTANT_OPEN_RMS = 700;
  const BASE_CLOSE_RMS = 300;
  const MIN_FLOOR_RMS = 120;
  const MAX_FLOOR_RMS = 750;
  // Cascaded 1st-order HPF at ~140 Hz (16 kHz sample rate): RC/(RC+dt)
  const rc = 1 / (2 * Math.PI * 140);
  const dt = 1 / SAMPLE_RATE;
  const alpha = rc / (rc + dt);

  let hp1PrevX = 0;
  let hp1PrevY = 0;
  let hp2PrevX = 0;
  let hp2PrevY = 0;
  let noiseFloorRms = 180;
  let hangoverMs = 0;
  let pendingLoudFrames = 0;
  let gateOpen = false;

  const processWindow = (
    src: Buffer,
    out: Buffer,
    byteStart: number,
    sampleCount: number,
    windowMs: number
  ): { isSpeech: boolean; rms: number } => {
    let sumSq = 0;
    let allZero = true;
    for (let i = 0; i < sampleCount; i++) {
      const x = src.readInt16LE(byteStart + i * 2);
      if (x !== 0) allZero = false;
      const y1 = alpha * (hp1PrevY + x - hp1PrevX);
      hp1PrevX = x;
      hp1PrevY = y1;
      const y2 = alpha * (hp2PrevY + y1 - hp2PrevX);
      hp2PrevX = y1;
      hp2PrevY = y2;
      const clamped = y2 > 32767 ? 32767 : y2 < -32768 ? -32768 : Math.round(y2);
      out.writeInt16LE(clamped, byteStart + i * 2);
      sumSq += clamped * clamped;
    }

    if (allZero) {
      pendingLoudFrames = 0;
      hangoverMs = Math.max(0, hangoverMs - windowMs);
      if (hangoverMs === 0) gateOpen = false;
      return { isSpeech: false, rms: 0 };
    }

    const rms = Math.sqrt(sumSq / Math.max(1, sampleCount));
    const openThreshold = Math.max(BASE_OPEN_RMS, noiseFloorRms * 2.8);
    const instantOpenThreshold = Math.max(BASE_INSTANT_OPEN_RMS, noiseFloorRms * 3.6);
    const closeThreshold = Math.max(BASE_CLOSE_RMS, noiseFloorRms * 2.0);

    let pass = false;
    if (rms >= instantOpenThreshold) {
      gateOpen = true;
      hangoverMs = HANGOVER_MS;
      pendingLoudFrames = 2;
      pass = true;
    } else if (rms >= openThreshold) {
      pendingLoudFrames += 1;
      if (gateOpen || pendingLoudFrames >= 2) {
        gateOpen = true;
        hangoverMs = HANGOVER_MS;
        pass = true;
      }
    } else if (gateOpen && rms >= closeThreshold) {
      hangoverMs = HANGOVER_MS;
      pendingLoudFrames = 2;
      pass = true;
    } else if (gateOpen && hangoverMs > 0) {
      hangoverMs = Math.max(0, hangoverMs - windowMs);
      pendingLoudFrames = 0;
      pass = true;
      if (hangoverMs === 0) {
        gateOpen = false;
      }
    } else {
      gateOpen = false;
      pendingLoudFrames = 0;
      pass = false;
      if (rms < noiseFloorRms) {
        noiseFloorRms = Math.max(MIN_FLOOR_RMS, noiseFloorRms * 0.85 + rms * 0.15);
      } else {
        noiseFloorRms = Math.min(MAX_FLOOR_RMS, noiseFloorRms * 0.985 + rms * 0.015);
      }
    }

    if (!pass) {
      out.fill(0, byteStart, byteStart + sampleCount * 2);
    }

    return { isSpeech: pass && rms >= closeThreshold, rms };
  };

  return {
    process(pcm16k: Buffer): Pcm16kNoiseGateResult {
      const alignedLen = pcm16k.length - (pcm16k.length % 2);
      if (alignedLen < 2) {
        return { buffer: Buffer.alloc(pcm16k.length), isSpeech: false, rms: 0, durationMs: 0 };
      }
      const out = Buffer.allocUnsafe(pcm16k.length);
      if (pcm16k.length > alignedLen) out[alignedLen] = 0;

      const totalSamples = alignedLen / 2;
      let anySpeech = false;
      let maxRms = 0;
      let sampleOffset = 0;
      while (sampleOffset < totalSamples) {
        const count = Math.min(SUB_FRAME_SAMPLES, totalSamples - sampleOffset);
        const windowMs = (count / SAMPLE_RATE) * 1000 || SUB_FRAME_MS;
        const res = processWindow(pcm16k, out, sampleOffset * 2, count, windowMs);
        if (res.isSpeech) anySpeech = true;
        if (res.rms > maxRms) maxRms = res.rms;
        sampleOffset += count;
      }

      return {
        buffer: out,
        isSpeech: anySpeech,
        rms: Math.round(maxRms),
        durationMs: (totalSamples / SAMPLE_RATE) * 1000,
      };
    },
    reset() {
      hp1PrevX = 0;
      hp1PrevY = 0;
      hp2PrevX = 0;
      hp2PrevY = 0;
      noiseFloorRms = 180;
      hangoverMs = 0;
      pendingLoudFrames = 0;
      gateOpen = false;
    },
  };
}

function sanitizeAndValidateUtterance(rawText: string, speechMs: number): string | null {
  const cleaned = rawText
    .replace(NON_SPEECH_TAG_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;

  // Strip outer punctuation/symbols for content checks while preserving original punctuation for LLM
  const content = cleaned.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').trim();
  if (!content) return null;

  const alphaNumMatches = content.match(/[\p{L}\p{N}]/gu) ?? [];
  const hasDigit = /\p{N}/u.test(content);

  // Drop lone non-digit stray letters or punctuation hallucinated from coughs/static
  if (alphaNumMatches.length === 0) return null;
  if (!hasDigit && alphaNumMatches.length < 2) return null;
  if (STANDALONE_FILLER_REGEX.test(content)) return null;

  // Drop very short transcripts that arrived without sustained speech energy
  if (alphaNumMatches.length < 4 && speechMs > 0 && speechMs < 140 && !hasDigit) {
    return null;
  }
  return cleaned;
}

export const SARVAM_DEFAULT_SPEAKER: SarvamSpeaker = 'priya';

export const ALLOWED_SARVAM_SPEAKERS: ReadonlySet<SarvamSpeaker> = new Set([
  'priya',
  'kavitha',
  'shruti',
  'ritu',
  'pooja',
  'roopa',
  'shubh',
  'gokul',
  'vijay',
  'mani',
]);

export const SARVAM_SPEAKER_PROFILES: Array<{
  id: SarvamSpeaker;
  label: string;
  gender: 'Female' | 'Male';
  note: string;
}> = [
  { id: 'priya', label: 'Priya', gender: 'Female', note: 'Warm conversational Indian voice' },
  { id: 'kavitha', label: 'Kavitha', gender: 'Female', note: 'Natural clear South Indian tone' },
  { id: 'shruti', label: 'Shruti', gender: 'Female', note: 'Polite customer-support voice' },
  { id: 'ritu', label: 'Ritu', gender: 'Female', note: 'Crisp reception & enquiry voice' },
  { id: 'pooja', label: 'Pooja', gender: 'Female', note: 'Soft friendly assistant voice' },
  { id: 'roopa', label: 'Roopa', gender: 'Female', note: 'Measured formal tone' },
  { id: 'gokul', label: 'Gokul', gender: 'Male', note: 'Natural South Indian male tone' },
  { id: 'vijay', label: 'Vijay', gender: 'Male', note: 'Clear sales & support voice' },
  { id: 'mani', label: 'Mani', gender: 'Male', note: 'Friendly everyday male voice' },
  { id: 'shubh', label: 'Shubh', gender: 'Male', note: 'Sarvam default balanced voice' },
];

export const SARVAM_ALLOWED_LANGUAGES: ReadonlySet<string> = new Set([
  'ta-IN',
  'en-IN',
  'hi-IN',
  'te-IN',
  'kn-IN',
  'ml-IN',
  'auto',
]);

export function isSarvamConfigured(): boolean {
  return Boolean(process.env.SARVAM_API_KEY?.trim());
}

export function normalizeSarvamSpeaker(raw: unknown): SarvamSpeaker {
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase() as SarvamSpeaker;
    if (ALLOWED_SARVAM_SPEAKERS.has(clean)) return clean;
  }
  return SARVAM_DEFAULT_SPEAKER;
}

export function normalizeSarvamLanguage(raw: unknown, tamilOnly: boolean): string {
  if (typeof raw === 'string') {
    const clean = raw.trim();
    if (SARVAM_ALLOWED_LANGUAGES.has(clean)) return clean;
  }
  return tamilOnly ? 'ta-IN' : 'auto';
}

export function normalizeSarvamPace(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 1.0;
  return Math.max(0.75, Math.min(1.4, Math.round(num * 20) / 20));
}

function resamplePcm16(input: Buffer, fromRate: number, toRate: number): Buffer {
  if (fromRate === toRate || input.length < 2) return input;
  const inSamples = Math.floor(input.length / 2);
  const ratio = fromRate / toRate;
  const outSamples = Math.max(1, Math.round(inputSamplesSafe(inSamples) / ratio));
  const out = Buffer.allocUnsafe(outSamples * 2);
  for (let i = 0; i < outSamples; i++) {
    const exact = i * ratio;
    const lo = Math.floor(exact);
    const hi = Math.min(lo + 1, inSamples - 1);
    const w = exact - lo;
    const s0 = input.readInt16LE(lo * 2);
    const s1 = input.readInt16LE(hi * 2);
    const val = Math.round(s0 * (1 - w) + s1 * w);
    out.writeInt16LE(Math.max(-32768, Math.min(32767, val)), i * 2);
  }
  return out;
}

function inputSamplesSafe(n: number): number {
  return n > 0 ? n : 1;
}

function stripWavHeaderIfPresent(buf: Buffer): Buffer {
  if (
    buf.length > 44 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    return buf.subarray(44);
  }
  return buf;
}

function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/[*_`#>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1200);
}

function convertDeclarationToInteractionTool(decl: FunctionDeclaration) {
  const properties: Record<string, { type: string; description?: string }> = {};
  const rawProps = (decl.parameters?.properties ?? {}) as Record<
    string,
    { type?: Type | string; description?: string }
  >;
  for (const [key, prop] of Object.entries(rawProps)) {
    const rawType = String(prop?.type ?? 'STRING').toLowerCase();
    const jsonType =
      rawType === 'number' || rawType === 'integer' || rawType === 'boolean' || rawType === 'array' || rawType === 'object'
        ? rawType
        : 'string';
    properties[key] = {
      type: jsonType,
      ...(prop?.description ? { description: prop.description } : {}),
    };
  }
  const hasProps = Object.keys(properties).length > 0;
  return {
    type: 'function' as const,
    name: decl.name ?? 'tool',
    description: decl.description ?? `Execute ${decl.name ?? 'tool'}`,
    parameters: {
      type: 'object' as const,
      properties: hasProps ? properties : { _unused: { type: 'string', description: 'Optional unused placeholder' } },
      ...(Array.isArray(decl.parameters?.required) && decl.parameters.required.length > 0
        ? { required: decl.parameters.required }
        : {}),
    },
  };
}

interface ConversationMessage {
  role: 'user' | 'assistant';
  text: string;
}

interface InteractionUsageLike {
  total_input_tokens?: number;
  total_output_tokens?: number;
  total_tokens?: number;
  input_tokens?: number;
  output_tokens?: number;
}

interface InteractionStepLike {
  type?: string;
  id?: string;
  name?: string;
  arguments?: Record<string, unknown>;
  content?: Array<{ type?: string; text?: string }>;
  [key: string]: unknown;
}

export interface SarvamRealtimeOptions {
  channel: 'web' | 'telecmi' | 'sip';
  callId: string;
  agent: VoiceAgent;
  systemInstruction: string;
  tamilOnly: boolean;
  functionDeclarations: FunctionDeclaration[];
  ai: GoogleGenAI;
  executeTool: (
    name: string,
    args: Record<string, unknown>
  ) => Promise<{
    result: Record<string, unknown>;
    compactResult: Record<string, unknown>;
    capturedLead: CustomerLead | null;
  }>;
  onInputTranscript: (text: string) => void;
  onOutputTranscript: (text: string) => void;
  onAudio24k: (pcm24k: Buffer) => void;
  onTurnComplete: () => void;
  onToolComplete: (
    id: string,
    name: string,
    args: Record<string, unknown>,
    result: Record<string, unknown>,
    capturedLead: CustomerLead | null
  ) => void;
  onUsage?: (usage: { inputTokens: number; outputTokens: number; totalTokens: number }) => void;
  onThinkingChange?: (thinking: boolean) => void;
  onError: (message: string) => void;
  onClose: (code?: number, reason?: string) => void;
}

export interface SarvamRealtimeSession {
  sendPcm16k: (pcm16k: Buffer) => void;
  speakGreeting: (text: string) => void;
  sendTextTurn: (text: string, opts?: { echoAsUserTranscript?: boolean }) => void;
  isSpeaking: () => boolean;
  close: () => void;
}

export async function createSarvamRealtimeSession(
  opts: SarvamRealtimeOptions
): Promise<SarvamRealtimeSession> {
  const apiKey = process.env.SARVAM_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('SARVAM_API_KEY is not configured on the server.');
  }

  const speaker = normalizeSarvamSpeaker(opts.agent.sarvamSpeaker);
  const languageCode = normalizeSarvamLanguage(opts.agent.sarvamLanguageCode, opts.tamilOnly);
  const ttsLanguageCode = languageCode === 'auto' ? (opts.tamilOnly ? 'ta-IN' : 'en-IN') : languageCode;
  const pace = normalizeSarvamPace(opts.agent.sarvamPace);
  const interactionTools = opts.functionDeclarations.map(convertDeclarationToInteractionTool);

  const log = (event: string, details?: Record<string, unknown>) => {
    const suffix = details
      ? Object.entries(details)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => `${k}=${String(v).replace(/[\r\n\t]+/g, ' ').slice(0, 120)}`)
          .join(' ')
      : '';
    console.log(`[VoiceDiag:sarvam:${opts.channel}] call=${opts.callId} event=${event}${suffix ? ` ${suffix}` : ''}`);
  };

  let closed = false;
  let sttWs: WebSocket | null = null;
  let ttsWs: WebSocket | null = null;
  let sttReady = false;
  let ttsReady = false;
  let sttReconnectCount = 0;
  let pendingPcmChunks: Buffer[] = [];
  let latestPartialTranscript = '';

  let speaking = false;
  let greetingInFlight = false;
  let turnBusy = false;
  let queuedUtterance: string | null = null;
  let ttsTurnResolve: (() => void) | null = null;
  let ttsTurnTimer: ReturnType<typeof setTimeout> | null = null;
  let ttsIdleTimer: ReturnType<typeof setTimeout> | null = null;
  let speechEndFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let lastVadEndAtMs = 0;
  let ttsFirstAudioLogged = false;
  let ttsTurnStartMs = 0;
  let ttsStreamEnded = true;
  let ttsGotAudioInTurn = false;
  let activeTurnStartMs = 0;
  let utteranceSpeechMs = 0;
  const noiseGate = createPcm16kNoiseGate();

  const history: ConversationMessage[] = [];
  const pushHistory = (role: 'user' | 'assistant', text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    history.push({ role, text: trimmed });
    if (history.length > MAX_HISTORY_MESSAGES) {
      history.splice(0, history.length - MAX_HISTORY_MESSAGES);
    }
  };

  const clearSpeechEndFallback = () => {
    if (speechEndFallbackTimer) {
      clearTimeout(speechEndFallbackTimer);
      speechEndFallbackTimer = null;
    }
  };

  const finishTtsTurn = () => {
    if (ttsTurnTimer) {
      clearTimeout(ttsTurnTimer);
      ttsTurnTimer = null;
    }
    if (ttsIdleTimer) {
      clearTimeout(ttsIdleTimer);
      ttsIdleTimer = null;
    }
    const resolve = ttsTurnResolve;
    ttsTurnResolve = null;
    speaking = false;
    greetingInFlight = false;
    ttsStreamEnded = true;
    ttsGotAudioInTurn = false;
    opts.onTurnComplete();
    if (resolve) resolve();
  };

  const armTtsIdleTimer = () => {
    if (!ttsTurnResolve || !ttsStreamEnded || !ttsGotAudioInTurn) return;
    if (ttsIdleTimer) clearTimeout(ttsIdleTimer);
    ttsIdleTimer = setTimeout(() => {
      log('tts_idle_complete', { idleMs: TTS_IDLE_AFTER_AUDIO_MS });
      finishTtsTurn();
    }, TTS_IDLE_AFTER_AUDIO_MS);
  };

  const connectTts = (): Promise<void> =>
    new Promise((resolve) => {
      if (closed) {
        resolve();
        return;
      }
      if (ttsWs && ttsWs.readyState === WebSocket.OPEN && ttsReady) {
        resolve();
        return;
      }
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      const socket = new WebSocket(SARVAM_TTS_WS_URL, {
        headers: {
          'Api-Subscription-Key': apiKey,
        },
      });
      ttsWs = socket;
      ttsReady = false;

      const openTimeout = setTimeout(() => {
        log('tts_open_timeout');
        done();
      }, 6000);

      socket.on('open', () => {
        clearTimeout(openTimeout);
        try {
          socket.send(
            JSON.stringify({
              type: 'config',
              data: {
                target_language_code: ttsLanguageCode,
                speaker,
                output_audio_codec: 'linear16',
                speech_sample_rate: 16000,
                pace,
                min_buffer_size: TTS_MIN_BUFFER_SIZE,
                max_chunk_length: TTS_MAX_CHUNK_LENGTH,
              },
            })
          );
          ttsReady = true;
          log('tts_open', {
            speaker,
            lang: ttsLanguageCode,
            pace,
            minBuf: TTS_MIN_BUFFER_SIZE,
          });
        } catch (err) {
          log('tts_config_error', { error: err instanceof Error ? err.message : String(err) });
        }
        done();
      });

      socket.on('message', (raw) => {
        if (closed) return;
        try {
          const msg = JSON.parse(raw.toString()) as {
            type?: string;
            data?: { audio?: string; event_type?: string; message?: string };
          };
          if (msg.type === 'audio' && typeof msg.data?.audio === 'string' && msg.data.audio.length > 0) {
            ttsGotAudioInTurn = true;
            if (!ttsFirstAudioLogged && ttsTurnStartMs > 0) {
              ttsFirstAudioLogged = true;
              log('tts_first_audio', {
                ttsMs: Date.now() - ttsTurnStartMs,
                ...(activeTurnStartMs > 0 ? { turnMs: Date.now() - activeTurnStartMs } : {}),
              });
            }
            const rawAudio = stripWavHeaderIfPresent(Buffer.from(msg.data.audio, 'base64'));
            const pcm24k = resamplePcm16(rawAudio, 16000, 24000);
            opts.onAudio24k(pcm24k);
            armTtsIdleTimer();
          } else if (msg.type === 'event' && msg.data?.event_type === 'final') {
            if (ttsStreamEnded) {
              log('tts_final', { elapsedMs: ttsTurnStartMs > 0 ? Date.now() - ttsTurnStartMs : 0 });
              finishTtsTurn();
            }
          } else if (msg.type === 'error') {
            log('tts_error', { message: msg.data?.message ?? 'TTS error' });
            opts.onError(msg.data?.message ?? 'Sarvam TTS error');
            finishTtsTurn();
          }
        } catch {
          // ignore non-JSON control frames
        }
      });

      socket.on('error', (err) => {
        clearTimeout(openTimeout);
        log('tts_socket_error', { error: err.message });
        ttsReady = false;
        finishTtsTurn();
        done();
      });

      socket.on('close', (code, reasonBuf) => {
        clearTimeout(openTimeout);
        ttsReady = false;
        if (ttsWs === socket) ttsWs = null;
        log('tts_close', { code, reason: reasonBuf.toString('utf8') });
        if (ttsTurnResolve) finishTtsTurn();
        done();
      });
    });

  const createTtsStreamWriter = () => {
    let started = false;
    let available = false;
    let sentAny = false;
    let donePromise: Promise<void> | null = null;
    const spokenParts: string[] = [];

    const ensureStarted = async (): Promise<boolean> => {
      if (started) return available;
      started = true;
      if (!ttsWs || ttsWs.readyState !== WebSocket.OPEN || !ttsReady) {
        await connectTts();
      }
      if (closed || !ttsWs || ttsWs.readyState !== WebSocket.OPEN || !ttsReady) {
        log('tts_unavailable');
        available = false;
        return false;
      }
      available = true;
      speaking = true;
      ttsStreamEnded = false;
      ttsGotAudioInTurn = false;
      ttsFirstAudioLogged = false;
      ttsTurnStartMs = Date.now();
      donePromise = new Promise<void>((resolve) => {
        ttsTurnResolve = resolve;
        ttsTurnTimer = setTimeout(() => {
          log('tts_turn_timeout', { timeoutMs: TTS_TURN_TIMEOUT_MS });
          finishTtsTurn();
        }, TTS_TURN_TIMEOUT_MS);
      });
      return true;
    };

    return {
      hasSent: () => sentAny,
      getSpokenText: () => spokenParts.join(' ').replace(/\s+/g, ' ').trim(),
      async push(rawChunk: string): Promise<void> {
        const clean = cleanTextForSpeech(rawChunk);
        if (!clean || closed) return;
        const ok = await ensureStarted();
        if (!ok || closed) return;
        try {
          ttsWs?.send(JSON.stringify({ type: 'text', data: { text: clean } }));
          sentAny = true;
          spokenParts.push(clean);
        } catch (err) {
          log('tts_send_error', { error: err instanceof Error ? err.message : String(err) });
        }
      },
      async end(): Promise<void> {
        const fullText = spokenParts.join(' ').replace(/\s+/g, ' ').trim();
        if (fullText) {
          opts.onOutputTranscript(fullText);
          pushHistory('assistant', fullText);
        }
        if (!started || !available || !sentAny) {
          opts.onTurnComplete();
          return;
        }
        ttsStreamEnded = true;
        try {
          ttsWs?.send(JSON.stringify({ type: 'flush' }));
        } catch (err) {
          log('tts_flush_error', { error: err instanceof Error ? err.message : String(err) });
          finishTtsTurn();
          return;
        }
        armTtsIdleTimer();
        if (donePromise) await donePromise;
      },
    };
  };

  const speakText = async (rawText: string): Promise<void> => {
    const clean = cleanTextForSpeech(rawText);
    if (!clean || closed) return;
    const writer = createTtsStreamWriter();
    await writer.push(clean);
    await writer.end();
  };

  const runLlmAndSpeak = async (
    userText: string,
    optsTurn?: { echoAsUserTranscript?: boolean }
  ): Promise<void> => {
    const startedAt = Date.now();
    activeTurnStartMs = startedAt;
    const fallbackReply = opts.tamilOnly
      ? 'சாரிங்க, ஒரு சின்ன தாமதம் ஆயிடுச்சு. சரியான கொட்டேஷனை வாட்ஸ்அப்ல அனுப்பிடுறோம் இல்லனா நம்ம ஆளுங்க உடனே கால் பண்ணுவாங்கங்க.'
      : 'Sorry for the brief delay. We will confirm the exact quotation on WhatsApp or have our team call you back right away.';

    if (optsTurn?.echoAsUserTranscript !== false) {
      opts.onInputTranscript(userText);
    }
    opts.onThinkingChange?.(true);

    let thinkingCleared = false;
    const clearThinking = () => {
      if (!thinkingCleared) {
        thinkingCleared = true;
        opts.onThinkingChange?.(false);
      }
    };

    try {
      const priorMessages = history.slice(-MAX_HISTORY_MESSAGES).map((m) => ({
        type: m.role === 'user' ? ('user_input' as const) : ('model_output' as const),
        content: [{ type: 'text' as const, text: m.text }],
      }));
      const turnInput: Array<Record<string, unknown>> = [
        ...priorMessages,
        { type: 'user_input', content: [{ type: 'text', text: userText }] },
      ];
      pushHistory('user', userText);

      const toolsPayload = interactionTools.length > 0 ? interactionTools : undefined;
      const systemPrompt =
        `${opts.systemInstruction}\n\n` +
        `VOICE ENGINE RULES (Sarvam AI Live Phone Call):\n` +
        `- Reply ONLY with plain spoken words (no markdown, no bullets, no JSON, no emojis).\n` +
        `- Keep every reply crisp and natural (1 to 2 short sentences max; do not unnecessarily repeat every detail back to the caller).\n` +
        `- CRITICAL TOOL RULE: Whenever you need to check a price/quotation, look up a customer/order, or send a message, call the tool IMMEDIATELY with ZERO filler text first. NEVER say "கொஞ்சம் இருங்க", "பார்த்து சொல்றேன்", "செக் பண்றேன்", "hold on", or "let me check" without calling the tool in the exact same turn.`;

      let totalIn = 0;
      let totalOut = 0;
      let holdingRetryCount = 0;
      let replyText = fallbackReply;

      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        if (closed) return;
        let roundTimer: ReturnType<typeof setTimeout> | null = null;
        const roundStartMs = Date.now();

        const interaction = (await Promise.race([
          opts.ai.interactions.create({
            model: SARVAM_LLM_MODEL,
            system_instruction: systemPrompt,
            input: turnInput as never,
            ...(toolsPayload ? { tools: toolsPayload } : {}),
            generation_config: { thinking_level: 'minimal', max_output_tokens: 140 },
            store: false,
          }),
          new Promise<never>((_, reject) => {
            roundTimer = setTimeout(
              () => reject(new Error(`LLM turn timed out after ${LLM_ROUND_TIMEOUT_MS}ms`)),
              LLM_ROUND_TIMEOUT_MS
            );
          }),
        ]).finally(() => {
          if (roundTimer) clearTimeout(roundTimer);
        })) as {
          output_text?: string;
          steps?: InteractionStepLike[];
          usage?: InteractionUsageLike;
        };

        if (interaction.usage) {
          totalIn += Number(interaction.usage.total_input_tokens ?? interaction.usage.input_tokens ?? 0);
          totalOut += Number(interaction.usage.total_output_tokens ?? interaction.usage.output_tokens ?? 0);
        }

        const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
        const functionCalls = steps.filter(
          (step): step is InteractionStepLike & { type: 'function_call'; id: string; name: string } =>
            step.type === 'function_call' && typeof step.name === 'string' && typeof step.id === 'string'
        );

        if (functionCalls.length === 0) {
          const stepText = steps
            .filter((s) => s.type === 'model_output' && Array.isArray(s.content))
            .flatMap((s) => s.content ?? [])
            .filter((part) => part?.type === 'text' && typeof part.text === 'string')
            .map((part) => part.text ?? '')
            .join('')
            .trim();
          const finalText = (interaction.output_text ?? stepText).trim();

          // Critical anti-stall guard: if the model said "கொஞ்சம் இருங்க / checking now" without
          // actually calling a tool, force an immediate retry instead of leaving dead silence!
          if (
            toolsPayload &&
            holdingRetryCount < 1 &&
            finalText &&
            HOLDING_PHRASE_REGEX.test(finalText)
          ) {
            holdingRetryCount += 1;
            log('llm_holding_phrase_retry', { round, chars: finalText.length });
            turnInput.push(
              { type: 'model_output', content: [{ type: 'text', text: finalText }] },
              {
                type: 'user_input',
                content: [
                  {
                    type: 'text',
                    text: 'Do NOT tell the caller to wait without calling a tool. Call the required tool RIGHT NOW with the details already provided, or give the final answer immediately in 1-2 short sentences.',
                  },
                ],
              }
            );
            continue;
          }

          if (totalIn > 0 || totalOut > 0) {
            opts.onUsage?.({
              inputTokens: totalIn,
              outputTokens: totalOut,
              totalTokens: totalIn + totalOut,
            });
          }

          log('llm_done', {
            model: SARVAM_LLM_MODEL,
            round,
            roundMs: Date.now() - roundStartMs,
            totalLlmMs: Date.now() - startedAt,
            chars: finalText.length,
          });
          replyText = finalText || fallbackReply;
          break;
        }

        log('llm_tool_calls', {
          round,
          tools: functionCalls.map((c) => c.name).join(','),
          roundMs: Date.now() - roundStartMs,
        });

        const toolStartMs = Date.now();
        const resultSteps = await Promise.all(
          functionCalls.map(async (call) => {
            const toolArgs =
              call.arguments && typeof call.arguments === 'object' ? call.arguments : {};
            const exec = await opts.executeTool(call.name, toolArgs);
            opts.onToolComplete(call.id, call.name, toolArgs, exec.result, exec.capturedLead);
            return {
              type: 'function_result' as const,
              call_id: call.id,
              name: call.name,
              result: JSON.stringify(exec.compactResult),
            };
          })
        );
        log('llm_tool_done', {
          round,
          latencyMs: Date.now() - toolStartMs,
          count: resultSteps.length,
        });

        // Push full canonical interaction.steps (including thought_signature) so round 2 succeeds
        turnInput.push(...steps, ...resultSteps);
      }

      clearThinking();
      if (!closed) {
        await speakText(replyText);
      }
    } catch (err) {
      log('llm_error', { error: err instanceof Error ? err.message : String(err) });
      clearThinking();
      if (!closed) {
        await speakText(fallbackReply);
      }
    } finally {
      clearThinking();
      activeTurnStartMs = 0;
    }
  };

  const handleCompleteUserUtterance = async (
    rawText: string,
    turnOpts?: { echoAsUserTranscript?: boolean }
  ) => {
    const text = rawText.trim();
    if (!text || closed) return;

    if (turnBusy) {
      queuedUtterance = queuedUtterance ? `${queuedUtterance} ${text}` : text;
      return;
    }

    turnBusy = true;
    try {
      await runLlmAndSpeak(text, turnOpts);
    } finally {
      opts.onThinkingChange?.(false);
      turnBusy = false;
      if (!closed && queuedUtterance) {
        const next = queuedUtterance;
        queuedUtterance = null;
        void handleCompleteUserUtterance(next);
      }
    }
  };

  const connectStt = (): Promise<void> =>
    new Promise((resolve) => {
      if (closed) {
        resolve();
        return;
      }
      const params = new URLSearchParams({
        language_code: languageCode,
        model: SARVAM_STT_MODEL,
        mode: 'transcribe',
        encoding: 'linear16',
        sample_rate: '16000',
        endpointing: 'vad',
        stream_type: 'fast',
        threshold: STT_VAD_THRESHOLD,
        silence_duration_ms: STT_SILENCE_DURATION_MS,
        min_speech_duration_ms: STT_MIN_SPEECH_DURATION_MS,
        prefix_padding_ms: STT_PREFIX_PADDING_MS,
      });
      const sttUrl = `${SARVAM_STT_WS_BASE}?${params.toString()}`;
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      const socket = new WebSocket(sttUrl, {
        headers: {
          'Api-Subscription-Key': apiKey,
        },
      });
      sttWs = socket;
      sttReady = false;

      const openTimeout = setTimeout(() => {
        log('stt_open_timeout');
        done();
      }, 6000);

      socket.on('open', () => {
        clearTimeout(openTimeout);
        sttReady = true;
        sttReconnectCount = 0;
        log('stt_open', {
          model: SARVAM_STT_MODEL,
          lang: languageCode,
          streamType: 'fast',
          threshold: STT_VAD_THRESHOLD,
          minSpeechMs: STT_MIN_SPEECH_DURATION_MS,
          silenceMs: STT_SILENCE_DURATION_MS,
        });
        for (const chunk of pendingPcmChunks) {
          try {
            socket.send(chunk, { binary: true });
          } catch {
            break;
          }
        }
        pendingPcmChunks = [];
        done();
      });

      socket.on('message', (raw) => {
        if (closed) return;
        try {
          const msg = JSON.parse(raw.toString()) as {
            event?: string;
            type?: string;
            transcript?: string;
            text?: string;
            code?: number;
            is_fatal?: boolean;
            message?: string;
          };
          const eventName = msg.event ?? msg.type ?? '';
          const transcriptText = (msg.transcript ?? msg.text ?? '').trim();

          if (eventName === 'vad.speech_start') {
            clearSpeechEndFallback();
          } else if (eventName === 'transcript.partial' && transcriptText) {
            latestPartialTranscript = transcriptText;
          } else if (eventName === 'transcript.final') {
            clearSpeechEndFallback();
            const rawFinal = transcriptText || latestPartialTranscript;
            latestPartialTranscript = '';
            const sttWaitMs = lastVadEndAtMs > 0 ? Date.now() - lastVadEndAtMs : undefined;
            lastVadEndAtMs = 0;
            const speechMs = utteranceSpeechMs;
            utteranceSpeechMs = 0;
            if (rawFinal) {
              const cleanedUtterance = sanitizeAndValidateUtterance(rawFinal, speechMs);
              if (!cleanedUtterance) {
                log('stt_noise_ignored', {
                  raw: rawFinal.slice(0, 40),
                  speechMs: Math.round(speechMs),
                });
              } else {
                log('stt_final', {
                  chars: cleanedUtterance.length,
                  sttWaitMs,
                  speechMs: Math.round(speechMs),
                });
                void handleCompleteUserUtterance(cleanedUtterance);
              }
            }
          } else if (eventName === 'vad.speech_end') {
            lastVadEndAtMs = Date.now();
            clearSpeechEndFallback();
            if (latestPartialTranscript) {
              speechEndFallbackTimer = setTimeout(() => {
                speechEndFallbackTimer = null;
                if (closed || !latestPartialTranscript) return;
                const rawFallback = latestPartialTranscript;
                latestPartialTranscript = '';
                lastVadEndAtMs = 0;
                const speechMs = utteranceSpeechMs;
                utteranceSpeechMs = 0;
                const cleanedFallback = sanitizeAndValidateUtterance(rawFallback, speechMs);
                if (!cleanedFallback) {
                  log('stt_noise_partial_ignored', {
                    raw: rawFallback.slice(0, 40),
                    speechMs: Math.round(speechMs),
                  });
                  return;
                }
                log('stt_partial_flushed_after_vad_end', {
                  chars: cleanedFallback.length,
                  waitMs: STT_SPEECH_END_FALLBACK_MS,
                  speechMs: Math.round(speechMs),
                });
                void handleCompleteUserUtterance(cleanedFallback);
              }, STT_SPEECH_END_FALLBACK_MS);
            }
          } else if (msg.code && msg.message) {
            log('stt_error_event', { code: msg.code, fatal: msg.is_fatal, message: msg.message });
            if (msg.is_fatal) {
              opts.onError(msg.message);
            }
          }
        } catch {
          // ignore non-JSON frames
        }
      });

      socket.on('error', (err) => {
        clearTimeout(openTimeout);
        sttReady = false;
        log('stt_socket_error', { error: err.message });
        done();
      });

      socket.on('close', (code, reasonBuf) => {
        clearTimeout(openTimeout);
        clearSpeechEndFallback();
        sttReady = false;
        if (sttWs === socket) sttWs = null;
        const reason = reasonBuf.toString('utf8');
        log('stt_close', { code, reason });
        done();
        if (!closed && sttReconnectCount < 2) {
          sttReconnectCount += 1;
          setTimeout(() => {
            if (!closed) void connectStt();
          }, 500);
        } else if (!closed) {
          opts.onClose(code, reason || 'Sarvam STT stream closed');
        }
      });
    });

  await Promise.all([connectStt(), connectTts()]);

  if (!sttReady && !ttsReady) {
    throw new Error('Could not establish Sarvam AI real-time speech streams (check SARVAM_API_KEY and network).');
  }
  if (!sttReady && ttsReady) {
    log('stt_connect_delayed_continuing_with_tts');
    setTimeout(() => {
      if (!closed && !sttReady) void connectStt();
    }, 600);
  }

  return {
    sendPcm16k(pcm16k: Buffer) {
      if (closed || pcm16k.length === 0) return;
      const gated = noiseGate.process(pcm16k);
      if (gated.isSpeech) {
        utteranceSpeechMs = Math.min(10_000, utteranceSpeechMs + gated.durationMs);
      }
      if (sttWs && sttWs.readyState === WebSocket.OPEN && sttReady) {
        try {
          sttWs.send(gated.buffer, { binary: true });
        } catch {
          // ignore send errors on closing socket
        }
      } else if (pendingPcmChunks.length < 40) {
        pendingPcmChunks.push(gated.buffer);
      }
    },
    speakGreeting(text: string) {
      const clean = cleanTextForSpeech(text);
      if (!clean || closed) return;
      log('greeting_sent', { chars: clean.length, lang: ttsLanguageCode, speaker });
      greetingInFlight = true;
      void (async () => {
        turnBusy = true;
        try {
          await speakText(clean);
        } finally {
          greetingInFlight = false;
          turnBusy = false;
          if (!closed && queuedUtterance) {
            const next = queuedUtterance;
            queuedUtterance = null;
            void handleCompleteUserUtterance(next);
          }
        }
      })();
    },
    sendTextTurn(text: string, sendOpts?: { echoAsUserTranscript?: boolean }) {
      const clean = text.trim();
      if (!clean || closed) return;
      void handleCompleteUserUtterance(clean, sendOpts);
    },
    isSpeaking() {
      return speaking || greetingInFlight;
    },
    close() {
      if (closed) return;
      closed = true;
      sttReady = false;
      ttsReady = false;
      greetingInFlight = false;
      pendingPcmChunks = [];
      clearSpeechEndFallback();
      if (ttsTurnTimer) {
        clearTimeout(ttsTurnTimer);
        ttsTurnTimer = null;
      }
      if (ttsIdleTimer) {
        clearTimeout(ttsIdleTimer);
        ttsIdleTimer = null;
      }
      if (ttsTurnResolve) {
        const res = ttsTurnResolve;
        ttsTurnResolve = null;
        res();
      }
      if (sttWs) {
        try {
          sttWs.close();
        } catch {
          // ignore
        }
        sttWs = null;
      }
      if (ttsWs) {
        try {
          ttsWs.close();
        } catch {
          // ignore
        }
        ttsWs = null;
      }
    },
  };
}

/**
 * Synthesizes a single short audio sample (24kHz PCM16 base64) via Sarvam Bulbul v3
 * for the Agent Builder Preview button without exposing SARVAM_API_KEY to the browser.
 */
export async function synthesizeSarvamPreviewPcm24k(
  text: string,
  speakerRaw: unknown,
  languageRaw: unknown,
  paceRaw: unknown,
  tamilOnly: boolean
): Promise<string> {
  const apiKey = process.env.SARVAM_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('SARVAM_API_KEY is not configured on the server.');
  }
  const clean = cleanTextForSpeech(text);
  if (!clean) {
    throw new Error('Sample text is empty.');
  }
  const speaker = normalizeSarvamSpeaker(speakerRaw);
  const lang = normalizeSarvamLanguage(languageRaw, tamilOnly);
  const targetLang = lang === 'auto' ? (tamilOnly ? 'ta-IN' : 'en-IN') : lang;
  const pace = normalizeSarvamPace(paceRaw);

  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let settled = false;
    const socket = new WebSocket(SARVAM_TTS_WS_URL, {
      headers: { 'Api-Subscription-Key': apiKey },
    });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        socket.close();
      } catch {
        // ignore
      }
      if (chunks.length > 0) {
        const pcm16 = Buffer.concat(chunks);
        resolve(resamplePcm16(pcm16, 16000, 24000).toString('base64'));
      } else {
        reject(new Error('Sarvam voice preview timed out.'));
      }
    }, 10_000);

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.close();
      } catch {
        // ignore
      }
      if (err) {
        reject(err);
      } else if (chunks.length === 0) {
        reject(new Error('Sarvam returned empty audio for preview.'));
      } else {
        const pcm16 = Buffer.concat(chunks);
        resolve(resamplePcm16(pcm16, 16000, 24000).toString('base64'));
      }
    };

    socket.on('open', () => {
      socket.send(
        JSON.stringify({
          type: 'config',
          data: {
            target_language_code: targetLang,
            speaker,
            output_audio_codec: 'linear16',
            speech_sample_rate: 16000,
            pace,
          },
        })
      );
      socket.send(JSON.stringify({ type: 'text', data: { text: clean } }));
      socket.send(JSON.stringify({ type: 'flush' }));
    });

    socket.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          data?: { audio?: string; event_type?: string; message?: string };
        };
        if (msg.type === 'audio' && typeof msg.data?.audio === 'string') {
          chunks.push(stripWavHeaderIfPresent(Buffer.from(msg.data.audio, 'base64')));
        } else if (msg.type === 'event' && msg.data?.event_type === 'final') {
          finish();
        } else if (msg.type === 'error') {
          finish(new Error(msg.data?.message || 'Sarvam TTS preview error.'));
        }
      } catch {
        // ignore
      }
    });

    socket.on('error', (err) => finish(err));
    socket.on('close', () => {
      if (!settled) finish();
    });
  });
}
