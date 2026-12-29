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
 * frames with digital silence) so downstream Live VAD clocks stay continuous.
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
