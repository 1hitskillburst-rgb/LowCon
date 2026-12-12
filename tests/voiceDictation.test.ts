import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanVoiceTranscript,
  extractSpeechRecognitionTranscript,
  formatVoiceDictationError,
  getSpeechRecognitionConstructor,
  isVoiceDictationSupported,
  mergeVoiceTranscript,
  UNSUPPORTED_VOICE_DICTATION_MESSAGE,
} from '../src/core/voiceDictation.ts';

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

test('extractSpeechRecognitionTranscript separates final and interim results and respects startIndex', () => {
  const mockResults = {
    0: { isFinal: true, length: 1, 0: { transcript: 'Hello world' } },
    1: { isFinal: true, length: 1, 0: { transcript: 'um how are' } },
    2: { isFinal: false, length: 1, 0: { transcript: 'you doing' } },
    length: 3,
  };

  assert.deepEqual(extractSpeechRecognitionTranscript(mockResults), {
    finalTranscript: 'Hello world um how are',
    interimTranscript: 'you doing',
    combinedTranscript: 'Hello world um how are you doing',
  });

  assert.deepEqual(extractSpeechRecognitionTranscript(mockResults, 2), {
    finalTranscript: '',
    interimTranscript: 'you doing',
    combinedTranscript: 'you doing',
  });

  assert.deepEqual(extractSpeechRecognitionTranscript(null), {
    finalTranscript: '',
    interimTranscript: '',
    combinedTranscript: '',
  });
});

test('Web Speech API detection and error formatting handle supported, unsupported, and denied states', () => {
  class FakeSpeechRecognition {}
  class FakeWebkitSpeechRecognition {}

  assert.equal(
    getSpeechRecognitionConstructor({
      SpeechRecognition: FakeSpeechRecognition,
      webkitSpeechRecognition: FakeWebkitSpeechRecognition,
    }),
    FakeSpeechRecognition,
  );
  assert.equal(
    getSpeechRecognitionConstructor({
      webkitSpeechRecognition: FakeWebkitSpeechRecognition,
    }),
    FakeWebkitSpeechRecognition,
  );
  assert.equal(getSpeechRecognitionConstructor({}), null);
  assert.equal(isVoiceDictationSupported({}), false);
  assert.equal(isVoiceDictationSupported({ webkitSpeechRecognition: FakeWebkitSpeechRecognition }), true);

  assert.equal(formatVoiceDictationError('aborted'), '');
  assert.match(formatVoiceDictationError('not-allowed'), /permission was denied/i);
  assert.match(formatVoiceDictationError('service-not-allowed'), /permission was denied/i);
  assert.match(formatVoiceDictationError('audio-capture'), /No microphone was detected/i);
  assert.match(formatVoiceDictationError('network'), /speech service/i);
  assert.match(formatVoiceDictationError('no-speech'), /No speech was detected/i);
  assert.match(formatVoiceDictationError('unknown-code'), /could not start/i);
  assert.match(UNSUPPORTED_VOICE_DICTATION_MESSAGE, /not supported/i);
});
