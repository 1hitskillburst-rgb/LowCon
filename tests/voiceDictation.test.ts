import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { createApiApp } from '../server.ts';
import {
  cleanVoiceTranscript,
  downsampleMonoPcm,
  encodeWavFromChunks,
  encodeWavPcm16,
  formatVoiceDictationError,
  getAudioLevelBars,
  isVoiceDictationSupported,
  mergeFloat32Chunks,
  mergeVoiceTranscript,
  transcribeOfflineWav,
  UNSUPPORTED_VOICE_DICTATION_MESSAGE,
  VOICE_TARGET_SAMPLE_RATE,
  VOICE_WAVEFORM_BAR_COUNT,
} from '../src/core/voiceDictation.ts';

const require = createRequire(import.meta.url);
const voiceTranscribe = require('../desktop/voiceTranscribe.cjs') as {
  MAX_VOICE_WAV_BYTES: number;
  isValidWavBuffer: (buf: Buffer) => boolean;
  normalizeLanguageCode: (rawLang?: string) => string;
  findCachedWhisperModels: (homeDir?: string) => {
    cacheDir: string;
    ptModels: string[];
    binModels: string[];
  };
  transcribeWavBuffer: (
    wavBuffer: Buffer,
    options?: { language?: string; timeoutMs?: number; homeDir?: string },
  ) => Promise<{ ok: boolean; text?: string; engine?: string; error?: string }>;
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
    if (process.platform === 'win32') {
      const beforeTmpCount = fs
        .readdirSync(os.tmpdir())
        .filter((name) => name.startsWith('lowcon-voice-')).length;
      const okResp = await fetch(`${baseUrl}/api/voice/transcribe?lang=en-US`, {
        method: 'POST',
        headers: { 'Content-Type': 'audio/wav' },
        body: silentWav,
      });
      assert.equal(okResp.status, 200);
      const okJson = (await okResp.json()) as { ok: boolean; text: string; engine: string };
      assert.equal(okJson.ok, true);
      assert.equal(typeof okJson.text, 'string');
      assert.equal(okJson.engine, 'windows-speech');

      const afterTmpCount = fs
        .readdirSync(os.tmpdir())
        .filter((name) => name.startsWith('lowcon-voice-')).length;
      assert.equal(afterTmpCount, beforeTmpCount);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
