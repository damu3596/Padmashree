import fs from 'fs';
import path from 'path';
import type { CallSessionRecord } from '../src/types/agent';

const SAMPLE_RATE = 16000;
const MAX_RECORDING_SECONDS = 15 * 60; // 15 min cap per call
const MAX_SAMPLES = SAMPLE_RATE * MAX_RECORDING_SECONDS;

function parseBoundedEnvInt(
  name: string,
  fallback: number,
  min: number,
  max: number
): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

// Sized for 500 calls/day × 10 days = 5,000 calls (+20% peak-day headroom = 6,000).
const CALL_RETENTION_DAYS = parseBoundedEnvInt('CALL_RETENTION_DAYS', 10, 1, 90);
const MAX_STORED_CALLS = parseBoundedEnvInt('MAX_STORED_CALLS', 6000, 100, 25000);
// Default 8 kHz mono 16-bit WAV (~0.96 MB/min, telephony quality — halves VPS disk usage).
// Set CALL_RECORDING_SAMPLE_RATE=16000 in .env for wideband WAV (~1.92 MB/min).
const STORAGE_SAMPLE_RATE =
  parseBoundedEnvInt('CALL_RECORDING_SAMPLE_RATE', 8000, 8000, 16000) >= 16000
    ? 16000
    : 8000;

export const SAFE_CALL_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;

const DATA_DIR = path.resolve(process.cwd(), 'data');
const RECORDINGS_DIR = path.resolve(DATA_DIR, 'recordings');
const CALLS_DB_PATH = path.resolve(DATA_DIR, 'calls.json');

function ensureStorageDirs(): void {
  fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
}

export function isValidCallId(id: string): boolean {
  return typeof id === 'string' && SAFE_CALL_ID_RE.test(id);
}

/**
 * Resolves a recording path strictly confined inside RECORDINGS_DIR.
 * Returns null if the call ID fails validation or escapes the base directory.
 */
export function resolveRecordingPath(callId: string): string | null {
  if (!isValidCallId(callId)) return null;
  const candidate = path.resolve(RECORDINGS_DIR, `${callId}.wav`);
  if (!candidate.startsWith(RECORDINGS_DIR + path.sep)) {
    return null;
  }
  return candidate;
}

interface TimelineSegment {
  offsetSamples: number;
  pcm16: Buffer;
}

/**
 * Encodes 16-bit signed little-endian mono PCM into a standard RIFF/WAVE Buffer.
 */
export function encodeWavMono(pcm16: Buffer, sampleRate: number): Buffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = pcm16.length;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM format chunk size
  header.writeUInt16LE(1, 20); // PCM linear quantization
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcm16]);
}

/**
 * Encodes 16-bit signed little-endian mono PCM at 16 kHz into a standard RIFF/WAVE Buffer.
 */
export function encodeWav16kMono(pcm16: Buffer): Buffer {
  return encodeWavMono(pcm16, SAMPLE_RATE);
}

function downsamplePcm16kTo8k(pcm16k: Buffer): Buffer {
  const inputSamples = Math.floor(pcm16k.length / 2);
  const outputSamples = Math.floor(inputSamples / 2);
  const out = Buffer.alloc(outputSamples * 2);
  for (let i = 0; i < outputSamples; i++) {
    const a = pcm16k.readInt16LE(i * 4);
    const b = pcm16k.readInt16LE(i * 4 + 2);
    out.writeInt16LE(Math.round((a + b) / 2), i * 2);
  }
  return out;
}

export interface FinalizedRecording {
  hasRecording: boolean;
  audioUrl: string | null;
  recordingBytes: number;
  recordingDurationSeconds: number;
}

/**
 * Records caller and AI agent 16 kHz mono PCM16 audio tracks on a shared
 * wall-clock timeline, smoothly aligning contiguous chunks and trimming
 * unplayed agent tail audio when the caller interrupts.
 */
export function createCallAudioRecorder() {
  const startedAtMs = Date.now();
  const callerSegments: TimelineSegment[] = [];
  const agentSegments: TimelineSegment[] = [];
  let callerCursor = 0;
  let agentCursor = 0;
  let hasAudio = false;

  const getWallClockSamples = () => {
    const elapsedSec = Math.max(0, (Date.now() - startedAtMs) / 1000);
    return Math.min(MAX_SAMPLES, Math.floor(elapsedSec * SAMPLE_RATE));
  };

  return {
    appendCallerPcm16k(pcm16: Buffer) {
      if (!pcm16 || pcm16.length < 2) return;
      const evenLen = pcm16.length - (pcm16.length % 2);
      const sampleCount = evenLen / 2;
      if (sampleCount <= 0) return;

      const wallSamples = getWallClockSamples();
      // Keep contiguous mic packets gap-free if within 250ms of wall clock
      const startSample =
        callerCursor > 0 && Math.abs(wallSamples - callerCursor) < SAMPLE_RATE * 0.25
          ? callerCursor
          : wallSamples;

      if (startSample >= MAX_SAMPLES) return;
      const clippedSamples = Math.min(sampleCount, MAX_SAMPLES - startSample);
      const copy = Buffer.from(pcm16.subarray(0, clippedSamples * 2));
      callerSegments.push({ offsetSamples: startSample, pcm16: copy });
      callerCursor = startSample + clippedSamples;
      hasAudio = true;
    },

    appendAgentPcm16k(pcm16: Buffer) {
      if (!pcm16 || pcm16.length < 2) return;
      const evenLen = pcm16.length - (pcm16.length % 2);
      const sampleCount = evenLen / 2;
      if (sampleCount <= 0) return;

      const wallSamples = getWallClockSamples();
      // Gemini sends audio faster than 1x real-time; anchor bursts sequentially
      const startSample = Math.max(wallSamples, agentCursor);
      if (startSample >= MAX_SAMPLES) return;

      const clippedSamples = Math.min(sampleCount, MAX_SAMPLES - startSample);
      const copy = Buffer.from(pcm16.subarray(0, clippedSamples * 2));
      agentSegments.push({ offsetSamples: startSample, pcm16: copy });
      agentCursor = startSample + clippedSamples;
      hasAudio = true;
    },

    handleAgentInterrupted() {
      const cutSample = getWallClockSamples();
      agentCursor = Math.min(agentCursor, cutSample);
      // Trim queued future agent audio that the caller interrupted before hearing
      for (let i = agentSegments.length - 1; i >= 0; i--) {
        const seg = agentSegments[i];
        if (seg.offsetSamples >= cutSample) {
          agentSegments.splice(i, 1);
        } else {
          const segSamples = seg.pcm16.length / 2;
          if (seg.offsetSamples + segSamples > cutSample) {
            const keepSamples = Math.max(0, cutSample - seg.offsetSamples);
            seg.pcm16 = seg.pcm16.subarray(0, keepSamples * 2);
          }
          break;
        }
      }
    },

    finalizeToWav(callId: string): FinalizedRecording {
      const filePath = resolveRecordingPath(callId);
      if (!hasAudio || !filePath) {
        return {
          hasRecording: false,
          audioUrl: null,
          recordingBytes: 0,
          recordingDurationSeconds: 0,
        };
      }

      // Trim any unplayed agent tail past call hangup time
      const endWallSample = Math.min(MAX_SAMPLES, getWallClockSamples() + SAMPLE_RATE / 4);
      let maxSample = 0;

      for (const seg of callerSegments) {
        const segEnd = seg.offsetSamples + seg.pcm16.length / 2;
        if (segEnd > maxSample) maxSample = segEnd;
      }
      for (const seg of agentSegments) {
        const segEnd = Math.min(endWallSample, seg.offsetSamples + seg.pcm16.length / 2);
        if (segEnd > maxSample) maxSample = segEnd;
      }

      const totalSamples = Math.min(MAX_SAMPLES, Math.floor(maxSample));
      if (totalSamples < SAMPLE_RATE * 0.2) {
        return {
          hasRecording: false,
          audioUrl: null,
          recordingBytes: 0,
          recordingDurationSeconds: 0,
        };
      }

      const mixed = new Int32Array(totalSamples);

      const mixSegments = (segments: TimelineSegment[], clampToEnd: boolean) => {
        for (const seg of segments) {
          const count = seg.pcm16.length / 2;
          const limit = clampToEnd
            ? Math.min(count, Math.max(0, endWallSample - seg.offsetSamples))
            : count;
          for (let i = 0; i < limit; i++) {
            const idx = seg.offsetSamples + i;
            if (idx >= totalSamples) break;
            mixed[idx] += seg.pcm16.readInt16LE(i * 2);
          }
        }
      };

      mixSegments(callerSegments, false);
      mixSegments(agentSegments, true);

      const pcmOut = Buffer.alloc(totalSamples * 2);
      for (let i = 0; i < totalSamples; i++) {
        let val = mixed[i];
        if (val > 32767) val = 32767;
        else if (val < -32768) val = -32768;
        pcmOut.writeInt16LE(val, i * 2);
      }

      const finalPcm =
        STORAGE_SAMPLE_RATE === 8000 ? downsamplePcm16kTo8k(pcmOut) : pcmOut;
      const wavBuffer = encodeWavMono(finalPcm, STORAGE_SAMPLE_RATE);
      ensureStorageDirs();
      fs.writeFileSync(filePath, wavBuffer);

      return {
        hasRecording: true,
        audioUrl: `/api/calls/${encodeURIComponent(callId)}/audio`,
        recordingBytes: wavBuffer.length,
        recordingDurationSeconds: Math.max(1, Math.round(totalSamples / SAMPLE_RATE)),
      };
    },
  };
}

let cachedCalls: CallSessionRecord[] | null = null;

function deleteRecordingFile(callId: string): void {
  const audioPath = resolveRecordingPath(callId);
  if (audioPath && fs.existsSync(audioPath)) {
    try {
      fs.unlinkSync(audioPath);
    } catch {
      // ignore cleanup failure
    }
  }
}

function pruneExpiredCalls(calls: CallSessionRecord[]): boolean {
  const cutoffMs = Date.now() - CALL_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  let pruned = false;

  // Sort newest first so overflow pruning always drops oldest calls
  calls.sort(
    (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
  );

  // Drop calls older than CALL_RETENTION_DAYS
  for (let i = calls.length - 1; i >= 0; i--) {
    const startedMs = new Date(calls[i].startedAt).getTime();
    if (Number.isFinite(startedMs) && startedMs < cutoffMs) {
      const [removed] = calls.splice(i, 1);
      if (removed) {
        deleteRecordingFile(removed.id);
        pruned = true;
      }
    }
  }

  // Enforce hard safety cap (MAX_STORED_CALLS)
  while (calls.length > MAX_STORED_CALLS) {
    const removed = calls.pop();
    if (removed) {
      deleteRecordingFile(removed.id);
      pruned = true;
    }
  }

  return pruned;
}

function persistCallsToDisk(calls: CallSessionRecord[]): void {
  ensureStorageDirs();
  const tempPath = `${CALLS_DB_PATH}.tmp`;
  // Compact JSON keeps calls.json small and fast to write even at 5,000–6,000 calls.
  fs.writeFileSync(tempPath, JSON.stringify(calls), 'utf8');
  fs.renameSync(tempPath, CALLS_DB_PATH);
}

export function loadStoredCalls(): CallSessionRecord[] {
  if (cachedCalls) return cachedCalls;
  try {
    ensureStorageDirs();
    if (!fs.existsSync(CALLS_DB_PATH)) {
      cachedCalls = [];
      return cachedCalls;
    }
    const raw = fs.readFileSync(CALLS_DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      // Verify audio file existence for each stored record
      const hydrated = parsed.map((item: CallSessionRecord) => {
        const audioPath = resolveRecordingPath(item.id);
        const exists = Boolean(audioPath && fs.existsSync(audioPath));
        return {
          ...item,
          hasRecording: exists,
          audioUrl: exists ? `/api/calls/${encodeURIComponent(item.id)}/audio` : null,
        };
      });
      const pruned = pruneExpiredCalls(hydrated);
      cachedCalls = hydrated;
      if (pruned) {
        persistCallsToDisk(hydrated);
      }
      return cachedCalls;
    }
  } catch (err) {
    console.error('Failed to read stored calls:', err);
  }
  cachedCalls = [];
  return cachedCalls;
}

export function getCallStorageRetentionInfo(): {
  retentionDays: number;
  maxStoredCalls: number;
  sampleRate: number;
  totalCalls: number;
  totalAudioBytes: number;
} {
  const calls = loadStoredCalls();
  let totalAudioBytes = 0;
  for (const call of calls) {
    if (typeof call.recordingBytes === 'number' && call.recordingBytes > 0) {
      totalAudioBytes += call.recordingBytes;
    }
  }
  return {
    retentionDays: CALL_RETENTION_DAYS,
    maxStoredCalls: MAX_STORED_CALLS,
    sampleRate: STORAGE_SAMPLE_RATE,
    totalCalls: calls.length,
    totalAudioBytes,
  };
}

export function getStoredCall(callId: string): CallSessionRecord | undefined {
  if (!isValidCallId(callId)) return undefined;
  return loadStoredCalls().find((c) => c.id === callId);
}

export function upsertStoredCall(record: CallSessionRecord): CallSessionRecord {
  const calls = loadStoredCalls();
  const existingIdx = calls.findIndex((c) => c.id === record.id);
  if (existingIdx >= 0) {
    calls[existingIdx] = record;
  } else {
    calls.unshift(record);
  }

  pruneExpiredCalls(calls);

  cachedCalls = calls;
  persistCallsToDisk(calls);
  return record;
}

export function deleteStoredCall(callId: string): boolean {
  if (!isValidCallId(callId)) return false;
  const calls = loadStoredCalls();
  const next = calls.filter((c) => c.id !== callId);
  const removed = next.length !== calls.length;

  const audioPath = resolveRecordingPath(callId);
  if (audioPath && fs.existsSync(audioPath)) {
    try {
      fs.unlinkSync(audioPath);
    } catch {
      // ignore unlink failure
    }
  }

  if (removed) {
    cachedCalls = next;
    persistCallsToDisk(next);
  }
  return removed;
}

export function readRecordingBuffer(callId: string): Buffer | null {
  const filePath = resolveRecordingPath(callId);
  if (!filePath || !fs.existsSync(filePath)) return null;
  return fs.readFileSync(filePath);
}
