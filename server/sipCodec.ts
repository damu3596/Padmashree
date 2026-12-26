import type { SipAudioCodec } from '../src/types/agent';

/**
 * Standard ITU-T G.711 A-law (PCMA — India SIP Trunk standard)
 * and u-law (PCMU) <-> 16-bit Signed Linear PCM transcoders + resamplers.
 */

const ALAW_DECODE_TABLE = new Int16Array(256);
const ULAW_DECODE_TABLE = new Int16Array(256);

// Precompute ITU-T G.711 A-law decode table (256 entries)
for (let i = 0; i < 256; i++) {
  const a = i ^ 0x55;
  let t = (a & 0x0f) << 4;
  const seg = (a & 0x70) >> 4;
  if (seg === 0) {
    t += 8;
  } else if (seg === 1) {
    t += 0x108;
  } else {
    t += 0x108;
    t <<= seg - 1;
  }
  ALAW_DECODE_TABLE[i] = a & 0x80 ? t : -t;
}

// Precompute ITU-T G.711 u-law decode table (256 entries)
for (let i = 0; i < 256; i++) {
  const u = ~i & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  let sample = ((mantissa << 3) + 0x84) << exponent;
  sample -= 0x84;
  ULAW_DECODE_TABLE[i] = sign ? -sample : sample;
}

function linearToAlawByte(sample: number): number {
  let pcm = Math.max(-32768, Math.min(32767, sample));
  let mask = 0xd5;
  if (pcm < 0) {
    pcm = -pcm - 1;
    mask = 0x55;
  }
  let seg = 7;
  const segEnds = [0x1f, 0x3f, 0x7f, 0xff, 0x1ff, 0x3ff, 0x7ff, 0xfff];
  const shifted = pcm >> 3;
  for (let i = 0; i < 8; i++) {
    if (shifted <= segEnds[i]) {
      seg = i;
      break;
    }
  }
  const aval =
    seg < 2
      ? (seg << 4) | ((pcm >> 4) & 0x0f)
      : (seg << 4) | ((pcm >> (seg + 3)) & 0x0f);
  return (aval ^ mask) & 0xff;
}

function linearToUlawByte(sample: number): number {
  const BIAS = 0x84;
  const CLIP = 32635;
  let pcm = Math.max(-32768, Math.min(32767, sample));
  let sign = 0;
  if (pcm < 0) {
    pcm = -pcm;
    sign = 0x80;
  }
  if (pcm > CLIP) pcm = CLIP;
  pcm += BIAS;

  let exponent = 7;
  for (let expMask = 0x4000; (pcm & expMask) === 0 && exponent > 0; exponent--, expMask >>= 1) {
    // find highest set bit
  }
  const mantissa = (pcm >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

export function decodeAlawToPcm16(input: Buffer): Buffer {
  const out = Buffer.allocUnsafe(input.length * 2);
  for (let i = 0; i < input.length; i++) {
    out.writeInt16LE(ALAW_DECODE_TABLE[input[i]], i * 2);
  }
  return out;
}

export function decodeUlawToPcm16(input: Buffer): Buffer {
  const out = Buffer.allocUnsafe(input.length * 2);
  for (let i = 0; i < input.length; i++) {
    out.writeInt16LE(ULAW_DECODE_TABLE[input[i]], i * 2);
  }
  return out;
}

export function encodePcm16ToAlaw(pcm16: Buffer): Buffer {
  const samples = Math.floor(pcm16.length / 2);
  const out = Buffer.allocUnsafe(samples);
  for (let i = 0; i < samples; i++) {
    out[i] = linearToAlawByte(pcm16.readInt16LE(i * 2));
  }
  return out;
}

export function encodePcm16ToUlaw(pcm16: Buffer): Buffer {
  const samples = Math.floor(pcm16.length / 2);
  const out = Buffer.allocUnsafe(samples);
  for (let i = 0; i < samples; i++) {
    out[i] = linearToUlawByte(pcm16.readInt16LE(i * 2));
  }
  return out;
}

export function resampleLinearPcm16(
  input: Buffer,
  fromRate: number,
  toRate: number
): Buffer {
  if (fromRate === toRate || input.length < 2) return input;
  const inSamples = Math.floor(input.length / 2);
  const ratio = fromRate / toRate;
  const outSamples = Math.max(1, Math.floor(inSamples / ratio));
  const out = Buffer.allocUnsafe(outSamples * 2);

  for (let i = 0; i < outSamples; i++) {
    const srcIdx = i * ratio;
    const idx0 = Math.floor(srcIdx);
    const idx1 = Math.min(inSamples - 1, idx0 + 1);
    const frac = srcIdx - idx0;
    const s0 = input.readInt16LE(idx0 * 2);
    const s1 = input.readInt16LE(idx1 * 2);
    const interp = Math.round(s0 + (s1 - s0) * frac);
    out.writeInt16LE(Math.max(-32768, Math.min(32767, interp)), i * 2);
  }
  return out;
}

/**
 * Converts an incoming SIP trunk audio chunk (alaw 8kHz, ulaw 8kHz, pcm8 8kHz, or pcm16 16kHz)
 * into 16kHz 16-bit Signed Linear PCM suitable for Gemini Live and WAV recording.
 */
export function sipFrameToPcm16k(frame: Buffer, codec: SipAudioCodec): Buffer {
  if (codec === 'alaw') {
    const pcm8k = decodeAlawToPcm16(frame);
    return resampleLinearPcm16(pcm8k, 8000, 16000);
  }
  if (codec === 'ulaw') {
    const pcm8k = decodeUlawToPcm16(frame);
    return resampleLinearPcm16(pcm8k, 8000, 16000);
  }
  if (codec === 'pcm8') {
    return resampleLinearPcm16(frame, 8000, 16000);
  }
  return frame;
}

/**
 * Converts Gemini Live 24kHz 16-bit Linear PCM into the SIP trunk's negotiated wire format.
 */
export function pcm24kToSipFrame(pcm24k: Buffer, codec: SipAudioCodec): Buffer {
  if (codec === 'alaw') {
    const pcm8k = resampleLinearPcm16(pcm24k, 24000, 8000);
    return encodePcm16ToAlaw(pcm8k);
  }
  if (codec === 'ulaw') {
    const pcm8k = resampleLinearPcm16(pcm24k, 24000, 8000);
    return encodePcm16ToUlaw(pcm8k);
  }
  if (codec === 'pcm8') {
    return resampleLinearPcm16(pcm24k, 24000, 8000);
  }
  return resampleLinearPcm16(pcm24k, 24000, 16000);
}

/**
 * Converts 16kHz 16-bit Linear PCM (from browser softphone microphone)
 * into the SIP trunk's negotiated wire format.
 */
export function pcm16kToSipFrame(pcm16k: Buffer, codec: SipAudioCodec): Buffer {
  if (codec === 'alaw') {
    const pcm8k = resampleLinearPcm16(pcm16k, 16000, 8000);
    return encodePcm16ToAlaw(pcm8k);
  }
  if (codec === 'ulaw') {
    const pcm8k = resampleLinearPcm16(pcm16k, 16000, 8000);
    return encodePcm16ToUlaw(pcm8k);
  }
  if (codec === 'pcm8') {
    return resampleLinearPcm16(pcm16k, 16000, 8000);
  }
  return pcm16k;
}

/**
 * Bytes per 20ms audio packet for pacing RTP/AudioSocket frames smoothly.
 */
export function sipFrameBytesPer20ms(codec: SipAudioCodec): number {
  switch (codec) {
    case 'alaw':
    case 'ulaw':
      return 160; // 8000 Hz * 0.020s * 1 byte
    case 'pcm8':
      return 320; // 8000 Hz * 0.020s * 2 bytes
    case 'pcm16':
    default:
      return 640; // 16000 Hz * 0.020s * 2 bytes
  }
}
