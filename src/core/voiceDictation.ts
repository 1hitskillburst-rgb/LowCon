export interface SpeechRecognitionAlternativeLike {
  transcript?: string;
  confidence?: number;
}

export interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

export interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<SpeechRecognitionResultLike | undefined>;
}

export interface SpeechRecognitionErrorEventLike {
  error?: string;
  message?: string;
}

export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export type SpeechRecognitionConstructorLike = new () => SpeechRecognitionLike;

export const UNSUPPORTED_VOICE_DICTATION_MESSAGE =
  'Voice dictation is not supported in this browser or runtime. Use Chromium, Chrome, or Edge with SpeechRecognition enabled.';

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
 * Extracts finalized and interim transcript strings from a Web Speech API result list
 * starting at `startIndex`.
 */
export function extractSpeechRecognitionTranscript(
  results: ArrayLike<SpeechRecognitionResultLike | undefined> | null | undefined,
  startIndex = 0,
): {
  finalTranscript: string;
  interimTranscript: string;
  combinedTranscript: string;
} {
  if (!results || typeof results.length !== 'number') {
    return { finalTranscript: '', interimTranscript: '', combinedTranscript: '' };
  }

  const finalParts: string[] = [];
  const interimParts: string[] = [];
  const begin = Math.max(0, startIndex);

  for (let i = begin; i < results.length; i++) {
    const item = results[i];
    const transcript = item?.[0]?.transcript?.trim();
    if (!transcript) continue;
    if (item?.isFinal) {
      finalParts.push(transcript);
    } else {
      interimParts.push(transcript);
    }
  }

  const finalTranscript = finalParts.join(' ');
  const interimTranscript = interimParts.join(' ');
  const combinedTranscript = [finalTranscript, interimTranscript].filter(Boolean).join(' ');

  return {
    finalTranscript,
    interimTranscript,
    combinedTranscript,
  };
}

/**
 * Resolves the browser's SpeechRecognition or webkitSpeechRecognition constructor safely.
 */
export function getSpeechRecognitionConstructor(
  win?: unknown,
): SpeechRecognitionConstructorLike | null {
  const target =
    win !== undefined ? win : typeof window !== 'undefined' ? window : undefined;
  if (!target || typeof target !== 'object') return null;

  const record = target as {
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  };
  const ctor = record.SpeechRecognition ?? record.webkitSpeechRecognition;
  return typeof ctor === 'function' ? (ctor as SpeechRecognitionConstructorLike) : null;
}

export function isVoiceDictationSupported(win?: unknown): boolean {
  return getSpeechRecognitionConstructor(win) !== null;
}

/**
 * Maps Web Speech API error codes into clear user-facing fallback messages.
 * Returns empty string for benign user-aborted stops.
 */
export function formatVoiceDictationError(errorCode?: string): string {
  switch (errorCode) {
    case 'aborted':
      return '';
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission was denied. Allow microphone access in your browser or OS settings and try again.';
    case 'audio-capture':
      return 'No microphone was detected. Connect a microphone and try again.';
    case 'network':
      return 'Speech recognition could not reach the browser speech service. Check your connection or browser support.';
    case 'no-speech':
      return 'No speech was detected. Try speaking closer to your microphone.';
    default:
      return 'Voice dictation could not start. Check your microphone permissions and browser support.';
  }
}
