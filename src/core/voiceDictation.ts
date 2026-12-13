export const VOICE_TARGET_SAMPLE_RATE = 16000;
export const VOICE_WAVEFORM_BAR_COUNT = 16;

export const UNSUPPORTED_VOICE_DICTATION_MESSAGE =
  'Offline voice dictation requires microphone access (navigator.mediaDevices.getUserMedia) and Web Audio API support.';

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
 * Checks whether local microphone capture + Web Audio API are available without
 * relying on cloud SpeechRecognition services.
 */
export function isVoiceDictationSupported(win?: unknown): boolean {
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
 * Downsamples recorded mono PCM chunks and encodes them directly as a 16 kHz 16-bit PCM WAV.
 */
export function encodeWavFromChunks(
  chunks: readonly Float32Array[],
  inputSampleRate: number,
  targetSampleRate = VOICE_TARGET_SAMPLE_RATE,
): Uint8Array {
  const merged = mergeFloat32Chunks(chunks);
  const resampled = downsampleMonoPcm(merged, inputSampleRate, targetSampleRate);
  return encodeWavPcm16(resampled, targetSampleRate);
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
 * Maps microphone/offline transcription error names or codes into clear user-facing messages.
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
      return 'Offline voice dictation could not start. Check your microphone permissions and audio device.';
  }
}

export interface OfflineVoiceRecorder {
  stop: () => Promise<{ wav: Uint8Array; durationMs: number; sampleRate: number }>;
  cancel: () => Promise<void>;
}

/**
 * Starts pure offline microphone capture using `navigator.mediaDevices.getUserMedia`
 * and `AudioContext` (`AnalyserNode`), streaming normalized bar levels for the UI
 * and encoding a 16 kHz 16-bit mono PCM WAV on `stop()`.
 */
export async function createOfflineVoiceRecorder(options: {
  barCount?: number;
  targetSampleRate?: number;
  onLevels?: (bars: number[]) => void;
}): Promise<OfflineVoiceRecorder> {
  const barCount = options.barCount ?? VOICE_WAVEFORM_BAR_COUNT;
  const targetSampleRate = options.targetSampleRate ?? VOICE_TARGET_SAMPLE_RATE;

  if (!isVoiceDictationSupported()) {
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

  processor.onaudioprocess = (event: AudioProcessingEvent) => {
    if (stopped) return;
    const channelData = event.inputBuffer.getChannelData(0);
    if (channelData && channelData.length > 0) {
      chunks.push(new Float32Array(channelData));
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
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
  },
): Promise<{ text: string; engine?: string }> {
  const fetchFn = options?.fetchImpl ?? fetch;
  const langQuery = options?.language?.trim()
    ? `?lang=${encodeURIComponent(options.language.trim())}`
    : '';
  const bodyBuffer = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) as ArrayBuffer;

  const response = await fetchFn(`/api/voice/transcribe${langQuery}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'audio/wav',
    },
    body: bodyBuffer,
    signal: options?.signal,
  });

  const payload = (await response.json().catch(() => null)) as {
    ok?: boolean;
    text?: string;
    engine?: string;
    error?: string;
  } | null;

  if (!response.ok || !payload?.ok) {
    throw new Error(payload?.error || `Offline transcription failed (HTTP ${response.status}).`);
  }

  return {
    text: cleanVoiceTranscript(payload.text ?? ''),
    engine: payload.engine,
  };
}
