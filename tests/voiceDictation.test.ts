import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApiApp } from '../server.ts';
import { VoiceDictationSettingsSection } from '../src/components/views/VoiceDictationSettingsSection.tsx';
import {
  cleanVoiceTranscript,
  composeLiveVoiceText,
  computeVoiceSampleAmplitude,
  createLiveVoiceSession,
  downsampleMonoPcm,
  encodeWavFromChunks,
  encodeWavPcm16,
  fetchVoiceEngineStatus,
  formatVoiceDictationError,
  getAudioLevelBars,
  isVoiceDictationSupported,
  mergeFloat32Chunks,
  mergeVoiceTranscript,
  normalizePcmForSpeech,
  pushVoiceTimelineSample,
  resolveEffectiveVoiceStrategy,
  transcribeOfflineWav,
  UNSUPPORTED_VOICE_DICTATION_MESSAGE,
  VOICE_TARGET_SAMPLE_RATE,
  VOICE_TIMELINE_BAR_COUNT,
  VOICE_WAVEFORM_BAR_COUNT,
  type BrowserSpeechRecognitionInstance,
} from '../src/core/voiceDictation.ts';

const require = createRequire(import.meta.url);
const voiceTranscribe = require('../desktop/voiceTranscribe.cjs') as {
  MAX_VOICE_WAV_BYTES: number;
  isValidWavBuffer: (buf: Buffer) => boolean;
  normalizeLanguageCode: (rawLang?: string) => string;
  validateWhisperCliPath: (rawPath?: string) => {
    provided: boolean;
    valid: boolean;
    resolved: string | null;
    error: string | null;
  };
  validateWhisperModelPath: (rawPath?: string) => {
    provided: boolean;
    valid: boolean;
    resolved: string | null;
    engine: string | null;
    sizeBytes: number;
    error: string | null;
  };
  findCachedWhisperModels: (homeDir?: string) => {
    cacheDir: string;
    ptModels: string[];
    binModels: string[];
  };
  buildWindowsSpeechPsScript: () => string;
  getVoiceEngineStatus: (
    optionsOrHomeDir?:
      | string
      | {
          homeDir?: string;
          whisperCliPath?: string;
          whisperModelPath?: string;
          selectedLocalModel?: string;
        },
  ) => {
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
    models: Array<{
      id: string;
      label: string;
      engine: 'whisper-cli' | 'faster-whisper' | 'whisper-python';
      path: string;
      sizeBytes: number;
      ready: boolean;
      custom?: boolean;
    }>;
    cacheDir: string;
    platform: string;
  };
  transcribeWavBuffer: (
    wavBuffer: Buffer,
    options?: {
      language?: string;
      timeoutMs?: number;
      homeDir?: string;
      whisperCliPath?: string;
      whisperModelPath?: string;
      selectedLocalModel?: string;
      whisperOnly?: boolean;
    },
  ) => Promise<{ ok: boolean; text?: string; engine?: string; modelLabel?: string; error?: string }>;
};

test('cleanVoiceTranscript strips spoken hesitation fillers and normalizes spacing and punctuation', () => {
  assert.equal(cleanVoiceTranscript(''), '');
  assert.equal(cleanVoiceTranscript('   '), '');
  assert.equal(cleanVoiceTranscript('uh'), '');
  assert.equal(cleanVoiceTranscript('uhh, umm, er, erm, hmm, ah'), '');
  assert.equal(cleanVoiceTranscript('Um, uh.'), '');

  assert.equal(cleanVoiceTranscript('um hello world'), 'hello world');
  assert.equal(cleanVoiceTranscript('Um, hello world'), 'Hello world');
  assert.equal(cleanVoiceTranscript('Uh... can you help me?'), 'Can you help me?');
  assert.equal(cleanVoiceTranscript('Um, uh, er, let us begin'), 'Let us begin');

  assert.equal(cleanVoiceTranscript('Hello, um, world'), 'Hello, world');
  assert.equal(cleanVoiceTranscript('Hello um world'), 'Hello world');
  assert.equal(cleanVoiceTranscript('Hello, um.'), 'Hello.');
  assert.equal(cleanVoiceTranscript('Hello, um'), 'Hello');
  assert.equal(cleanVoiceTranscript('First sentence. Uh, second sentence.'), 'First sentence. Second sentence.');
  assert.equal(cleanVoiceTranscript('First sentence! Erm, what next?'), 'First sentence! What next?');
  assert.equal(
    cleanVoiceTranscript('I need, uh, three apples, um, two pears, and ah, one banana.'),
    'I need, three apples, two pears, and one banana.',
  );
  assert.equal(cleanVoiceTranscript('Wait... uh, let me think'), 'Wait... let me think');
  assert.equal(cleanVoiceTranscript('Hmm let me check ahhh yes'), 'Let me check yes');
  assert.equal(cleanVoiceTranscript('hmm let me check ahhh yes'), 'let me check yes');
});

test('cleanVoiceTranscript keeps real words, hyphenated words, acronyms, decimals, and code tokens intact', () => {
  assert.equal(
    cleanVoiceTranscript('The umbrella is uh on the summer terrace'),
    'The umbrella is on the summer terrace',
  );
  assert.equal(
    cleanVoiceTranscript('I made an error in term one while humming ahead'),
    'I made an error in term one while humming ahead',
  );
  assert.equal(cleanVoiceTranscript('It was uh-oh in the system'), 'It was uh-oh in the system');
  assert.equal(
    cleanVoiceTranscript('Check the ER report and uh the ICU chart'),
    'Check the ER report and the ICU chart',
  );
  assert.equal(
    cleanVoiceTranscript('Compare 3.14 and uh 10:30 in ChatView.tsx'),
    'Compare 3.14 and 10:30 in ChatView.tsx',
  );
  assert.equal(
    cleanVoiceTranscript('Check (uh) this and call fn()'),
    'Check this and call fn()',
  );
});

test('mergeVoiceTranscript appends cleaned speech cleanly to existing composer text', () => {
  assert.equal(mergeVoiceTranscript('', 'Um, write a unit test'), 'Write a unit test');
  assert.equal(mergeVoiceTranscript('   ', 'uh hello'), 'hello');
  assert.equal(
    mergeVoiceTranscript('Please explain', 'uh how React works'),
    'Please explain how React works',
  );
  assert.equal(
    mergeVoiceTranscript('Please explain ', 'um how React works'),
    'Please explain how React works',
  );
  assert.equal(
    mergeVoiceTranscript('Line one\n', 'uh line two'),
    'Line one\nline two',
  );
  assert.equal(mergeVoiceTranscript('Existing text', 'uh, umm.'), 'Existing text');
});

test('offline mic capture detection, downsampling, and 16kHz 16-bit PCM WAV encoding work cleanly', () => {
  class FakeAudioContext {}
  assert.equal(isVoiceDictationSupported({}), false);
  assert.equal(
    isVoiceDictationSupported({
      navigator: { mediaDevices: { getUserMedia: async () => ({}) } },
    }),
    false,
  );
  assert.equal(
    isVoiceDictationSupported({
      navigator: { mediaDevices: { getUserMedia: async () => ({}) } },
      AudioContext: FakeAudioContext,
    }),
    true,
  );
  assert.equal(
    isVoiceDictationSupported({
      navigator: { mediaDevices: { getUserMedia: async () => ({}) } },
      webkitAudioContext: FakeAudioContext,
    }),
    true,
  );
  assert.match(UNSUPPORTED_VOICE_DICTATION_MESSAGE, /getUserMedia/i);

  const chunks = [new Float32Array([0, 0.5, -0.5]), new Float32Array([1, -1, 0.25])];
  const merged = mergeFloat32Chunks(chunks);
  assert.equal(merged.length, 6);
  assert.equal(merged[3], 1);

  // 48 kHz -> 16 kHz (3:1 downsampling)
  const samples48k = new Float32Array(480);
  for (let i = 0; i < samples48k.length; i++) {
    samples48k[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5;
  }
  const downsampled = downsampleMonoPcm(samples48k, 48000, VOICE_TARGET_SAMPLE_RATE);
  assert.equal(downsampled.length, 160);

  const wavBytes = encodeWavFromChunks([samples48k], 48000, VOICE_TARGET_SAMPLE_RATE);
  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  assert.equal(Buffer.from(wavBytes.subarray(0, 4)).toString('ascii'), 'RIFF');
  assert.equal(Buffer.from(wavBytes.subarray(8, 12)).toString('ascii'), 'WAVE');
  assert.equal(Buffer.from(wavBytes.subarray(12, 16)).toString('ascii'), 'fmt ');
  assert.equal(view.getUint16(20, true), 1); // PCM
  assert.equal(view.getUint16(22, true), 1); // Mono
  assert.equal(view.getUint32(24, true), 16000); // 16 kHz
  assert.equal(view.getUint16(34, true), 16); // 16-bit
  assert.equal(Buffer.from(wavBytes.subarray(36, 40)).toString('ascii'), 'data');
  assert.equal(view.getUint32(40, true), 160 * 2);
  assert.equal(wavBytes.length, 44 + 160 * 2);

  // Clamping out-of-range samples
  const clampedWav = encodeWavPcm16(new Float32Array([2.5, -3.0]), 16000);
  const clampedView = new DataView(clampedWav.buffer, clampedWav.byteOffset, clampedWav.byteLength);
  assert.equal(clampedView.getInt16(44, true), 32767);
  assert.equal(clampedView.getInt16(46, true), -32768);
});

test('getAudioLevelBars collapses silence to baseline dots and scales speech peaks cleanly', () => {
  const quietFreq = new Uint8Array(64).fill(3);
  const quietBars = getAudioLevelBars(quietFreq, VOICE_WAVEFORM_BAR_COUNT, { mode: 'frequency' });
  assert.equal(quietBars.length, VOICE_WAVEFORM_BAR_COUNT);
  assert.ok(quietBars.every((v) => v === 0));

  const loudFreq = new Uint8Array(64).fill(0);
  for (let i = 1; i < 32; i++) {
    loudFreq[i] = (i % 4) * 60 + 40;
  }
  const loudBars = getAudioLevelBars(loudFreq, VOICE_WAVEFORM_BAR_COUNT, { mode: 'frequency' });
  assert.equal(loudBars.length, VOICE_WAVEFORM_BAR_COUNT);
  assert.ok(loudBars.some((v) => v > 0.3));
  assert.ok(loudBars.every((v) => v >= 0 && v <= 1));

  const quietTime = new Uint8Array(128).fill(128);
  assert.ok(getAudioLevelBars(quietTime, 14, { mode: 'time' }).every((v) => v === 0));

  const activeTime = new Uint8Array(128).fill(128);
  for (let i = 0; i < 64; i++) {
    activeTime[i] = i % 2 === 0 ? 220 : 36;
  }
  const timeBars = getAudioLevelBars(activeTime, 14, { mode: 'time' });
  assert.equal(timeBars.length, 14);
  assert.ok(timeBars.slice(0, 6).every((v) => v > 0.4));
  assert.ok(timeBars.slice(8).every((v) => v === 0));
});

test('formatVoiceDictationError and transcribeOfflineWav handle errors and clean transcripts', async () => {
  assert.equal(formatVoiceDictationError('aborted'), '');
  assert.equal(formatVoiceDictationError({ name: 'AbortError' }), '');
  assert.match(formatVoiceDictationError({ name: 'NotAllowedError' }), /permission was denied/i);
  assert.match(formatVoiceDictationError({ name: 'NotFoundError' }), /No microphone was detected/i);
  assert.match(formatVoiceDictationError({ name: 'NotReadableError' }), /in use/i);
  assert.match(formatVoiceDictationError('no-speech'), /No speech was detected/i);
  assert.match(formatVoiceDictationError(new Error('Custom mic error')), /Custom mic error/);

  let capturedUrl = '';
  let capturedContentType = '';
  let capturedByteLength = 0;
  const wav = encodeWavPcm16(new Float32Array(160), 16000);

  const res = await transcribeOfflineWav(wav, {
    language: 'en-US',
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedContentType =
        (init?.headers as Record<string, string>)['Content-Type'] ?? '';
      capturedByteLength = (init?.body as ArrayBuffer).byteLength;
      return new Response(
        JSON.stringify({ ok: true, text: 'Um, hello, uh, offline world.', engine: 'windows-speech' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch,
  });

  assert.equal(capturedUrl, '/api/voice/transcribe?lang=en-US');
  assert.equal(capturedContentType, 'audio/wav');
  assert.equal(capturedByteLength, wav.length);
  assert.equal(res.text, 'Hello, offline world.');
  assert.equal(res.engine, 'windows-speech');
});

test('desktop/voiceTranscribe.cjs validates WAV, checks local Whisper cache only, cleans temp files, and runs /api/voice/transcribe route safely', async () => {
  assert.equal(voiceTranscribe.isValidWavBuffer(Buffer.alloc(0)), false);
  assert.equal(voiceTranscribe.isValidWavBuffer(Buffer.from('NOT_A_WAV_FILE_HEADER_12345678901234567890')), false);

  const silentWav = Buffer.from(encodeWavPcm16(new Float32Array(3200), 16000));
  assert.equal(voiceTranscribe.isValidWavBuffer(silentWav), true);

  // Local cache inspection without network access
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-whisper-test-'));
  try {
    const cacheDir = path.join(fakeHome, '.cache', 'whisper');
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(path.join(cacheDir, 'base.en.pt'), Buffer.from('stub'));
    const found = voiceTranscribe.findCachedWhisperModels(fakeHome);
    assert.equal(found.ptModels.length, 1);
    assert.ok(found.ptModels[0].endsWith('base.en.pt'));
  } finally {
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }

  const invalidRes = await voiceTranscribe.transcribeWavBuffer(Buffer.from('invalid'));
  assert.equal(invalidRes.ok, false);

  const tooBigErrRes = await voiceTranscribe.transcribeWavBuffer(
    Buffer.alloc(voiceTranscribe.MAX_VOICE_WAV_BYTES + 1),
  );
  assert.equal(tooBigErrRes.ok, false);
  assert.match(tooBigErrRes.error ?? '', /20MB/i);

  // Test HTTP route /api/voice/transcribe in server.ts
  const app = createApiApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Blocks cross-site Sec-Fetch-Site
    const crossSiteResp = await fetch(`${baseUrl}/api/voice/transcribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/wav',
        'Sec-Fetch-Site': 'cross-site',
      },
      body: silentWav,
    });
    assert.equal(crossSiteResp.status, 403);

    // Blocks cross-origin Origin
    const crossOriginResp = await fetch(`${baseUrl}/api/voice/transcribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'audio/wav',
        Origin: 'https://evil.example',
      },
      body: silentWav,
    });
    assert.equal(crossOriginResp.status, 403);

    // Rejects unsupported Content-Type
    const badTypeResp = await fetch(`${baseUrl}/api/voice/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'hello',
    });
    assert.equal(badTypeResp.status, 415);

    // Rejects non-WAV payload
    const badWavResp = await fetch(`${baseUrl}/api/voice/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: Buffer.from('not-a-valid-wav-payload-12345678901234567890'),
    });
    assert.equal(badWavResp.status, 400);

    // On Windows, verifies real zero-install System.Speech offline fallback end-to-end
    // Isolate PATH/HOME/HF_HOME so a locally installed whisper-cli or cached model cannot bypass the fallback test
    if (process.platform === 'win32') {
      const fakeFallbackHome = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-voice-fallback-'));
      const savedEnv = {
        PATH: process.env.PATH,
        LOWCON_WHISPER_CLI: process.env.LOWCON_WHISPER_CLI,
        USERPROFILE: process.env.USERPROFILE,
        HOME: process.env.HOME,
        HF_HOME: process.env.HF_HOME,
      };
      try {
        process.env.PATH = path.join(
          process.env.SystemRoot || 'C:\\Windows',
          'System32',
          'WindowsPowerShell',
          'v1.0',
        );
        process.env.LOWCON_WHISPER_CLI = '';
        process.env.USERPROFILE = fakeFallbackHome;
        process.env.HOME = fakeFallbackHome;
        process.env.HF_HOME = path.join(fakeFallbackHome, '.cache', 'huggingface');

        const beforeTmpCount = fs
          .readdirSync(os.tmpdir())
          .filter((name) => name.startsWith('lowcon-voice-')).length;
        const okResp = await fetch(`${baseUrl}/api/voice/transcribe?lang=en-US`, {
          method: 'POST',
          headers: { 'Content-Type': 'audio/wav' },
          body: silentWav,
        });
        const okJson = (await okResp.json()) as {
          ok: boolean;
          text?: string;
          engine?: string;
          error?: string;
        };
        if (okResp.status === 200) {
          assert.equal(okJson.ok, true);
          assert.equal(typeof okJson.text, 'string');
          assert.equal(okJson.engine, 'windows-speech');
        } else {
          // Headless Windows Server CI runners often lack System.Speech recognizers or audio services
          assert.equal(okResp.status, 500);
          assert.equal(okJson.ok, false);
          assert.match(okJson.error ?? '', /Offline speech transcription unavailable|No offline Windows Speech Recognition recognizer/i);
        }

        const afterTmpCount = fs
          .readdirSync(os.tmpdir())
          .filter((name) => name.startsWith('lowcon-voice-')).length;
        assert.equal(afterTmpCount, beforeTmpCount);
      } finally {
        for (const [key, value] of Object.entries(savedEnv)) {
          if (value === undefined) {
            delete process.env[key];
          } else {
            process.env[key] = value;
          }
        }
        fs.rmSync(fakeFallbackHome, { recursive: true, force: true });
      }
    }

    // GET /api/voice/status returns local engine capability info cleanly
    const statusResp = await fetch(`${baseUrl}/api/voice/status`);
    assert.equal(statusResp.status, 200);
    const statusJson = (await statusResp.json()) as {
      ok: boolean;
      available: boolean;
      engines: string[];
      platform: string;
    };
    assert.equal(statusJson.ok, true);
    assert.equal(typeof statusJson.available, 'boolean');
    assert.ok(Array.isArray(statusJson.engines));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('normalizePcmForSpeech boosts quiet speech safely and leaves silence untouched', () => {
  // Pure room noise / silence stays unchanged
  const quietNoise = new Float32Array([0.001, -0.002, 0.0005, 0]);
  const normNoise = normalizePcmForSpeech(quietNoise);
  assert.ok(Math.abs(normNoise[1] - -0.002) < 1e-6);

  // Quiet microphone speech (0.08 peak) gets boosted toward 0.75 peak
  const quietSpeech = new Float32Array([0, 0.08, -0.04, 0.02]);
  const normSpeech = normalizePcmForSpeech(quietSpeech);
  assert.ok(Math.abs(normSpeech[1] - 0.75) < 1e-3);
  assert.ok(Math.abs(normSpeech[2] - -0.375) < 1e-3);

  // Already loud speech stays clamped inside [-1, 1]
  const loudSpeech = new Float32Array([0.9, -0.85]);
  const normLoud = normalizePcmForSpeech(loudSpeech);
  assert.ok(Math.abs(normLoud[0] - 0.9) < 1e-6);
});

test('composeLiveVoiceText and createLiveVoiceSession stream words live via Web Speech and fall back seamlessly offline', async () => {
  assert.equal(composeLiveVoiceText('', 'Hello', 'world'), 'Hello world');
  assert.equal(composeLiveVoiceText('Draft:', 'write tests', 'now'), 'Draft: write tests now');
  assert.equal(composeLiveVoiceText('Line 1\n', '', 'hello'), 'Line 1\nhello');
  assert.equal(composeLiveVoiceText('Keep me', '', ''), 'Keep me');

  // 1. Live Web Speech streaming into type bar
  const instances: FakeSpeechRecognition[] = [];
  class FakeSpeechRecognition implements BrowserSpeechRecognitionInstance {
    continuous = false;
    interimResults = false;
    lang = '';
    maxAlternatives = 1;
    onstart: (() => void) | null = null;
    onresult: ((event: { results: ArrayLike<{ isFinal: boolean; length: number; [i: number]: { transcript: string } }> }) => void) | null = null;
    onerror: ((event: { error?: string; message?: string }) => void) | null = null;
    onend: (() => void) | null = null;
    started = false;
    stopped = false;
    aborted = false;
    constructor() {
      instances.push(this);
    }
    start() {
      this.started = true;
      this.onstart?.();
    }
    stop() {
      this.stopped = true;
    }
    abort() {
      this.aborted = true;
    }
  }

  assert.equal(isVoiceDictationSupported({ SpeechRecognition: FakeSpeechRecognition }), true);

  const updates: string[] = [];
  const session = await createLiveVoiceSession({
    baseText: 'Please explain',
    language: 'en-US',
    win: { SpeechRecognition: FakeSpeechRecognition },
    onTranscriptChange: (fullText) => updates.push(fullText),
  });

  assert.equal(session.getEngine(), 'web-speech');
  assert.equal(instances.length, 1);
  assert.equal(instances[0].continuous, true);
  assert.equal(instances[0].interimResults, true);

  // Live interim word arrives immediately
  instances[0].onresult?.({
    results: [{ isFinal: false, length: 1, 0: { transcript: 'how gravity' } }],
  });
  assert.equal(updates[updates.length - 1], 'Please explain how gravity');

  // Segment finalizes and next interim words arrive
  instances[0].onresult?.({
    results: [
      { isFinal: true, length: 1, 0: { transcript: 'um how gravity works' } },
      { isFinal: false, length: 1, 0: { transcript: 'in space' } },
    ],
  });
  assert.equal(updates[updates.length - 1], 'Please explain how gravity works in space');

  // Stop cleans fillers and finalizes
  const finalResult = await session.stop();
  assert.equal(finalResult.text, 'Please explain how gravity works in space');
  assert.equal(finalResult.spokenText, 'how gravity works in space');
  assert.equal(instances[0].stopped, true);

  // 2. Seamless automatic fallback to local live offline STT when Web Speech hits 'network' (Electron sandbox)
  const fallbackUpdates: string[] = [];
  const sampleWav = encodeWavPcm16(new Float32Array(1600), 16000);
  let snapshotHasSpeech = true;
  let partialCalled = false;
  let finalCalled = false;

  const fallbackSession = await createLiveVoiceSession({
    baseText: 'Note:',
    language: 'en-US',
    livePollIntervalMs: 25,
    win: { SpeechRecognition: FakeSpeechRecognition },
    createRecorder: async () => ({
      snapshotWav: () => {
        const res = {
          wav: sampleWav,
          hasNewSpeech: snapshotHasSpeech,
          hasAnyAudio: true,
          durationMs: 1200,
          sampleRate: 16000,
        };
        snapshotHasSpeech = false;
        return res;
      },
      stop: async () => ({ wav: sampleWav, durationMs: 1400, sampleRate: 16000 }),
      cancel: async () => {},
    }),
    fetchImpl: (async (url: RequestInfo | URL) => {
      const urlStr = String(url);
      if (urlStr.includes('partial=1')) {
        partialCalled = true;
        return new Response(JSON.stringify({ ok: true, text: 'testing live', engine: 'whisper-cli' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      finalCalled = true;
      return new Response(
        JSON.stringify({ ok: true, text: 'uh testing live offline fallback', engine: 'whisper-cli' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch,
    onTranscriptChange: (fullText) => fallbackUpdates.push(fullText),
  });

  // Simulate Electron blocking Google Web Speech with a 'network' error
  const activeRec = instances[instances.length - 1];
  activeRec.onerror?.({ error: 'network' });
  await new Promise((r) => setTimeout(r, 70));

  assert.equal(fallbackSession.getEngine(), 'local-live');
  assert.equal(partialCalled, true);
  assert.ok(fallbackUpdates.includes('Note: testing live'));

  const stoppedFallback = await fallbackSession.stop();
  assert.equal(finalCalled, true);
  assert.equal(stoppedFallback.text, 'Note: testing live offline fallback');
});

test('Windows System.Speech script uses event-driven RecognizeAsync(Multiple) instead of synchronous Recognize()', () => {
  const ps = voiceTranscribe.buildWindowsSpeechPsScript();
  assert.match(ps, /RecognizeAsync\(\[System\.Speech\.Recognition\.RecognizeMode\]::Multiple\)/);
  assert.match(ps, /SpeechRecognized/);
  assert.match(ps, /RecognizeCompleted/);
  assert.equal(ps.includes('$engine.Recognize()'), false);
});

test('validateWhisperCliPath and validateWhisperModelPath enforce strict allowlists and reject arbitrary executables', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-whisper-sec-'));
  try {
    const fakeShell = path.join(tmpDir, 'sh');
    const fakeCli = path.join(tmpDir, 'whisper-cli');
    const fakeBin = path.join(tmpDir, 'ggml-base.en.bin');
    const fakeTxt = path.join(tmpDir, 'notes.txt');
    const fwDir = path.join(tmpDir, 'faster-whisper-small.en');
    const emptyDir = path.join(tmpDir, 'empty-dir');

    fs.writeFileSync(fakeShell, 'not-whisper');
    fs.writeFileSync(fakeCli, 'whisper-binary');
    fs.writeFileSync(fakeBin, Buffer.alloc(1024));
    fs.writeFileSync(fakeTxt, 'hello');
    fs.mkdirSync(fwDir);
    fs.writeFileSync(path.join(fwDir, 'model.bin'), Buffer.alloc(2048));
    fs.mkdirSync(emptyDir);

    // Reject arbitrary binary names and null bytes
    const badShell = voiceTranscribe.validateWhisperCliPath(fakeShell);
    assert.equal(badShell.valid, false);
    assert.match(badShell.error ?? '', /whisper-cli/i);

    const badNull = voiceTranscribe.validateWhisperCliPath(`${fakeCli}\0evil`);
    assert.equal(badNull.valid, false);

    // Accept valid whisper-cli file
    const okCli = voiceTranscribe.validateWhisperCliPath(fakeCli);
    assert.equal(okCli.valid, true);
    assert.equal(okCli.resolved, path.resolve(fakeCli));

    // Reject non-.bin/.pt files and empty directories
    const badModel = voiceTranscribe.validateWhisperModelPath(fakeTxt);
    assert.equal(badModel.valid, false);
    const badDir = voiceTranscribe.validateWhisperModelPath(emptyDir);
    assert.equal(badDir.valid, false);

    // Accept valid .bin and faster-whisper folder
    const okBin = voiceTranscribe.validateWhisperModelPath(fakeBin);
    assert.equal(okBin.valid, true);
    assert.equal(okBin.engine, 'whisper-cli');
    assert.equal(okBin.sizeBytes, 1024);

    const okFw = voiceTranscribe.validateWhisperModelPath(fwDir);
    assert.equal(okFw.valid, true);
    assert.equal(okFw.engine, 'faster-whisper');
    assert.equal(okFw.sizeBytes, 2048);

    // getVoiceEngineStatus surfaces discovered model + ready flag when both CLI and .bin are supplied
    const status = voiceTranscribe.getVoiceEngineStatus({
      homeDir: tmpDir,
      whisperCliPath: fakeCli,
      whisperModelPath: fakeBin,
    });
    assert.equal(status.hasWhisper, true);
    assert.equal(status.preferredEngine, 'whisper-cli');
    assert.equal(status.selectedModelLabel, 'base.en (GGML)');
    assert.equal(status.cliError, null);
    assert.equal(status.modelError, null);
    assert.ok(status.models.some((m) => m.ready && m.path === path.resolve(fakeBin)));

    // Invalid custom CLI reports cliError cleanly without throwing
    const badStatus = voiceTranscribe.getVoiceEngineStatus({
      homeDir: tmpDir,
      whisperCliPath: fakeShell,
      whisperModelPath: fakeBin,
    });
    assert.equal(badStatus.hasWhisper, false);
    assert.match(badStatus.cliError ?? '', /whisper-cli/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveEffectiveVoiceStrategy and hybrid live + local Whisper session refine transcript on stop', async () => {
  assert.deepEqual(
    resolveEffectiveVoiceStrategy({
      requestedMode: 'auto',
      hasSpeechRecognition: true,
      canCaptureLocal: true,
      hasLocalWhisper: true,
    }),
    {
      engine: 'web-speech',
      refineWithWhisper: true,
      whisperOnly: true,
      engineLabel: 'Live + Local Whisper',
    },
  );

  assert.deepEqual(
    resolveEffectiveVoiceStrategy({
      requestedMode: 'local_whisper',
      hasSpeechRecognition: true,
      canCaptureLocal: true,
      hasLocalWhisper: false,
    }),
    {
      engine: 'local-live',
      refineWithWhisper: false,
      whisperOnly: true,
      engineLabel: 'Local Whisper',
    },
  );

  assert.deepEqual(
    resolveEffectiveVoiceStrategy({
      requestedMode: 'browser',
      hasSpeechRecognition: true,
      canCaptureLocal: true,
      hasLocalWhisper: true,
    }),
    {
      engine: 'web-speech',
      refineWithWhisper: false,
      whisperOnly: false,
      engineLabel: 'Browser Live',
    },
  );

  // Hybrid Live + Local Whisper: Web Speech streams instant draft, Whisper refines on stop()
  const instances: FakeHybridRecognition[] = [];
  class FakeHybridRecognition implements BrowserSpeechRecognitionInstance {
    continuous = false;
    interimResults = false;
    lang = '';
    maxAlternatives = 1;
    onstart: (() => void) | null = null;
    onresult: ((event: { results: ArrayLike<{ isFinal: boolean; length: number; [i: number]: { transcript: string } }> }) => void) | null = null;
    onerror: ((event: { error?: string; message?: string }) => void) | null = null;
    onend: (() => void) | null = null;
    constructor() {
      instances.push(this);
    }
    start() {
      this.onstart?.();
    }
    stop() {}
    abort() {}
  }

  const sampleWav = encodeWavPcm16(new Float32Array(2400), 16000);
  const updates: string[] = [];
  let capturedHeaders: Record<string, string> = {};

  const hybridSession = await createLiveVoiceSession({
    baseText: 'Fix',
    voiceSettings: {
      mode: 'auto',
      whisperCliPath: '/opt/whisper/whisper-cli',
      whisperModelPath: '/opt/whisper/ggml-base.en.bin',
      language: 'en-US',
    },
    hasLocalWhisper: true,
    win: { SpeechRecognition: FakeHybridRecognition },
    createRecorder: async () => ({
      snapshotWav: () => ({
        wav: sampleWav,
        hasNewSpeech: false,
        hasAnyAudio: true,
        durationMs: 1200,
        sampleRate: 16000,
      }),
      stop: async () => ({ wav: sampleWav, durationMs: 1600, sampleRate: 16000 }),
      cancel: async () => {},
    }),
    fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      return new Response(
        JSON.stringify({
          ok: true,
          text: 'the TypeScript WebSocket reconnect bug.',
          engine: 'whisper-cli',
          modelLabel: 'base.en (GGML)',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch,
    onTranscriptChange: (text) => updates.push(text),
  });

  assert.equal(hybridSession.getEngineLabel(), 'Live + Local Whisper');

  // Instant rough Web Speech preview streams directly to the type bar
  instances[0].onresult?.({
    results: [{ isFinal: false, length: 1, 0: { transcript: 'the type script web socket' } }],
  });
  assert.equal(updates[updates.length - 1], 'Fix the type script web socket');

  // On Finish, local Whisper refines the rough preview with exact technical spelling & punctuation
  const finalHybrid = await hybridSession.stop();
  assert.equal(finalHybrid.refinedByWhisper, true);
  assert.equal(finalHybrid.text, 'Fix the TypeScript WebSocket reconnect bug.');
  assert.equal(capturedHeaders['x-voice-cli-path'], '/opt/whisper/whisper-cli');
  assert.equal(capturedHeaders['x-voice-model-path'], '/opt/whisper/ggml-base.en.bin');
  assert.equal(capturedHeaders['x-voice-whisper-only'], '1');
});

test('/api/voice/status blocks cross-site requests and VoiceDictationSettingsSection renders status cleanly', async () => {
  const app = createApiApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const crossSiteRes = await fetch(`${baseUrl}/api/voice/status`, {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(crossSiteRes.status, 403);

    const status = await fetchVoiceEngineStatus({
      fetchImpl: ((input: RequestInfo | URL, init?: RequestInit) =>
        fetch(`${baseUrl}${String(input)}`, init)) as typeof fetch,
    });
    assert.ok(status);
    assert.equal(typeof status.hasWhisper, 'boolean');
    assert.ok(Array.isArray(status.models));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // SSR render with Whisper installed
  const readyHtml = renderToStaticMarkup(
    React.createElement(VoiceDictationSettingsSection, {
      settings: { mode: 'auto' },
      onUpdateVoiceDictation: () => {},
      initialStatus: {
        available: true,
        hasWhisper: true,
        engines: ['whisper-cli'],
        preferredEngine: 'whisper-cli',
        selectedModelId: '/models/ggml-base.en.bin',
        selectedModelLabel: 'base.en (GGML)',
        cliPath: '/usr/local/bin/whisper-cli',
        cliValid: true,
        cliError: null,
        modelError: null,
        models: [
          {
            id: '/models/ggml-base.en.bin',
            label: 'base.en (GGML)',
            engine: 'whisper-cli',
            path: '/models/ggml-base.en.bin',
            sizeBytes: 148 * 1024 * 1024,
            ready: true,
          },
        ],
        cacheDir: '/home/user/.cache/whisper',
        platform: 'linux',
      },
    }),
  );
  assert.match(readyHtml, /Voice Dictation &amp; Local Whisper/);
  assert.match(readyHtml, /base\.en \(GGML\)/);
  assert.match(readyHtml, /0 MB idle/);

  // SSR render with no local Whisper installed shows lightweight setup button & 0 MB bundled
  const emptyHtml = renderToStaticMarkup(
    React.createElement(VoiceDictationSettingsSection, {
      settings: { mode: 'auto' },
      onUpdateVoiceDictation: () => {},
      initialStatus: {
        available: false,
        hasWhisper: false,
        engines: [],
        preferredEngine: null,
        selectedModelId: null,
        selectedModelLabel: null,
        cliPath: null,
        cliValid: false,
        cliError: null,
        modelError: null,
        models: [],
        cacheDir: '/home/user/.cache/whisper',
        platform: 'linux',
      },
    }),
  );
  assert.match(emptyHtml, /Lightweight Setup Guide/);
  assert.match(emptyHtml, /0 MB bundled/);
});

test('computeVoiceSampleAmplitude and pushVoiceTimelineSample maintain fixed scrolling timeline', () => {
  assert.equal(computeVoiceSampleAmplitude([]), 0);
  assert.equal(computeVoiceSampleAmplitude([0, 0.01, 0.02, 0]), 0);

  const speechAmp = computeVoiceSampleAmplitude([0.2, 0.8, 0.5, 0.4]);
  assert.ok(speechAmp > 0.6 && speechAmp <= 1);

  let timeline = new Array<number>(VOICE_TIMELINE_BAR_COUNT).fill(0);
  timeline = pushVoiceTimelineSample(timeline, 0.42);
  timeline = pushVoiceTimelineSample(timeline, 0.88);
  assert.equal(timeline.length, VOICE_TIMELINE_BAR_COUNT);
  assert.equal(timeline[timeline.length - 2], 0.42);
  assert.equal(timeline[timeline.length - 1], 0.88);
  assert.equal(timeline[0], 0);

  // Handles shorter history cleanly by zero-padding on the left
  const padded = pushVoiceTimelineSample([0.3], 0.7, 5);
  assert.deepEqual(padded, [0, 0, 0, 0.3, 0.7]);
});

test('whisper-cli uses fast greedy flags and respects abort signal without falling back', async () => {
  const voiceTranscribe = require('../desktop/voiceTranscribe.cjs') as {
    buildWhisperCliArgs: (params: {
      binModelPath: string;
      wavPath: string;
      language?: string;
      fast?: boolean;
    }) => string[];
    transcribeWavBuffer: (
      wavBuffer: Buffer,
      options?: { partial?: boolean; signal?: AbortSignal; whisperOnly?: boolean },
    ) => Promise<{ ok: boolean; aborted?: boolean; error?: string }>;
  };

  const fastArgs = voiceTranscribe.buildWhisperCliArgs({
    binModelPath: 'ggml-large-v3-turbo-q5_0.bin',
    wavPath: 'clip.wav',
    language: 'en-US',
    fast: true,
  });
  assert.ok(fastArgs.includes('-bo') && fastArgs[fastArgs.indexOf('-bo') + 1] === '1');
  assert.ok(fastArgs.includes('-bs') && fastArgs[fastArgs.indexOf('-bs') + 1] === '1');
  assert.ok(fastArgs.includes('-nf'));
  assert.ok(fastArgs.includes('-sns'));
  assert.ok(fastArgs.includes('-t'));
  assert.ok(fastArgs.includes('-l') && fastArgs[fastArgs.indexOf('-l') + 1] === 'en');

  const controller = new AbortController();
  controller.abort();
  const wavBytes = Buffer.from(encodeWavPcm16(new Float32Array(1600), 16000));
  const abortedRes = await voiceTranscribe.transcribeWavBuffer(wavBytes, {
    partial: true,
    signal: controller.signal,
  });
  assert.equal(abortedRes.ok, false);
  assert.equal(abortedRes.aborted, true);
});



