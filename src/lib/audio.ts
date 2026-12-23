/**
 * Linear-interpolation resampler to guarantee 16kHz mono PCM for Gemini Live input
 * even when browser audio hardware forces 44.1kHz or 48kHz AudioContexts.
 */
export function downsampleTo16kHz(
  input: Float32Array,
  sourceSampleRate: number
): Float32Array {
  const targetSampleRate = 16000;
  if (sourceSampleRate === targetSampleRate) {
    return input;
  }
  const ratio = sourceSampleRate / targetSampleRate;
  const newLength = Math.max(1, Math.round(input.length / ratio));
  const result = new Float32Array(newLength);

  for (let i = 0; i < newLength; i++) {
    const exactIndex = i * ratio;
    const lowerIndex = Math.floor(exactIndex);
    const upperIndex = Math.min(lowerIndex + 1, input.length - 1);
    const weight = exactIndex - lowerIndex;
    result[i] = input[lowerIndex] * (1 - weight) + input[upperIndex] * weight;
  }

  return result;
}

/**
 * Encodes Float32 mono audio [-1, 1] into 16-bit little-endian PCM base64.
 */
export function float32ToInt16Base64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);

  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(i * 2, int16, true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Decodes 16-bit little-endian PCM base64 (24kHz Gemini Live output) into Float32Array.
 */
export function base64Int16ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const byteLength = binary.length;
  const sampleCount = Math.floor(byteLength / 2);
  const bytes = new Uint8Array(byteLength);
  for (let i = 0; i < byteLength; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const float32 = new Float32Array(new ArrayBuffer(sampleCount * 4));

  for (let i = 0; i < sampleCount; i++) {
    const int16 = view.getInt16(i * 2, true);
    float32[i] = int16 / 32768;
  }

  return float32;
}
