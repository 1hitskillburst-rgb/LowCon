import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatView } from '../src/components/chat/ChatView.tsx';
import { assembleContext } from '../src/core/context.ts';
import {
  ESTIMATED_TOKENS_PER_IMAGE,
  extractClipboardImageFiles,
  inferClipboardImageFilename,
  isImageFileCandidate,
  isValidImageDataUrl,
  toUpstreamOpenAiMessages,
} from '../src/core/imageAttachments.ts';
import { generateDeterministicMockReply } from '../src/core/inference.ts';
import { createDefaultWorkspace } from '../src/core/storage.ts';
import type { AttachedImageAttachment } from '../src/core/types.ts';
import { validateChatMessages } from '../server/localLlmProxy.ts';

const require = createRequire(import.meta.url);
const lmStudioContext = require('../desktop/lmStudioContext.cjs') as {
  estimateMinRequiredContextTokens: (messages: unknown[], tools?: unknown[]) => number;
  sanitizeMessagesForUpstream: (
    messages: unknown[],
    options?: { hasTools?: boolean },
  ) => Array<{ role: string; content: unknown }>;
};

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('imageAttachments validates safe image data URLs, filenames, and builds OpenAI multimodal parts', () => {
  assert.equal(isValidImageDataUrl(TINY_PNG_DATA_URL), true);
  assert.equal(isValidImageDataUrl('https://evil.example/img.png'), false);
  assert.equal(isValidImageDataUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
  assert.equal(isValidImageDataUrl('javascript:alert(1)'), false);

  assert.equal(isImageFileCandidate({ type: 'image/png', name: 'blob' }), true);
  assert.equal(isImageFileCandidate({ type: '', name: 'screenshot.webp' }), true);
  assert.equal(isImageFileCandidate({ type: 'text/plain', name: 'notes.txt' }), false);

  assert.equal(inferClipboardImageFilename('image/png', 1), 'pasted-image.png');
  assert.equal(inferClipboardImageFilename('image/jpeg', 2), 'pasted-image-2.jpg');

  // Clipboard extraction: handles DataTransfer items + files, deduplicates, and filters non-images
  const fakePng = { name: 'image.png', size: 120, type: 'image/png' } as File;
  const fakeText = { name: 'notes.txt', size: 42, type: 'text/plain' } as File;
  const fakeSvg = { name: 'icon.svg', size: 80, type: 'image/svg+xml' } as File;
  const fakeWebp = { name: 'shot.webp', size: 300, type: 'image/webp' } as File;
  const extracted = extractClipboardImageFiles({
    items: [
      { kind: 'string', type: 'text/plain', getAsFile: () => null },
      { kind: 'file', type: 'image/png', getAsFile: () => fakePng },
      { kind: 'file', type: 'image/svg+xml', getAsFile: () => fakeSvg },
    ],
    files: [fakePng, fakeText, fakeWebp],
  });
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].name, 'image.png');
  assert.equal(extracted[1].name, 'shot.webp');

  const apiMsgs = toUpstreamOpenAiMessages([
    { role: 'system', content: 'You are helpful.' },
    {
      role: 'user',
      content: 'What is in this screenshot?',
      imageUrls: [TINY_PNG_DATA_URL, 'https://remote.invalid/blocked.png'],
    },
  ]);

  assert.equal(apiMsgs.length, 2);
  assert.equal(apiMsgs[0].content, 'You are helpful.');
  assert.ok(Array.isArray(apiMsgs[1].content));
  const parts = apiMsgs[1].content as Array<{ type: string; text?: string; image_url?: { url: string } }>;
  assert.equal(parts.length, 2);
  assert.deepEqual(parts[0], { type: 'text', text: 'What is in this screenshot?' });
  assert.deepEqual(parts[1], { type: 'image_url', image_url: { url: TINY_PNG_DATA_URL } });
});

test('assembleContext accounts for vision image tokens and preserves imageUrls on structured turns', () => {
  const withoutImg = assembleContext(
    {
      coreInstruction: 'You are LowCon.',
      currentUserMessage: 'Describe this.',
      pinnedFacts: [],
      retrievedMemories: [],
      conversationTurns: [],
      summaries: [],
    },
    {
      modelContextLimit: 8192,
      outputReservePct: 25,
      safetyMarginPct: 10,
      templateType: 'ChatML',
    },
  );
  const withImg = assembleContext(
    {
      coreInstruction: 'You are LowCon.',
      currentUserMessage: '',
      currentUserImageUrls: [TINY_PNG_DATA_URL],
      pinnedFacts: [],
      retrievedMemories: [],
      conversationTurns: [
        {
          id: 't1',
          role: 'user',
          content: 'Earlier screenshot',
          imageUrls: [TINY_PNG_DATA_URL],
        },
        {
          id: 't2',
          role: 'assistant',
          content: 'I see a dark button.',
        },
      ],
      summaries: [],
    },
    {
      modelContextLimit: 8192,
      outputReservePct: 25,
      safetyMarginPct: 10,
      templateType: 'ChatML',
    },
  );

  assert.equal(withoutImg.ok, true);
  assert.equal(withImg.ok, true);
  if (withoutImg.ok && withImg.ok) {
    assert.ok(withImg.inspection.totalTokens >= withoutImg.inspection.totalTokens + ESTIMATED_TOKENS_PER_IMAGE);
    const lastStruct = withImg.inspection.structuredMessages.at(-1);
    assert.equal(lastStruct?.role, 'user');
    assert.deepEqual(lastStruct?.imageUrls, [TINY_PNG_DATA_URL]);
    assert.equal(lastStruct?.content, 'Please analyze the attached image(s).');

    const mockReply = generateDeterministicMockReply(
      withImg.inspection.exactRenderedPrompt,
      withImg.inspection.structuredMessages,
    );
    assert.match(mockReply, /Received 1 attached image/i);
  }
});

test('localLlmProxy validateChatMessages and lmStudioContext sanitizeMessagesForUpstream preserve multimodal parts cleanly', () => {
  const validPayload = validateChatMessages([
    { role: 'system', content: 'Be helpful.' },
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Inspect this image' },
        { type: 'image_url', image_url: { url: TINY_PNG_DATA_URL } },
      ],
    },
  ]);
  assert.ok(validPayload);
  assert.equal(Array.isArray(validPayload[1].content), true);

  // Reject remote image URLs to enforce local privacy boundary
  const remoteBlocked = validateChatMessages([
    {
      role: 'user',
      content: [{ type: 'image_url', image_url: { url: 'https://example.com/leak.png' } }],
    },
  ]);
  assert.equal(remoteBlocked, null);

  // Merging adjacent user turns keeps multimodal parts intact (e.g. tool_response followed by multimodal turn)
  const sanitized = lmStudioContext.sanitizeMessagesForUpstream(
    [
      { role: 'system', content: 'Sys' },
      { role: 'user', content: 'Earlier user note' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Look at this image' },
          { type: 'image_url', image_url: { url: TINY_PNG_DATA_URL } },
        ],
      },
    ],
    { hasTools: false },
  );
  assert.equal(sanitized.length, 2);
  assert.ok(Array.isArray(sanitized[1].content));
  const mergedParts = sanitized[1].content as Array<{ type: string }>;
  assert.equal(mergedParts.some((p) => p.type === 'image_url'), true);
  assert.ok(lmStudioContext.estimateMinRequiredContextTokens(sanitized) >= 1200);
});

test('ChatView renders composer image upload button, attached image thumbnails, and user message image cards', () => {
  const ws = createDefaultWorkspace();
  const sampleImage: AttachedImageAttachment = {
    id: 'img_demo_1',
    name: 'pasted-shot.png',
    mimeType: 'image/png',
    dataUrl: TINY_PNG_DATA_URL,
    width: 640,
    height: 360,
    sizeBytes: 1200,
  };
  const session = {
    ...ws.sessions[0],
    messages: [
      {
        id: 'm_user_1',
        role: 'user' as const,
        authorName: 'You',
        createdAt: Date.now(),
        content: 'Analyze this screenshot',
        attachedImages: [sampleImage],
        sources: [],
      },
    ],
  };

  const html = renderToStaticMarkup(
    React.createElement(ChatView, {
      session,
      models: ws.models,
      activeModelId: ws.activeModelId,
      onSelectActiveModel: () => {},
      connectedLmModels: [],
      selectedLmModel: '',
      onSelectLmModel: () => {},
      effortLevel: 'medium',
      onChangeEffortLevel: () => {},
      workerStatus: { state: 'loaded', modelId: ws.activeModelId, modelName: ws.models[0].name, backend: 'built_in_mock', contextLimit: 8192 },
      composerText: '',
      onComposerTextChange: () => {},
      attachedFile: null,
      onAttachFile: () => {},
      attachedImages: [sampleImage],
      onAttachImages: () => {},
      memoryRetrievalEnabled: true,
      onToggleMemoryRetrieval: () => {},
      isGenerating: false,
      hoveredSegment: null,
      onHoverSegment: () => {},
      onSendMessage: () => {},
      onStopGeneration: () => {},
      onNewSession: () => {},
      onSummarizeSession: () => true,
      onReviewSummaries: () => {},
      onOpenSources: () => {},
      onSaveAsNote: () => {},
      onOpenFilePreview: () => {},
    }),
  );

  assert.match(html, /data-testid="attach-file-button"/);
  assert.match(html, /data-testid="chat-file-upload-input"[^>]*accept="[^"]*image\/png[^"]*\.webp/);
  assert.ok(!html.includes('data-testid="attach-image-button"'));
  assert.match(html, /data-testid="composer-image-strip"/);
  assert.match(html, /data-testid="composer-attached-image"/);
  assert.match(html, /data-testid="message-attached-image"/);
  assert.match(html, /pasted-shot\.png/);
  assert.match(html, /640×360/);
});
