/**
 * Audio PCM conversion and resampling utilities for Gemini Live (16kHz PCM In / 24kHz PCM Out).
 * Pure JavaScript module for universal Node and Browser runtime execution.
 */

/**
 * Resamples and converts Float32 audio samples ([-1.0, 1.0]) to 16kHz 16-bit Linear PCM (Int16Array).
 * Handles any input sample rate (e.g. 44.1kHz, 48kHz, 96kHz, 16kHz) with linear interpolation.
 */
export function downsampleTo16k(input, inputSampleRate) {
  if (inputSampleRate === 16000) {
    const output = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      output[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return output;
  }

  const ratio = inputSampleRate / 16000;
  const newLength = Math.round(input.length / ratio);
  const output = new Int16Array(newLength);

  for (let i = 0; i < newLength; i++) {
    const originIndex = i * ratio;
    const indexFloor = Math.floor(originIndex);
    const indexCeil = Math.min(input.length - 1, indexFloor + 1);
    const weight = originIndex - indexFloor;
    const interpolated = input[indexFloor] * (1 - weight) + input[indexCeil] * weight;
    const s = Math.max(-1, Math.min(1, interpolated));
    output[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }

  return output;
}

/**
 * Converts an Int16Array of PCM samples to a standard Base64 string.
 */
export function int16ToBase64(int16Array) {
  const bytes = new Uint8Array(int16Array.buffer, int16Array.byteOffset, int16Array.byteLength);
  let binary = "";
  const len = bytes.byteLength;
  const chunkSize = 8192;
  for (let i = 0; i < len; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, len));
    for (let j = 0; j < chunk.length; j++) {
      binary += String.fromCharCode(chunk[j]);
    }
  }
  return btoa(binary);
}

/**
 * Converts a Base64 string of 16-bit Linear PCM audio back into an Int16Array.
 */
export function base64ToInt16(base64) {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
}

/**
 * Converts an Int16Array to Float32Array in [-1.0, 1.0] range for Web Audio playback.
 */
export function int16ToFloat32(int16) {
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    const sample = int16[i];
    float32[i] = sample < 0 ? sample / 0x8000 : sample / 0x7fff;
  }
  return float32;
}

/**
 * Computes root-mean-square (RMS) energy level of audio buffer.
 */
export function computeRms(samples) {
  if (!samples || samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
}

export default {
  downsampleTo16k,
  int16ToBase64,
  base64ToInt16,
  int16ToFloat32,
  computeRms,
};
