import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { copyTextToClipboard } from '../src/core/clipboard.ts';
import { ChatView } from '../src/components/chat/ChatView.tsx';
import { FilePreviewPanel } from '../src/components/chat/FilePreviewPanel.tsx';
import { MarkdownMessage } from '../src/components/chat/MarkdownMessage.tsx';
import { PromptInspectorModal } from '../src/components/modals/PromptInspectorModal.tsx';
import { DiffReviewModal } from '../src/components/modals/DiffReviewModal.tsx';
import { assembleContext } from '../src/core/context.ts';
import { createDefaultWorkspace } from '../src/core/storage.ts';

function createMockDomForExecCommand(options: { execResult: boolean }) {
  const appended: Array<Record<string, unknown>> = [];
  let removedCount = 0;
  let copiedValue = '';
  let prevElementFocused = false;
  let selectionRestoredCount = 0;

  const prevActive = {
    focus: () => {
      prevElementFocused = true;
    },
  };

  const fakeRange = {
    cloneRange: () => ({ id: 'saved-range-1' }),
  };

  const addedRanges: unknown[] = [];
  const mockSelection = {
    rangeCount: 1,
    getRangeAt: () => fakeRange,
    removeAllRanges: () => {
      selectionRestoredCount += 1;
    },
    addRange: (r: unknown) => {
      addedRanges.push(r);
    },
  };

  const mockBody = {
    appendChild: (node: Record<string, unknown>) => {
      node.parentNode = mockBody;
      appended.push(node);
      return node;
    },
    removeChild: (node: Record<string, unknown>) => {
      node.parentNode = null;
      removedCount += 1;
      return node;
    },
  };

  let activeTextarea: Record<string, unknown> | null = null;

  const mockDoc = {
    body: mockBody,
    activeElement: prevActive,
    contains: (el: unknown) => el === prevActive,
    createElement: (tag: string) => {
      assert.equal(tag, 'textarea');
      const el: Record<string, unknown> = {
        value: '',
        tabIndex: 0,
        style: {},
        attrs: {} as Record<string, string>,
        selectedRange: null as [number, number] | null,
        setAttribute(name: string, value: string) {
          (this.attrs as Record<string, string>)[name] = value;
        },
        focus() {
          activeTextarea = this;
        },
        select() {
          this.selected = true;
        },
        setSelectionRange(start: number, end: number) {
          this.selectedRange = [start, end];
        },
      };
      return el;
    },
    execCommand: (cmd: string) => {
      assert.equal(cmd, 'copy');
      if (activeTextarea) {
        copiedValue = String(activeTextarea.value ?? '');
      }
      return options.execResult;
    },
  };

  return {
    doc: mockDoc as unknown as Document,
    win: {
      getSelection: () => mockSelection as unknown as Selection,
    },
    getState: () => ({
      appendedCount: appended.length,
      removedCount,
      copiedValue,
      prevElementFocused,
      selectionRestoredCount,
      addedRanges,
    }),
  };
}

test('copyTextToClipboard Tier 1: uses Electron native writeClipboard IPC when available', async () => {
  const nativeCalls: string[] = [];
  let browserWriteCalled = false;

  const ok = await copyTextToClipboard('Assistant response payload', {
    win: {
      lowconDesktop: {
        writeClipboard: async (text: string) => {
          nativeCalls.push(text);
          return true;
        },
      },
    },
    nav: {
      clipboard: {
        writeText: async () => {
          browserWriteCalled = true;
        },
      },
    },
  });

  assert.equal(ok, true);
  assert.deepEqual(nativeCalls, ['Assistant response payload']);
  assert.equal(browserWriteCalled, false);
});

test('copyTextToClipboard Tier 2: focuses window and calls navigator.clipboard.writeText when native IPC unavailable or fails', async () => {
  const order: string[] = [];
  let written = '';
  const clipboardObj = {
    tag: 'bound-clipboard',
    async writeText(this: { tag: string }, text: string) {
      assert.equal(this.tag, 'bound-clipboard');
      order.push('writeText');
      written = text;
    },
  };

  const ok = await copyTextToClipboard('File preview HTML content', {
    win: {
      lowconDesktop: {
        writeClipboard: async () => {
          order.push('nativeFail');
          throw new Error('IPC unavailable');
        },
      },
      focus: () => {
        order.push('focus');
      },
    },
    nav: {
      clipboard: clipboardObj,
    },
  });

  assert.equal(ok, true);
  assert.equal(written, 'File preview HTML content');
  assert.deepEqual(order, ['nativeFail', 'focus', 'writeText']);
});

test('copyTextToClipboard Tier 3: falls back to isolated offscreen textarea + execCommand when Clipboard API rejects', async () => {
  const env = createMockDomForExecCommand({ execResult: true });

  const ok = await copyTextToClipboard('Exact LLM answer (not the prompt)', {
    win: env.win,
    nav: {
      clipboard: {
        writeText: async () => {
          throw new DOMException('Document is not focused.', 'NotAllowedError');
        },
      },
    },
    doc: env.doc,
  });

  const state = env.getState();
  assert.equal(ok, true);
  assert.equal(state.copiedValue, 'Exact LLM answer (not the prompt)');
  assert.equal(state.appendedCount, 1);
  assert.equal(state.removedCount, 1);
  assert.equal(state.prevElementFocused, true);
  assert.equal(state.selectionRestoredCount, 1);
  assert.equal(state.addedRanges.length, 1);
});

test('copyTextToClipboard returns false when all clipboard mechanisms fail (never reports false positive)', async () => {
  const env = createMockDomForExecCommand({ execResult: false });

  const ok = await copyTextToClipboard('Will fail everywhere', {
    win: {
      ...env.win,
      lowconDesktop: {
        writeClipboard: async () => false,
      },
    },
    nav: {
      clipboard: {
        writeText: async () => {
          throw new Error('Permission denied');
        },
      },
    },
    doc: env.doc,
  });

  assert.equal(ok, false);
  assert.equal(env.getState().removedCount, 1);
});

test('copyTextToClipboard handles null/undefined text gracefully', async () => {
  let captured = 'unset';
  const ok = await copyTextToClipboard(undefined, {
    win: {},
    nav: {
      clipboard: {
        writeText: async (text: string) => {
          captured = text;
        },
      },
    },
  });
  assert.equal(ok, true);
  assert.equal(captured, '');
});

test('Electron desktop main & preload allow loopback clipboard permissions and expose native writeClipboard IPC', () => {
  const mainSource = fs.readFileSync(path.resolve('desktop/main.cjs'), 'utf8');
  const preloadSource = fs.readFileSync(path.resolve('desktop/preload.cjs'), 'utf8');

  assert.ok(mainSource.includes('clipboard-sanitized-write'));
  assert.ok(mainSource.includes('clipboard-read'));
  assert.ok(mainSource.includes("ipcMain.handle('lowcon:write-clipboard'"));
  assert.ok(mainSource.includes('clipboard.writeText(rawText)'));
  assert.ok(preloadSource.includes("writeClipboard: (text) => ipcRenderer.invoke('lowcon:write-clipboard', text)"));
});

test('All 6 copy buttons render distinct labels/testids, including file-only assistant responses and previews', () => {
  const ws = createDefaultWorkspace();
  const sampleHtmlFile = {
    id: 'file_preview_1',
    filename: 'dashboard.html',
    language: 'html',
    content: '<!doctype html><html><body><h1>Dashboard</h1></body></html>',
  };

  // 1 & 2: ChatView user prompt copy, assistant prose copy, and file-only assistant response copy
  const session = {
    ...ws.sessions[0],
    messages: [
      {
        id: 'u_copy_1',
        role: 'user' as const,
        authorName: 'You',
        createdAt: 1000,
        content: 'Build an interactive dashboard HTML page',
        sources: [],
      },
      {
        id: 'a_copy_1',
        role: 'assistant' as const,
        authorName: 'LowCon',
        createdAt: 2000,
        content: 'Here is the dashboard summary.',
        generatedFiles: [sampleHtmlFile],
        sources: [],
      },
      {
        id: 'u_copy_2',
        role: 'user' as const,
        authorName: 'You',
        createdAt: 3000,
        content: 'Generate just the HTML file without prose',
        sources: [],
      },
      {
        id: 'a_file_only',
        role: 'assistant' as const,
        authorName: 'LowCon',
        createdAt: 4000,
        content: '',
        generatedFiles: [sampleHtmlFile],
        sources: [],
      },
    ],
  };

  const chatHtml = renderToStaticMarkup(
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
      backendLabel: 'Offline Mock',
      workerStatus: {
        state: 'loaded',
        modelId: ws.models[0].id,
        modelName: ws.models[0].name,
        backend: 'mock',
        contextLimit: 8192,
      },
      composerText: '',
      onComposerTextChange: () => {},
      attachedFile: null,
      onAttachFile: () => {},
      memoryRetrievalEnabled: true,
      onToggleMemoryRetrieval: () => {},
      isGenerating: false,
      hoveredSegment: null,
      onHoverSegment: () => {},
      onSendMessage: () => {},
      onStopGeneration: () => {},
      onSummarizeSession: () => true,
      onReviewSummaries: () => {},
      onOpenSources: () => {},
      onSaveAsNote: () => {},
      onOpenFilePreview: () => {},
    }),
  );

  assert.ok(chatHtml.includes('data-testid="copy-user-message-u_copy_1"'));
  assert.ok(chatHtml.includes('aria-label="Copy prompt"'));
  assert.ok(chatHtml.includes('data-testid="copy-assistant-message-a_copy_1"'));
  assert.ok(chatHtml.includes('data-testid="copy-assistant-message-a_file_only"'));
  assert.ok(chatHtml.includes('aria-label="Copy response"'));

  // 3: FilePreviewPanel copy button
  const previewHtml = renderToStaticMarkup(
    React.createElement(FilePreviewPanel, {
      file: sampleHtmlFile,
      onClose: () => {},
    }),
  );
  assert.ok(previewHtml.includes('data-testid="file-preview-copy"'));
  assert.ok(previewHtml.includes('aria-label="Copy dashboard.html"'));

  // 4: MarkdownMessage code block copy button
  const mdHtml = renderToStaticMarkup(
    React.createElement(MarkdownMessage, {
      content: '```ts\nexport const answer = 42;\n```',
    }),
  );
  assert.ok(mdHtml.includes('data-testid="code-block-copy"'));
  assert.ok(mdHtml.includes('aria-label="Copy code"'));

  // 5: PromptInspectorModal copy button
  const assembled = assembleContext(
    {
      coreInstruction: 'Be helpful.',
      pinnedFacts: [],
      retrievedMemories: [],
      summaries: [],
      conversationTurns: [],
      currentUserMessage: 'Hello',
    },
    {
      modelContextLimit: 8192,
      outputReservePct: 20,
      safetyMarginPct: 5,
      templateType: 'ChatML',
    },
  );
  assert.equal(assembled.ok, true);
  if (assembled.ok) {
    const promptModalHtml = renderToStaticMarkup(
      React.createElement(PromptInspectorModal, {
        isOpen: true,
        inspection: assembled.inspection,
        onClose: () => {},
      }),
    );
    assert.ok(promptModalHtml.includes('data-testid="prompt-inspector-copy"'));
    assert.ok(promptModalHtml.includes('aria-label="Copy prompt"'));
  }

  // 6: DiffReviewModal copy button
  const diffModalHtml = renderToStaticMarkup(
    React.createElement(DiffReviewModal, {
      isOpen: true,
      fileChanges: [
        {
          id: 'chg_1',
          path: 'src/demo.ts',
          action: 'modified',
          addedLines: 1,
          removedLines: 1,
          diffText: '@@ -1 +1 @@\n-const a = 1;\n+const a = 2;',
        },
      ],
      onClose: () => {},
    }),
  );
  assert.ok(diffModalHtml.includes('data-testid="diff-review-copy"'));
  assert.ok(diffModalHtml.includes('aria-label="Copy diff"'));
});
