import type { VoiceDictationMode, VoiceDictationSettings } from './types';

export const VOICE_TARGET_SAMPLE_RATE = 16000;
export const VOICE_WAVEFORM_BAR_COUNT = 16;
export const VOICE_TIMELINE_BAR_COUNT = 72;

export const UNSUPPORTED_VOICE_DICTATION_MESSAGE =
  'Voice dictation requires microphone access (navigator.mediaDevices.getUserMedia) and Web Audio API or browser SpeechRecognition support.';

export interface DiscoveredWhisperModel {
  id: string;
  label: string;
  engine: 'whisper-cli' | 'faster-whisper' | 'whisper-python';
  path: string;
  sizeBytes: number;
  ready: boolean;
  custom?: boolean;
}

export interface VoiceEngineStatus {
  available: boolean;
  hasWhisper: boolean;
  engines: string[];
  preferredEngine: string | null;
  selectedModelId: string | null;
  selectedModelLabel: string | null;
  cliPath: string | null;
  cliValid: boolean;
  cliError: string | null;
  modelError: string | null;
  models: DiscoveredWhisperModel[];
  cacheDir: string;
  platform: string;
}

export interface VoiceStrategyResolution {
  engine: LiveVoiceEngine;
  refineWithWhisper: boolean;
  whisperOnly: boolean;
  engineLabel: string;
}

/**
 * Resolves the active dictation strategy cleanly based on user mode preference,
 * browser SpeechRecognition support, local PCM capture, and local Whisper readiness.
 */
export function resolveEffectiveVoiceStrategy(params: {
  requestedMode?: VoiceDictationMode;
  hasSpeechRecognition: boolean;
  canCaptureLocal: boolean;
  hasLocalWhisper: boolean;
}): VoiceStrategyResolution {
  const mode: VoiceDictationMode = params.requestedMode ?? 'auto';

  if (mode === 'local_whisper') {
    return {
      engine: 'local-live',
      refineWithWhisper: false,
      whisperOnly: true,
      engineLabel: 'Local Whisper',
    };
  }

  if (mode === 'browser') {
    if (params.hasSpeechRecognition) {
      return {
        engine: 'web-speech',
        refineWithWhisper: false,
        whisperOnly: false,
        engineLabel: 'Browser Live',
      };
    }
    return {
      engine: 'local-live',
      refineWithWhisper: false,
      whisperOnly: false,
      engineLabel: params.hasLocalWhisper ? 'Local Whisper' : 'Offline Speech',
    };
  }

  // 'auto' mode: stream instant words via Web Speech when available AND refine with
  // high-accuracy local Whisper on finish if a local Whisper model is installed.
  if (params.hasSpeechRecognition && params.canCaptureLocal && params.hasLocalWhisper) {
    return {
      engine: 'web-speech',
      refineWithWhisper: true,
      whisperOnly: true,
      engineLabel: 'Live + Local Whisper',
    };
  }

  if (params.hasSpeechRecognition) {
    return {
      engine: 'web-speech',
      refineWithWhisper: false,
      whisperOnly: false,
      engineLabel: 'Browser Live',
    };
  }

  return {
    engine: 'local-live',
    refineWithWhisper: false,
    whisperOnly: false,
    engineLabel: params.hasLocalWhisper ? 'Local Whisper' : 'Offline Speech',
  };
}

/**
 * Queries the lightweight local `/api/voice/status` endpoint to detect locally installed
 * Whisper binaries/models without spawning any background processes or network downloads.
 */
export async function fetchVoiceEngineStatus(options?: {
  whisperCliPath?: string;
  whisperModelPath?: string;
  selectedLocalModel?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<VoiceEngineStatus | null> {
  const fetchFn = options?.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) return null;

  const params: string[] = [];
  if (options?.whisperCliPath?.trim()) {
    params.push(`cliPath=${encodeURIComponent(options.whisperCliPath.trim())}`);
  }
  if (options?.whisperModelPath?.trim()) {
    params.push(`modelPath=${encodeURIComponent(options.whisperModelPath.trim())}`);
  }
  if (options?.selectedLocalModel?.trim()) {
    params.push(`selectedModel=${encodeURIComponent(options.selectedLocalModel.trim())}`);
  }
  const query = params.length > 0 ? `?${params.join('&')}` : '';

  try {
    const response = await fetchFn(`/api/voice/status${query}`, {
      method: 'GET',
      signal: options?.signal,
    });
    if (!response.ok) return null;
    const payload = (await response.json().catch(() => null)) as
      | (Partial<VoiceEngineStatus> & { ok?: boolean })
      | null;
    if (!payload || !payload.ok) return null;
    return {
      available: Boolean(payload.available),
      hasWhisper: Boolean(payload.hasWhisper),
      engines: Array.isArray(payload.engines) ? payload.engines : [],
      preferredEngine: typeof payload.preferredEngine === 'string' ? payload.preferredEngine : null,
      selectedModelId: typeof payload.selectedModelId === 'string' ? payload.selectedModelId : null,
      selectedModelLabel:
        typeof payload.selectedModelLabel === 'string' ? payload.selectedModelLabel : null,
      cliPath: typeof payload.cliPath === 'string' ? payload.cliPath : null,
      cliValid: Boolean(payload.cliValid),
      cliError: typeof payload.cliError === 'string' ? payload.cliError : null,
      modelError: typeof payload.modelError === 'string' ? payload.modelError : null,
      models: Array.isArray(payload.models) ? payload.models : [],
      cacheDir: typeof payload.cacheDir === 'string' ? payload.cacheDir : '~/.cache/whisper',
      platform: typeof payload.platform === 'string' ? payload.platform : '',
    };
  } catch {
    return null;
  }
}

/**
 * Matches a single standalone spoken filler/hesitation token along with any
 * immediate hesitation punctuation (comma, semicolon, or ellipsis), while
 * avoiding hyphenated tokens like "uh-oh" or substrings inside real words.
 */
const SINGLE_FILLER_PATTERN =
  '(^|[\\s([{"\'“‘])(uh+m*|um+|erm+|hm+|ah+|er)(\\s*(?:…|\\.{2,}|[,;]))?(?=$|[\\s,.;:!? )\\]}"\'”’…])';

const SENTENCE_END_BEFORE_REGEX = /[.!?]\s+$/;
const OPENING_DELIM_REGEX = /[([{"'“‘]$/;

/**
 * Strips spoken hesitation/filler words (e.g. "uh", "uhh", "um", "umm", "uhm",
 * "er", "erm", "hmm", "ah") and normalizes surrounding punctuation and spaces,
 * while keeping real words, hyphenated words ("uh-oh"), decimals/times, and
 * uppercase acronyms ("ER") intact.
 */
export function cleanVoiceTranscript(rawText: string): string {
  if (!rawText) return '';

  let cleaned = rawText.replace(/\r\n?/g, '\n');

  for (let pass = 0; pass < 40; pass++) {
    const regex = new RegExp(SINGLE_FILLER_PATTERN, 'gi');
    let match: RegExpExecArray | null = null;
    let matchedFiller: {
      index: number;
      fullLength: number;
      lead: string;
      token: string;
      trail: string;
    } | null = null;

    while ((match = regex.exec(cleaned)) !== null) {
      const token = match[2];
      // Preserve uppercase acronym "ER" (e.g. emergency room).
      if (token === 'ER') {
        continue;
      }
      matchedFiller = {
        index: match.index,
        fullLength: match[0].length,
        lead: match[1] ?? '',
        token,
        trail: match[3] ?? '',
      };
      break;
    }

    if (!matchedFiller) break;

    const { index, fullLength, lead, token, trail } = matchedFiller;
    const tokenStart = index + lead.length;
    let before = cleaned.slice(0, tokenStart);
    let after = cleaned.slice(index + fullLength);

    // If the filler was the sole content inside parentheses like "(uh)", strip the empty parens.
    if (lead === '(' && /^\s*\)/.test(after)) {
      before = cleaned.slice(0, index);
      after = after.replace(/^\s*\)\s*/, '');
    } else {
      const isSentenceStart =
        before.trim().length === 0 || SENTENCE_END_BEFORE_REGEX.test(before);
      const startsUpper = /^[A-Z]/.test(token);

      if (isSentenceStart && startsUpper) {
        after = after.replace(/^[^\S\n]*([a-z])/, (_, ch: string) => ch.toUpperCase());
        after = after.replace(/^[^\S\n]+/, '');
      } else if (lead && OPENING_DELIM_REGEX.test(lead) && trail) {
        after = after.replace(/^[^\S\n]+/, '');
      } else if (before.length === 0 || /\s$/.test(before)) {
        after = after.replace(/^[^\S\n]+/, '');
      }
    }

    cleaned = `${before}${after}`.replace(/[^\S\n]{2,}/g, ' ');
  }

  // Normalize punctuation and spacing artifacts left by removed fillers.
  cleaned = cleaned
    .replace(/([,;:])\s*,+/g, '$1')
    .replace(/,\s*([.!?;:])/g, '$1')
    .replace(/[^\S\n]+([,.;:!?])/g, '$1')
    .replace(/[^\S\n]{2,}/g, ' ')
    .replace(/^[\s,;]+/g, '')
    .replace(/\s*,\s*$/g, '')
    .trim();

  // If the entire utterance consisted solely of filler words + punctuation, return empty.
  if (/^[,.;:!?…\s]+$/.test(cleaned)) {
    return '';
  }

  return cleaned;
}

/**
 * Merges newly dictated text into existing composer text with clean spacing.
 */
export function mergeVoiceTranscript(existingText: string, dictatedText: string): string {
  const cleanedDictated = cleanVoiceTranscript(dictatedText);
  if (!cleanedDictated) return existingText;
  if (!existingText) return cleanedDictated;
  if (!existingText.trim()) return cleanedDictated;
  if (/\s$/.test(existingText)) {
    return `${existingText}${cleanedDictated}`;
  }
  return `${existingText} ${cleanedDictated}`;
}

/**
 * Composes live in-progress composer text from the pre-dictation base text,
 * finalized speech segments, and live interim words currently being spoken.
 */
export function composeLiveVoiceText(
  baseText: string,
  finalizedSpeech: string,
  interimSpeech: string,
): string {
  const finalPart = finalizedSpeech.trim();
  const interimPart = interimSpeech.trim();
  const spoken = [finalPart, interimPart].filter(Boolean).join(' ');
  if (!spoken) return baseText;
  if (!baseText || !baseText.trim()) return spoken;
  if (/\s$/.test(baseText)) {
    return `${baseText}${spoken}`;
  }
  return `${baseText} ${spoken}`;
}

export interface BrowserSpeechRecognitionAlternative {
  transcript: string;
  confidence?: number;
}

export interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

export interface BrowserSpeechRecognitionEvent {
  resultIndex?: number;
  results: ArrayLike<BrowserSpeechRecognitionResult>;
}

export interface BrowserSpeechRecognitionErrorEvent {
  error?: string;
  message?: string;
}

export interface BrowserSpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives?: number;
  onstart: (() => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognitionInstance;

export function getSpeechRecognitionConstructor(
  win?: unknown,
): BrowserSpeechRecognitionConstructor | null {
  const target =
    win !== undefined ? win : typeof window !== 'undefined' ? window : undefined;
  if (!target || typeof target !== 'object') return null;

  const record = target as {
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  };
  if (typeof record.SpeechRecognition === 'function') {
    return record.SpeechRecognition as BrowserSpeechRecognitionConstructor;
  }
  if (typeof record.webkitSpeechRecognition === 'function') {
    return record.webkitSpeechRecognition as BrowserSpeechRecognitionConstructor;
  }
  return null;
}

/**
 * Checks whether local microphone capture + Web Audio API or browser SpeechRecognition
 * is available for live voice dictation.
 */
export function isVoiceDictationSupported(win?: unknown): boolean {
  const target =
    win !== undefined ? win : typeof window !== 'undefined' ? window : undefined;
  if (!target || typeof target !== 'object') return false;

  if (getSpeechRecognitionConstructor(target)) {
    return true;
  }

  const record = target as {
    navigator?: {
      mediaDevices?: {
        getUserMedia?: unknown;
      };
    };
    AudioContext?: unknown;
    webkitAudioContext?: unknown;
  };
  const nav =
    record.navigator !== undefined
      ? record.navigator
      : win === undefined && typeof navigator !== 'undefined'
        ? navigator
        : undefined;
  const hasGetUserMedia = typeof nav?.mediaDevices?.getUserMedia === 'function';
  const hasAudioCtx =
    typeof record.AudioContext === 'function' || typeof record.webkitAudioContext === 'function';
  return hasGetUserMedia && hasAudioCtx;
}

/**
 * Checks whether local Web Audio PCM capture is available (used for live audio
 * waveform visualization and offline Whisper / Windows Speech fallback).
 */
export function isLocalAudioCaptureSupported(win?: unknown): boolean {
  const target =
    win !== undefined ? win : typeof window !== 'undefined' ? window : undefined;
  if (!target || typeof target !== 'object') return false;

  const record = target as {
    navigator?: {
      mediaDevices?: {
        getUserMedia?: unknown;
      };
    };
    AudioContext?: unknown;
    webkitAudioContext?: unknown;
  };
  const nav =
    record.navigator !== undefined
      ? record.navigator
      : win === undefined && typeof navigator !== 'undefined'
        ? navigator
        : undefined;
  const hasGetUserMedia = typeof nav?.mediaDevices?.getUserMedia === 'function';
  const hasAudioCtx =
    typeof record.AudioContext === 'function' || typeof record.webkitAudioContext === 'function';
  return hasGetUserMedia && hasAudioCtx;
}

/**
 * Concatenates recorded mono Float32 PCM chunks into a single buffer.
 */
export function mergeFloat32Chunks(chunks: readonly Float32Array[]): Float32Array {
  let totalLength = 0;
  for (const chunk of chunks) {
    totalLength += chunk.length;
  }
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

/**
 * Gently peak-normalizes quiet microphone recordings toward 0.75 peak amplitude
 * (capped at 12x gain) while leaving pure silence / quiet room noise untouched.
 * Improves recognition accuracy on quiet headset/laptop mics for Whisper and Windows Speech.
 */
export function normalizePcmForSpeech(
  samples: Float32Array,
  options?: { noiseFloor?: number; targetPeak?: number; maxGain?: number },
): Float32Array {
  const result = new Float32Array(samples.length);
  if (samples.length === 0) return result;

  const noiseFloor = options?.noiseFloor ?? 0.004;
  const targetPeak = options?.targetPeak ?? 0.75;
  const maxGain = options?.maxGain ?? 12;

  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const val = samples[i];
    if (!Number.isFinite(val)) continue;
    const abs = Math.abs(val);
    if (abs > peak) peak = abs;
  }

  if (peak <= noiseFloor || peak >= targetPeak) {
    for (let i = 0; i < samples.length; i++) {
      const val = samples[i];
      result[i] = Number.isFinite(val) ? Math.max(-1, Math.min(1, val)) : 0;
    }
    return result;
  }

  const gain = Math.min(maxGain, targetPeak / peak);
  for (let i = 0; i < samples.length; i++) {
    const val = samples[i];
    result[i] = Number.isFinite(val) ? Math.max(-1, Math.min(1, val * gain)) : 0;
  }
  return result;
}

/**
 * Resamples mono Float32 PCM audio to `targetSampleRate` (16 kHz by default)
 * using box-averaged downsampling to reduce aliasing without external dependencies.
 */
export function downsampleMonoPcm(
  samples: Float32Array,
  inputSampleRate: number,
  targetSampleRate = VOICE_TARGET_SAMPLE_RATE,
): Float32Array {
  if (samples.length === 0) return new Float32Array(0);
  if (
    !Number.isFinite(inputSampleRate) ||
    inputSampleRate <= 0 ||
    !Number.isFinite(targetSampleRate) ||
    targetSampleRate <= 0 ||
    inputSampleRate === targetSampleRate
  ) {
    return new Float32Array(samples);
  }

  if (inputSampleRate < targetSampleRate) {
    const ratio = inputSampleRate / targetSampleRate;
    const outputLength = Math.max(1, Math.round(samples.length / ratio));
    const result = new Float32Array(outputLength);
    for (let i = 0; i < outputLength; i++) {
      const srcPos = i * ratio;
      const left = Math.floor(srcPos);
      const right = Math.min(samples.length - 1, left + 1);
      const frac = srcPos - left;
      result[i] = samples[left] * (1 - frac) + samples[right] * frac;
    }
    return result;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const outputLength = Math.max(1, Math.floor(samples.length / ratio));
  const result = new Float32Array(outputLength);
  let offsetBuffer = 0;

  for (let i = 0; i < outputLength; i++) {
    const nextOffsetBuffer = Math.min(samples.length, Math.round((i + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let j = offsetBuffer; j < nextOffsetBuffer; j++) {
      accum += samples[j];
      count++;
    }
    result[i] = count > 0 ? accum / count : samples[Math.min(offsetBuffer, samples.length - 1)];
    offsetBuffer = nextOffsetBuffer;
  }

  return result;
}

/**
 * Encodes mono Float32 PCM samples (`[-1, 1]`) into a standard RIFF/WAVE 16-bit PCM byte array.
 */
export function encodeWavPcm16(
  samples: Float32Array,
  sampleRate = VOICE_TARGET_SAMPLE_RATE,
): Uint8Array {
  const safeRate =
    Number.isFinite(sampleRate) && sampleRate > 0 ? Math.round(sampleRate) : VOICE_TARGET_SAMPLE_RATE;
  const numChannels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = safeRate * blockAlign;
  const dataSize = samples.length * bytesPerSample;

  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, safeRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  let byteOffset = 44;
  for (let i = 0; i < samples.length; i++) {
    const raw = samples[i];
    const clamped = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
    const pcm16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(byteOffset, pcm16, true);
    byteOffset += 2;
  }

  return new Uint8Array(buffer);
}

/**
 * Downsamples, speech-normalizes, and encodes recorded mono PCM chunks as a 16 kHz 16-bit PCM WAV.
 */
export function encodeWavFromChunks(
  chunks: readonly Float32Array[],
  inputSampleRate: number,
  targetSampleRate = VOICE_TARGET_SAMPLE_RATE,
): Uint8Array {
  const merged = mergeFloat32Chunks(chunks);
  const resampled = downsampleMonoPcm(merged, inputSampleRate, targetSampleRate);
  const normalized = normalizePcmForSpeech(resampled);
  return encodeWavPcm16(normalized, targetSampleRate);
}

/**
 * Maps `AnalyserNode` byte samples (frequency bins or time-domain waveform) into
 * `barCount` normalized bar levels in `[0, 1]` with a quiet-room noise floor so
 * silence collapses cleanly to baseline dots (`0`) while speech animates smoothly.
 */
export function getAudioLevelBars(
  analyserData: Uint8Array | ArrayLike<number> | null | undefined,
  barCount = VOICE_WAVEFORM_BAR_COUNT,
  options?: { mode?: 'frequency' | 'time'; noiseFloor?: number },
): number[] {
  const safeCount = Math.max(1, Math.floor(barCount));
  const bars = new Array<number>(safeCount).fill(0);
  if (!analyserData || typeof analyserData.length !== 'number' || analyserData.length === 0) {
    return bars;
  }

  const mode = options?.mode ?? 'frequency';
  const noiseFloor = options?.noiseFloor ?? (mode === 'frequency' ? 0.06 : 0.03);

  if (mode === 'time') {
    const len = analyserData.length;
    for (let b = 0; b < safeCount; b++) {
      const start = Math.floor((b * len) / safeCount);
      const end = Math.max(start + 1, Math.floor(((b + 1) * len) / safeCount));
      let peak = 0;
      let sumSq = 0;
      let n = 0;
      for (let i = start; i < end; i++) {
        const dev = Math.abs((analyserData[i] ?? 128) - 128) / 128;
        if (dev > peak) peak = dev;
        sumSq += dev * dev;
        n++;
      }
      const rms = n > 0 ? Math.sqrt(sumSq / n) : 0;
      const amp = peak * 0.55 + rms * 0.45;
      if (amp <= noiseFloor) {
        bars[b] = 0;
      } else {
        const normalized = (amp - noiseFloor) / Math.max(0.01, 1 - noiseFloor);
        bars[b] = Math.min(1, Math.pow(normalized * 1.9, 0.78));
      }
    }
    return bars;
  }

  // Frequency mode: focus on vocal-band bins (skipping DC bin 0 when possible)
  const startBin = analyserData.length > 4 ? 1 : 0;
  const usableBins = Math.max(1, Math.floor((analyserData.length - startBin) * 0.65));

  for (let b = 0; b < safeCount; b++) {
    const binStart = startBin + Math.floor((b * usableBins) / safeCount);
    const binEnd = Math.min(
      analyserData.length,
      Math.max(binStart + 1, startBin + Math.floor(((b + 1) * usableBins) / safeCount)),
    );
    let peak = 0;
    let sum = 0;
    let n = 0;
    for (let i = binStart; i < binEnd; i++) {
      const val = (analyserData[i] ?? 0) / 255;
      if (val > peak) peak = val;
      sum += val;
      n++;
    }
    const level = n > 0 ? peak * 0.6 + (sum / n) * 0.4 : 0;
    if (level <= noiseFloor) {
      bars[b] = 0;
    } else {
      const normalized = (level - noiseFloor) / Math.max(0.01, 1 - noiseFloor);
      bars[b] = Math.min(1, Math.pow(normalized * 1.35, 0.85));
    }
  }

  return bars;
}

/**
 * Collapses instantaneous frequency/time level bars into a single normalized
 * `[0, 1]` amplitude sample suitable for a scrolling timeline waveform.
 */
export function computeVoiceSampleAmplitude(levels: readonly number[] | null | undefined): number {
  if (!levels || levels.length === 0) return 0;
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < levels.length; i += 1) {
    const v = Math.max(0, Math.min(1, Number.isFinite(levels[i]) ? levels[i] : 0));
    if (v > peak) peak = v;
    sum += v;
  }
  const avg = sum / levels.length;
  const combined = peak * 0.65 + avg * 0.35;
  return combined <= 0.04 ? 0 : Math.min(1, combined);
}

/**
 * Appends a new normalized amplitude sample onto the right edge of a fixed-length
 * scrolling voice waveform history buffer.
 */
export function pushVoiceTimelineSample(
  history: readonly number[],
  sample: number,
  barCount = VOICE_TIMELINE_BAR_COUNT,
): number[] {
  const safeCount = Math.max(1, Math.floor(barCount));
  const clamped = Math.max(0, Math.min(1, Number.isFinite(sample) ? sample : 0));
  const normalizedHistory =
    history.length === safeCount
      ? history
      : history.length > safeCount
        ? history.slice(history.length - safeCount)
        : [...new Array<number>(safeCount - history.length).fill(0), ...history];
  return [...normalizedHistory.slice(1), clamped];
}

/**
 * Maps microphone/transcription error names or codes into clear user-facing messages.
 * Returns empty string for benign user-cancelled stops.
 */
export function formatVoiceDictationError(errorOrCode?: unknown): string {
  const rawName =
    typeof errorOrCode === 'string'
      ? errorOrCode
      : errorOrCode && typeof errorOrCode === 'object' && 'name' in errorOrCode
        ? String((errorOrCode as { name?: unknown }).name ?? '')
        : '';
  const rawMessage =
    errorOrCode && typeof errorOrCode === 'object' && 'message' in errorOrCode
      ? String((errorOrCode as { message?: unknown }).message ?? '')
      : '';
  const code = rawName.trim().toLowerCase();

  switch (code) {
    case 'aborted':
    case 'aborterror':
      return '';
    case 'not-allowed':
    case 'service-not-allowed':
    case 'notallowederror':
    case 'permissiondeniederror':
      return 'Microphone permission was denied. Allow microphone access in your browser or OS settings and try again.';
    case 'audio-capture':
    case 'notfounderror':
    case 'devicesnotfounderror':
      return 'No microphone was detected. Connect a microphone and try again.';
    case 'notreadableerror':
    case 'trackstarterror':
      return 'Microphone is in use or unreadable by another application.';
    case 'no-speech':
      return 'No speech was detected. Try speaking closer to your microphone.';
    default:
      if (rawMessage.trim()) {
        return rawMessage.trim();
      }
      return 'Voice dictation could not start. Check your microphone permissions and audio device.';
  }
}

export interface OfflineVoiceRecorder {
  stop: () => Promise<{ wav: Uint8Array; durationMs: number; sampleRate: number }>;
  cancel: () => Promise<void>;
  snapshotWav: () => {
    wav: Uint8Array;
    hasNewSpeech: boolean;
    hasAnyAudio: boolean;
    durationMs: number;
    sampleRate: number;
  };
}

/**
 * Starts pure offline microphone capture using `navigator.mediaDevices.getUserMedia`
 * and `AudioContext` (`AnalyserNode`), streaming normalized bar levels for the UI,
 * exposing incremental WAV snapshots for live preview, and encoding a 16 kHz 16-bit
 * mono PCM WAV on `stop()`.
 */
export async function createOfflineVoiceRecorder(options: {
  barCount?: number;
  targetSampleRate?: number;
  onLevels?: (bars: number[]) => void;
}): Promise<OfflineVoiceRecorder> {
  const barCount = options.barCount ?? VOICE_WAVEFORM_BAR_COUNT;
  const targetSampleRate = options.targetSampleRate ?? VOICE_TARGET_SAMPLE_RATE;

  if (!isLocalAudioCaptureSupported()) {
    throw new Error(UNSUPPORTED_VOICE_DICTATION_MESSAGE);
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error(UNSUPPORTED_VOICE_DICTATION_MESSAGE);
  }

  const audioCtx = new AudioCtx();
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume().catch(() => {});
  }

  const source = audioCtx.createMediaStreamSource(stream);
  const analyser = audioCtx.createAnalyser();
  analyser.fftSize = 128;
  analyser.smoothingTimeConstant = 0.72;

  // ScriptProcessorNode works directly inside Vite/Electron without external AudioWorklet assets.
  const processor = audioCtx.createScriptProcessor(4096, 1, 1);
  const silentGain = audioCtx.createGain();
  silentGain.gain.value = 0;

  const chunks: Float32Array[] = [];
  const startedAt = Date.now();
  let stopped = false;
  let hasNewSpeech = false;
  let lastSnapshotChunkCount = 0;

  processor.onaudioprocess = (event: AudioProcessingEvent) => {
    if (stopped) return;
    const channelData = event.inputBuffer.getChannelData(0);
    if (channelData && channelData.length > 0) {
      const copy = new Float32Array(channelData);
      chunks.push(copy);
      // Detect speech energy so live polling only sends audio when someone actually spoke
      let sumSq = 0;
      for (let i = 0; i < copy.length; i += 4) {
        sumSq += copy[i] * copy[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, Math.ceil(copy.length / 4)));
      if (rms > 0.008) {
        hasNewSpeech = true;
      }
    }
  };

  source.connect(analyser);
  analyser.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(audioCtx.destination);

  const freqBytes = new Uint8Array(analyser.frequencyBinCount);
  let smoothedBars = new Array<number>(barCount).fill(0);
  let rafId = 0;

  const tick = () => {
    if (stopped) return;
    analyser.getByteFrequencyData(freqBytes);
    const nextBars = getAudioLevelBars(freqBytes, barCount, { mode: 'frequency' });
    smoothedBars = smoothedBars.map((prev, idx) => prev * 0.42 + (nextBars[idx] ?? 0) * 0.58);
    options.onLevels?.(smoothedBars);
    rafId = window.requestAnimationFrame(tick);
  };
  rafId = window.requestAnimationFrame(tick);

  const teardown = async () => {
    if (stopped) return;
    stopped = true;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    try {
      processor.onaudioprocess = null;
      source.disconnect();
      analyser.disconnect();
      processor.disconnect();
      silentGain.disconnect();
    } catch {
      // Ignore disconnect errors during cleanup
    }
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignore track stop errors
      }
    });
    await audioCtx.close().catch(() => {});
  };

  return {
    snapshotWav: () => {
      const inputRate = audioCtx.sampleRate || 48000;
      const chunkCount = chunks.length;
      const speechDetected = hasNewSpeech && chunkCount > lastSnapshotChunkCount;
      const wav = encodeWavFromChunks(chunks, inputRate, targetSampleRate);
      if (speechDetected) {
        hasNewSpeech = false;
        lastSnapshotChunkCount = chunkCount;
      }
      return {
        wav,
        hasNewSpeech: speechDetected,
        hasAnyAudio: chunkCount > 0,
        durationMs: Math.max(0, Date.now() - startedAt),
        sampleRate: targetSampleRate,
      };
    },
    stop: async () => {
      const inputRate = audioCtx.sampleRate || 48000;
      await teardown();
      const wav = encodeWavFromChunks(chunks, inputRate, targetSampleRate);
      return {
        wav,
        durationMs: Math.max(0, Date.now() - startedAt),
        sampleRate: targetSampleRate,
      };
    },
    cancel: async () => {
      chunks.length = 0;
      await teardown();
    },
  };
}

/**
 * Sends a 16-bit PCM WAV recording to the local `/api/voice/transcribe` endpoint
 * (zero cloud traffic) and cleans spoken filler words from the returned transcript.
 */
export async function transcribeOfflineWav(
  wav: Uint8Array,
  options?: {
    language?: string;
    partial?: boolean;
    whisperCliPath?: string;
    whisperModelPath?: string;
    selectedLocalModel?: string;
    whisperOnly?: boolean;
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
  },
): Promise<{ text: string; engine?: string; modelLabel?: string }> {
  const fetchFn = options?.fetchImpl ?? fetch;
  const params: string[] = [];
  if (options?.language?.trim()) {
    params.push(`lang=${encodeURIComponent(options.language.trim())}`);
  }
  if (options?.partial) {
    params.push('partial=1');
  }
  if (options?.whisperOnly) {
    params.push('whisperOnly=1');
  }
  const query = params.length > 0 ? `?${params.join('&')}` : '';
  const bodyBuffer = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) as ArrayBuffer;

  const headers: Record<string, string> = {
    'Content-Type': 'audio/wav',
  };
  if (options?.whisperCliPath?.trim()) {
    headers['x-voice-cli-path'] = options.whisperCliPath.trim();
  }
  if (options?.whisperModelPath?.trim()) {
    headers['x-voice-model-path'] = options.whisperModelPath.trim();
  }
  if (options?.selectedLocalModel?.trim()) {
    headers['x-voice-selected-model'] = options.selectedLocalModel.trim();
  }
  if (options?.whisperOnly) {
    headers['x-voice-whisper-only'] = '1';
  }
  if (options?.partial) {
    headers['x-voice-partial'] = '1';
  }

  const response = await fetchFn(`/api/voice/transcribe${query}`, {
    method: 'POST',
    headers,
    body: bodyBuffer,
    signal: options?.signal,
  });

  const payload = (await response.json().catch(() => null)) as {
    ok?: boolean;
    text?: string;
    engine?: string;
    modelLabel?: string;
    error?: string;
  } | null;

  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.error || `Offline transcription failed (HTTP ${response.status}).`);
  }

  return {
    text: cleanVoiceTranscript(payload.text ?? ''),
    engine: payload.engine,
    modelLabel: payload.modelLabel,
  };
}

export type LiveVoiceEngine = 'web-speech' | 'local-live';

export interface LiveVoiceTranscriptMeta {
  finalized: string;
  interim: string;
  engine: LiveVoiceEngine;
  refinedByWhisper?: boolean;
}

export interface LiveVoiceSession {
  stop: () => Promise<{
    text: string;
    spokenText: string;
    engine: LiveVoiceEngine;
    refinedByWhisper?: boolean;
  }>;
  cancel: () => Promise<void>;
  getEngine: () => LiveVoiceEngine;
  getEngineLabel: () => string;
}

export interface CreateLiveVoiceSessionOptions {
  baseText: string;
  language?: string;
  barCount?: number;
  livePollIntervalMs?: number;
  voiceSettings?: VoiceDictationSettings;
  hasLocalWhisper?: boolean;
  onTranscriptChange: (fullText: string, meta: LiveVoiceTranscriptMeta) => void;
  onLevels?: (bars: number[]) => void;
  onStateChange?: (state: 'listening' | 'transcribing' | 'stopped') => void;
  onError?: (message: string) => void;
  /** Optional overrides for deterministic unit testing */
  win?: unknown;
  fetchImpl?: typeof fetch;
  createRecorder?: typeof createOfflineVoiceRecorder;
}

function buildSyntheticSpeechLevels(barCount: number, seed: number): number[] {
  const bars = new Array<number>(barCount).fill(0);
  for (let i = 0; i < barCount; i++) {
    const centerBias = 1 - Math.abs(i - (barCount - 1) / 2) / (barCount / 2);
    const wave = 0.5 + 0.5 * Math.sin(seed * 0.7 + i * 0.9);
    bars[i] = Math.min(1, Math.max(0.14, centerBias * 0.55 + wave * 0.4));
  }
  return bars;
}

/**
 * Unified live voice dictation session that streams words directly into the composer
 * as the user speaks:
 * - Uses browser `SpeechRecognition` / `webkitSpeechRecognition` (`interimResults: true`)
 *   for instant word-by-word live typing when available.
 * - Automatically and seamlessly falls back to local offline incremental WAV snapshots
 *   against `/api/voice/transcribe` (Whisper / Windows Speech) if Web Speech is unavailable
 *   or blocked (e.g., Electron's offline loopback-only desktop environment).
 */
export async function createLiveVoiceSession(
  options: CreateLiveVoiceSessionOptions,
): Promise<LiveVoiceSession> {
  const targetWin =
    options.win !== undefined ? options.win : typeof window !== 'undefined' ? window : undefined;
  const barCount = options.barCount ?? VOICE_WAVEFORM_BAR_COUNT;
  const pollIntervalMs = options.livePollIntervalMs ?? 2200;
  const createRecorderFn = options.createRecorder ?? createOfflineVoiceRecorder;
  const voiceSettings = options.voiceSettings;
  const language =
    voiceSettings?.language?.trim() ||
    options.language?.trim() ||
    (typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-US');

  const SpeechRecognitionCtor = getSpeechRecognitionConstructor(targetWin);
  const canCaptureLocal = Boolean(options.createRecorder) || isLocalAudioCaptureSupported(targetWin);

  if (!SpeechRecognitionCtor && !canCaptureLocal) {
    throw new Error(UNSUPPORTED_VOICE_DICTATION_MESSAGE);
  }
  if (voiceSettings?.mode === 'local_whisper' && !canCaptureLocal) {
    throw new Error(
      'Local Whisper mode requires microphone capture (getUserMedia + Web Audio API).',
    );
  }

  const strategy = resolveEffectiveVoiceStrategy({
    requestedMode: voiceSettings?.mode,
    hasSpeechRecognition: Boolean(SpeechRecognitionCtor),
    canCaptureLocal,
    hasLocalWhisper: Boolean(options.hasLocalWhisper),
  });

  let mode: LiveVoiceEngine = strategy.engine;
  const refineWithWhisper = strategy.refineWithWhisper;
  const whisperOnly = strategy.whisperOnly;
  let engineLabel = strategy.engineLabel;
  let active = true;
  let closed = false;
  let stopping = false;

  let recognition: BrowserSpeechRecognitionInstance | null = null;
  let recorder: OfflineVoiceRecorder | null = null;
  let hasRealLevels = false;

  // Web Speech accumulated state across continuous segments & auto-restarts
  let committedSpeech = '';
  let currentRunFinal = '';
  let currentRunInterim = '';
  let syntheticTick = 0;
  let syntheticDecayTimer: ReturnType<typeof setTimeout> | null = null;

  // Local live polling state
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let partialAbortController: AbortController | null = null;
  let partialInFlight = false;
  let localBackendFailedError: string | null = null;
  let latestLocalLiveText = '';

  const emitLiveWebSpeech = () => {
    const combinedFinal = [committedSpeech, currentRunFinal].filter(Boolean).join(' ').trim();
    const cleanedFinal = cleanVoiceTranscript(combinedFinal);
    const interimText = currentRunInterim.trim();
    const composed = composeLiveVoiceText(options.baseText, cleanedFinal, interimText);
    options.onTranscriptChange(composed, {
      finalized: cleanedFinal,
      interim: interimText,
      engine: 'web-speech',
    });
  };

  const pulseSyntheticLevels = () => {
    if (hasRealLevels || closed || !options.onLevels) return;
    syntheticTick += 1;
    options.onLevels(buildSyntheticSpeechLevels(barCount, syntheticTick));
    if (syntheticDecayTimer) clearTimeout(syntheticDecayTimer);
    syntheticDecayTimer = setTimeout(() => {
      if (!hasRealLevels && !closed) {
        options.onLevels?.(new Array<number>(barCount).fill(0));
      }
    }, 360);
  };

  const stopPolling = () => {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (partialAbortController) {
      partialAbortController.abort();
      partialAbortController = null;
    }
    partialInFlight = false;
  };

  const startLocalLivePolling = () => {
    stopPolling();
    pollTimer = setInterval(() => {
      if (!active || stopping || closed || !recorder || partialInFlight || localBackendFailedError) {
        return;
      }
      const snap = recorder.snapshotWav();
      if (!snap.hasNewSpeech || snap.durationMs < 650 || snap.wav.length <= 44) {
        return;
      }
      partialInFlight = true;
      const controller = new AbortController();
      partialAbortController = controller;
      void transcribeOfflineWav(snap.wav, {
        language,
        partial: true,
        whisperCliPath: voiceSettings?.whisperCliPath,
        whisperModelPath: voiceSettings?.whisperModelPath,
        selectedLocalModel: voiceSettings?.selectedLocalModel,
        whisperOnly,
        fetchImpl: options.fetchImpl,
        signal: controller.signal,
      })
        .then((res) => {
          if (!active || stopping || closed) return;
          if (res.text) {
            latestLocalLiveText = res.text;
            const composed = composeLiveVoiceText(options.baseText, '', res.text);
            options.onTranscriptChange(composed, {
              finalized: '',
              interim: res.text,
              engine: 'local-live',
            });
          }
        })
        .catch((err) => {
          if (controller.signal.aborted || !active || stopping || closed) return;
          localBackendFailedError =
            err instanceof Error ? err.message : formatVoiceDictationError(err);
        })
        .finally(() => {
          if (partialAbortController === controller) {
            partialAbortController = null;
          }
          partialInFlight = false;
        });
    }, pollIntervalMs);
  };

  const ensureRecorderStarted = async (optional: boolean): Promise<boolean> => {
    if (recorder) return true;
    if (!canCaptureLocal) return false;
    try {
      recorder = await createRecorderFn({
        barCount,
        onLevels: (bars) => {
          hasRealLevels = true;
          options.onLevels?.(bars);
        },
      });
      return true;
    } catch (err) {
      if (!optional) {
        throw err;
      }
      return false;
    }
  };

  const switchToLocalLiveFallback = async () => {
    if (!active || stopping || closed || mode === 'local-live') return;
    mode = 'local-live';
    if (recognition) {
      try {
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        recognition.abort();
      } catch {
        // Ignore recognition abort errors during fallback
      }
      recognition = null;
    }
    const ok = await ensureRecorderStarted(true);
    if (!ok) {
      closed = true;
      active = false;
      options.onError?.(
        'Live browser speech service is unavailable offline and local microphone capture could not start.',
      );
      options.onStateChange?.('stopped');
      return;
    }
    startLocalLivePolling();
  };

  if (mode === 'web-speech' && SpeechRecognitionCtor) {
    // Best-effort parallel mic waveform + offline fallback buffer (does not block Web Speech if unavailable)
    void ensureRecorderStarted(true);

    const startRecognitionInstance = () => {
      if (!active || stopping || closed || mode !== 'web-speech') return;
      const rec = new SpeechRecognitionCtor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = language;
      if ('maxAlternatives' in rec) {
        rec.maxAlternatives = 1;
      }

      rec.onresult = (event) => {
        if (!active || closed || mode !== 'web-speech') return;
        let runFinal = '';
        let runInterim = '';
        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i];
          const alt = result?.[0];
          const transcript = typeof alt?.transcript === 'string' ? alt.transcript : '';
          if (!transcript) continue;
          if (result.isFinal) {
            runFinal += `${runFinal ? ' ' : ''}${transcript.trim()}`;
          } else {
            runInterim += `${runInterim ? ' ' : ''}${transcript.trim()}`;
          }
        }
        currentRunFinal = runFinal.trim();
        currentRunInterim = runInterim.trim();
        pulseSyntheticLevels();
        emitLiveWebSpeech();
      };

      rec.onerror = (event) => {
        if (!active || closed || mode !== 'web-speech') return;
        const code = String(event?.error || '').trim().toLowerCase();
        if (code === 'aborted' || code === 'no-speech') {
          return;
        }
        if (code === 'network' || code === 'service-not-allowed') {
          if (canCaptureLocal) {
            void switchToLocalLiveFallback();
            return;
          }
        }
        active = false;
        closed = true;
        if (recorder) {
          void recorder.cancel().catch(() => {});
          recorder = null;
        }
        options.onError?.(formatVoiceDictationError(code || event?.message));
        options.onStateChange?.('stopped');
      };

      rec.onend = () => {
        if (!active || stopping || closed || mode !== 'web-speech') return;
        // Browser SpeechRecognition can auto-stop on silence; preserve text and resume seamlessly.
        const flushed = [currentRunFinal, currentRunInterim].filter(Boolean).join(' ').trim();
        if (flushed) {
          committedSpeech = [committedSpeech, flushed].filter(Boolean).join(' ').trim();
          currentRunFinal = '';
          currentRunInterim = '';
          emitLiveWebSpeech();
        }
        try {
          startRecognitionInstance();
        } catch {
          if (canCaptureLocal) {
            void switchToLocalLiveFallback();
          }
        }
      };

      recognition = rec;
      rec.start();
    };

    try {
      startRecognitionInstance();
      options.onStateChange?.('listening');
    } catch (err) {
      if (canCaptureLocal) {
        mode = 'local-live';
        await ensureRecorderStarted(false);
        startLocalLivePolling();
        options.onStateChange?.('listening');
      } else {
        throw err;
      }
    }
  } else {
    mode = 'local-live';
    await ensureRecorderStarted(false);
    startLocalLivePolling();
    options.onStateChange?.('listening');
  }

  return {
    getEngine: () => mode,
    getEngineLabel: () => engineLabel,
    stop: async () => {
      if (closed) {
        return { text: options.baseText, spokenText: '', engine: mode };
      }
      stopping = true;
      active = false;
      stopPolling();
      if (syntheticDecayTimer) {
        clearTimeout(syntheticDecayTimer);
        syntheticDecayTimer = null;
      }

      if (mode === 'web-speech') {
        const rec = recognition;
        recognition = null;
        if (rec) {
          try {
            rec.onresult = null;
            rec.onerror = null;
            rec.onend = null;
            rec.stop();
          } catch {
            // Ignore stop errors
          }
        }
        const rawCombined = [committedSpeech, currentRunFinal, currentRunInterim]
          .filter(Boolean)
          .join(' ')
          .trim();

        let refinedText = '';
        let refinedByWhisper = false;

        if (recorder) {
          const activeRec = recorder;
          recorder = null;
          if (refineWithWhisper) {
            try {
              const captured = await activeRec.stop();
              if (captured.durationMs >= 250 && captured.wav.length > 44) {
                options.onStateChange?.('transcribing');
                const transcribed = await transcribeOfflineWav(captured.wav, {
                  language,
                  whisperCliPath: voiceSettings?.whisperCliPath,
                  whisperModelPath: voiceSettings?.whisperModelPath,
                  selectedLocalModel: voiceSettings?.selectedLocalModel,
                  whisperOnly: true,
                  fetchImpl: options.fetchImpl,
                });
                if (transcribed.text) {
                  refinedText = transcribed.text;
                  refinedByWhisper = true;
                  engineLabel = 'Local Whisper';
                }
              }
            } catch {
              // Seamless fallback: keep the instant Web Speech transcript if local Whisper refinement fails.
            }
          } else {
            await activeRec.cancel().catch(() => {});
          }
        }

        closed = true;
        const chosenRaw = refinedByWhisper ? refinedText : rawCombined;
        const cleanedSpoken = cleanVoiceTranscript(chosenRaw);
        const finalText = mergeVoiceTranscript(options.baseText, chosenRaw);
        options.onTranscriptChange(finalText, {
          finalized: cleanedSpoken,
          interim: '',
          engine: 'web-speech',
          refinedByWhisper,
        });
        options.onStateChange?.('stopped');
        return {
          text: finalText,
          spokenText: cleanedSpoken,
          engine: 'web-speech',
          refinedByWhisper,
        };
      }

      // Local offline live engine finalization (Local Whisper or OS offline fallback)
      const activeRec = recorder;
      recorder = null;
      let finalSpoken = latestLocalLiveText;
      if (activeRec) {
        const captured = await activeRec.stop();
        if (captured.durationMs >= 200 && captured.wav.length > 44) {
          options.onStateChange?.('transcribing');
          try {
            const transcribed = await transcribeOfflineWav(captured.wav, {
              language,
              whisperCliPath: voiceSettings?.whisperCliPath,
              whisperModelPath: voiceSettings?.whisperModelPath,
              selectedLocalModel: voiceSettings?.selectedLocalModel,
              whisperOnly,
              fetchImpl: options.fetchImpl,
            });
            finalSpoken = transcribed.text;
          } catch (err) {
            closed = true;
            options.onStateChange?.('stopped');
            if (latestLocalLiveText) {
              const fallbackText = mergeVoiceTranscript(options.baseText, latestLocalLiveText);
              options.onTranscriptChange(fallbackText, {
                finalized: cleanVoiceTranscript(latestLocalLiveText),
                interim: '',
                engine: 'local-live',
              });
              return {
                text: fallbackText,
                spokenText: cleanVoiceTranscript(latestLocalLiveText),
                engine: 'local-live',
              };
            }
            throw err;
          }
        }
      }

      closed = true;
      const cleanedSpoken = cleanVoiceTranscript(finalSpoken);
      const finalText = mergeVoiceTranscript(options.baseText, finalSpoken);
      options.onTranscriptChange(finalText, {
        finalized: cleanedSpoken,
        interim: '',
        engine: 'local-live',
        refinedByWhisper: whisperOnly,
      });
      options.onStateChange?.('stopped');
      return {
        text: finalText,
        spokenText: cleanedSpoken,
        engine: 'local-live',
        refinedByWhisper: whisperOnly,
      };
    },
    cancel: async () => {
      if (closed) return;
      stopping = true;
      active = false;
      closed = true;
      stopPolling();
      if (syntheticDecayTimer) {
        clearTimeout(syntheticDecayTimer);
        syntheticDecayTimer = null;
      }
      if (recognition) {
        const rec = recognition;
        recognition = null;
        try {
          rec.onresult = null;
          rec.onerror = null;
          rec.onend = null;
          rec.abort();
        } catch {
          // Ignore abort errors
        }
      }
      if (recorder) {
        const activeRec = recorder;
        recorder = null;
        await activeRec.cancel().catch(() => {});
      }
      options.onStateChange?.('stopped');
    },
  };
}
