import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assembleContext,
  buildTurnContextBudget,
  calculateBudgetPartition,
  estimateTokensConservative,
  getFreeTokens,
  getHeldTokens,
  getOverflowTokens,
  getPackedTokens,
  getPromptBudgetTokens,
} from '../src/core/context';
import { createDefaultModels } from '../src/core/storage';
import { getEffectiveContextLimit, type ChatTemplateType } from '../src/core/types';

test('budget partition enforces prompt + output + safety <= limit across 2K..128K', () => {
  for (const limit of [2048, 4096, 8192, 16384, 32768, 65536, 131072]) {
    const res = calculateBudgetPartition(limit, 20, 5);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.ok(
        res.partition.promptBudget + res.partition.outputReserve + res.partition.safetyMargin <=
          limit,
      );
      assert.equal(res.partition.modelLimit, limit);
    }
  }
});

test('built-in models allow Settings context cap above 8K up to 128K', () => {
  const models = createDefaultModels();
  for (const model of models) {
    assert.equal(getEffectiveContextLimit(model, 8192), 8192);
    assert.equal(getEffectiveContextLimit(model, 32768), 32768);
    assert.equal(getEffectiveContextLimit(model, 131072), 131072);
  }
});

test('idle live preview reconciles segment sum with totalTokens and free + held = modelLimit', () => {
  const res = assembleContext(
    {
      coreInstruction: 'You are LowCon.',
      currentUserMessage: '',
      pinnedFacts: [
        { id: 'p1', title: 'Rule 1', content: 'Be brief.' },
        { id: 'p2', title: 'Rule 2', content: 'Stay local.' },
      ],
      taskState: { goal: 'Verify math' },
      retrievedMemories: [
        { id: 'm1', title: 'Note', excerpt: 'Short excerpt.', relevanceScore: 0.9, isPinned: false },
      ],
      conversationTurns: [
        { id: 't1', role: 'user', content: 'Hello' },
        { id: 't2', role: 'assistant', content: 'Hi there.' },
      ],
      summaries: [],
    },
    {
      modelContextLimit: 16384,
      outputReservePct: 20,
      safetyMarginPct: 5,
      templateType: 'ChatML',
      allowEmptyUserMessage: true,
    },
  );

  assert.equal(res.ok, true);
  if (res.ok) {
    const budget = buildTurnContextBudget(res.inspection);
    const packed = getPackedTokens(budget);
    const free = getFreeTokens(budget);
    const held = budget.segments
      .filter((s) => s.isHeld)
      .reduce((sum, s) => sum + s.tokens, 0);

    assert.equal(packed, res.inspection.totalTokens);
    assert.equal(packed + free + held, budget.totalLimit);
  }
});

test('custom user reserve percentages are respected instead of hardcoded defaults', () => {
  const res = calculateBudgetPartition(4096, 30, 10);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.partition.outputReserve, Math.floor(4096 * 0.3));
    assert.equal(res.partition.safetyMargin, Math.floor(4096 * 0.1));
  }
});

test('mandatory user message exceeding budget returns explicit error and never silently clips', () => {
  const hugePrompt = 'constraint '.repeat(1200);
  const res = assembleContext(
    {
      coreInstruction: 'You are LowCon.',
      currentUserMessage: hugePrompt,
      pinnedFacts: [],
      retrievedMemories: [],
      conversationTurns: [],
      summaries: [],
    },
    {
      modelContextLimit: 512,
      outputReservePct: 20,
      safetyMarginPct: 5,
      templateType: 'ChatML',
    },
  );
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.code, 'MANDATORY_EXCEEDS_BUDGET');
    assert.ok(res.message.includes('Mandatory content requires'));
  }
});

test('deterministic 4-stage overflow trimming drops memories then turns while preserving pinned facts', () => {
  const res = assembleContext(
    {
      coreInstruction: 'You are LowCon.',
      currentUserMessage: 'Summarize the latest plan.',
      pinnedFacts: [
        {
          id: 'pin-1',
          title: 'Invariant Rule',
          content: 'Never drop pinned rules during trimming.',
        },
      ],
      retrievedMemories: [
        {
          id: 'mem-low',
          title: 'Low Priority Note',
          excerpt: 'background detail '.repeat(120),
          relevanceScore: 0.2,
          isPinned: false,
        },
      ],
      conversationTurns: [
        {
          id: 'turn-old',
          role: 'user',
          content: 'old history '.repeat(120),
        },
        {
          id: 'turn-new',
          role: 'assistant',
          content: 'Recent turn answer.',
        },
      ],
      summaries: [],
    },
    {
      modelContextLimit: 512,
      outputReservePct: 20,
      safetyMarginPct: 5,
      templateType: 'ChatML',
    },
  );

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.ok(res.inspection.totalTokens <= res.inspection.budgetPartition.promptBudget);
    assert.ok(res.inspection.exactRenderedPrompt.includes('Never drop pinned rules'));
    assert.ok(res.inspection.exactRenderedPrompt.includes('Summarize the latest plan.'));
    assert.ok(res.inspection.excludedCandidates.some((e) => e.id === 'mem-low'));
    assert.ok(res.inspection.excludedCandidates.some((e) => e.id === 'turn-old'));

    // Structured messages do NOT contain raw ChatML tags (fixes LM Studio double-templating bug)
    for (const msg of res.inspection.structuredMessages) {
      assert.equal(msg.content.includes('<|im_start|>'), false);
    }

    // Section-to-segment key mapping preserves distinct keys (fixes collapsed Core bug)
    const budget = buildTurnContextBudget(res.inspection);
    const keys = new Set(budget.segments.map((s) => s.key));
    assert.ok(keys.has('core'));
    assert.ok(keys.has('task'));
    assert.ok(keys.has('recent'));
    assert.ok(keys.has('tpl'));
    assert.ok(keys.has('free'));
    assert.ok(keys.has('out'));
    assert.ok(keys.has('safe'));
    assert.equal(getPackedTokens(budget), res.inspection.totalTokens);
  }
});

test('conservative estimator scales CJK text and handles empty input', () => {
  assert.equal(estimateTokensConservative(''), 0);
  assert.ok(estimateTokensConservative('你好世界') >= 4);
});

test('taskGoal feeds Active Task State in prompt assembly and budget breakdown', () => {
  const res = assembleContext(
    {
      coreInstruction: 'You are LowCon.',
      currentUserMessage: 'Check current progress.',
      pinnedFacts: [],
      taskState: { goal: 'Keep responses concise and verify local budget invariants' },
      retrievedMemories: [],
      conversationTurns: [],
      summaries: [],
    },
    {
      modelContextLimit: 2048,
      outputReservePct: 20,
      safetyMarginPct: 5,
      templateType: 'ChatML',
    },
  );

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.ok(res.inspection.exactRenderedPrompt.includes('[Active Task State]'));
    assert.ok(
      res.inspection.exactRenderedPrompt.includes(
        'Goal: Keep responses concise and verify local budget invariants',
      ),
    );
    assert.ok(res.inspection.includedItems.some((item) => item.kind === 'task_state'));
    const budget = buildTurnContextBudget(res.inspection);
    assert.ok(budget.segments.some((seg) => seg.key === 'task' && seg.tokens > 0));
    assert.equal(getPackedTokens(budget), res.inspection.totalTokens);
  }
});

test('Stage 2 summary compaction switches to compactText before dropping unpinned summaries', () => {
  const verboseTail = 'extra background context '.repeat(35);
  const compactRes = assembleContext(
    {
      coreInstruction: 'You are LowCon.',
      currentUserMessage: 'Continue the plan.',
      pinnedFacts: [],
      retrievedMemories: [],
      conversationTurns: [],
      summaries: [
        {
          id: 'sum-1',
          sourceTurnRange: '1-4',
          fullText: `Compact summary core. ${verboseTail}`,
          compactText: 'Compact summary core.',
          isPinned: false,
        },
      ],
    },
    {
      modelContextLimit: 512,
      outputReservePct: 20,
      safetyMarginPct: 5,
      templateType: 'ChatML',
    },
  );

  assert.equal(compactRes.ok, true);
  if (compactRes.ok) {
    assert.ok(compactRes.inspection.exactRenderedPrompt.includes('Compact summary core.'));
    assert.equal(compactRes.inspection.exactRenderedPrompt.includes('extra background context'), false);
    assert.ok(compactRes.inspection.includedMemoryIds.includes('sum-1'));
    assert.ok(compactRes.inspection.includedItems.some((i) => i.id === 'sum-1' && i.kind === 'summary'));
  }

  // When even compact summaries overflow, unpinned summaries are dropped while pinned summaries stay
  const dropRes = assembleContext(
    {
      coreInstruction: 'You are LowCon.',
      currentUserMessage: 'Proceed.',
      pinnedFacts: [],
      retrievedMemories: [],
      conversationTurns: [],
      summaries: [
        {
          id: 'sum-pinned',
          sourceTurnRange: '1-2',
          fullText: 'Pinned summary decision.',
          compactText: 'Pinned summary decision.',
          isPinned: true,
        },
        {
          id: 'sum-unpinned',
          sourceTurnRange: '3-8',
          fullText: 'Unpinned summary overflow '.repeat(40),
          compactText: 'Unpinned summary overflow '.repeat(40),
          isPinned: false,
        },
      ],
    },
    {
      modelContextLimit: 512,
      outputReservePct: 20,
      safetyMarginPct: 5,
      templateType: 'ChatML',
    },
  );

  assert.equal(dropRes.ok, true);
  if (dropRes.ok) {
    assert.ok(dropRes.inspection.includedMemoryIds.includes('sum-pinned'));
    assert.equal(dropRes.inspection.includedMemoryIds.includes('sum-unpinned'), false);
    assert.ok(dropRes.inspection.excludedCandidates.some((e) => e.id === 'sum-unpinned' && e.kind === 'summary'));
  }
});

test('Stage 3 overflow preserves the sole active user query on tool continuations for Jinja ChatML templates', () => {
  const res = assembleContext(
    {
      coreInstruction: 'Agent core.',
      currentUserMessage: '',
      pinnedFacts: [],
      retrievedMemories: [],
      summaries: [],
      conversationTurns: [
        { id: 'u_now', role: 'user', content: 'Implement app functionality', isPinned: true },
        {
          id: 'a_1',
          role: 'assistant',
          content: '',
          toolCalls: [
            {
              id: 'c_1',
              type: 'function',
              function: { name: 'list_files', arguments: '{}' },
            },
          ],
        },
        {
          id: 't_1',
          role: 'tool',
          toolCallId: 'c_1',
          name: 'list_files',
          content: 'file_list '.repeat(80),
        },
        {
          id: 'a_2',
          role: 'assistant',
          content: '',
          toolCalls: [
            {
              id: 'c_2',
              type: 'function',
              function: { name: 'read_file_lines', arguments: '{"path":"index.html"}' },
            },
          ],
        },
        {
          id: 't_2',
          role: 'tool',
          toolCallId: 'c_2',
          name: 'read_file_lines',
          content: '<html>ok</html>',
        },
      ],
    },
    {
      modelContextLimit: 512,
      outputReservePct: 15,
      safetyMarginPct: 5,
      templateType: 'ChatML',
      allowEmptyUserMessage: true,
    },
  );

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.ok(res.inspection.structuredMessages.some((m) => m.role === 'user'));
    assert.equal(res.inspection.structuredMessages.find((m) => m.role === 'user')?.content, 'Implement app functionality');
  }
});

test('idle preview after assistant turn keeps assistant role intact across all chat templates', () => {
  const templates: ChatTemplateType[] = ['ChatML', 'Llama3', 'Llama2', 'Mistral', 'Gemma', 'Raw'];
  for (const templateType of templates) {
    const res = assembleContext(
      {
        coreInstruction: 'You are LowCon.',
        currentUserMessage: '',
        pinnedFacts: [],
        retrievedMemories: [],
        summaries: [],
        conversationTurns: [
          { id: 'u1', role: 'user', content: 'What is 2 + 2?' },
          { id: 'a1', role: 'assistant', content: 'The answer is 4.' },
        ],
      },
      {
        modelContextLimit: 4096,
        outputReservePct: 20,
        safetyMarginPct: 5,
        templateType,
        allowEmptyUserMessage: true,
      },
    );
    assert.equal(res.ok, true, `Expected ok for template ${templateType}`);
    if (res.ok) {
      const prompt = res.inspection.exactRenderedPrompt;
      if (templateType === 'ChatML') {
        assert.ok(prompt.includes('<|im_start|>assistant\nThe answer is 4.<|im_end|>'));
        assert.equal(prompt.includes('<|im_start|>user\nThe answer is 4.'), false);
      } else if (templateType === 'Llama3') {
        assert.ok(prompt.includes('<|start_header_id|>assistant<|end_header_id|>\n\nThe answer is 4.<|eot_id|>'));
        assert.equal(prompt.includes('<|start_header_id|>user<|end_header_id|>\n\nThe answer is 4.'), false);
      } else if (templateType === 'Gemma') {
        assert.ok(prompt.includes('<start_of_turn>model\nThe answer is 4.<end_of_turn>'));
        assert.equal(prompt.includes('<start_of_turn>user\nThe answer is 4.'), false);
      } else if (templateType === 'Raw') {
        assert.ok(prompt.includes('Assistant: The answer is 4.'));
        assert.equal(prompt.includes('User: The answer is 4.'), false);
      } else {
        // Llama2 / Mistral keep assistant reply outside [INST]...[/INST]
        assert.equal(prompt.includes('[INST] The answer is 4. [/INST]'), false);
        assert.ok(prompt.includes('The answer is 4.'));
      }
    }
  }
});

test('Stage 3 drops orphaned leading assistant reply when its preceding user turn is trimmed', () => {
  const res = assembleContext(
    {
      coreInstruction: 'You are LowCon.',
      currentUserMessage: 'Final question.',
      pinnedFacts: [],
      retrievedMemories: [],
      summaries: [],
      conversationTurns: [
        { id: 'u1', role: 'user', content: 'First long question '.repeat(90) },
        { id: 'a1', role: 'assistant', content: 'Short reply to first question.' },
        { id: 'u2', role: 'user', content: 'Second question.' },
        { id: 'a2', role: 'assistant', content: 'Second reply.' },
      ],
    },
    {
      modelContextLimit: 512,
      outputReservePct: 20,
      safetyMarginPct: 5,
      templateType: 'Llama2',
    },
  );
  assert.equal(res.ok, true);
  if (res.ok) {
    const nonSystem = res.inspection.structuredMessages.filter((m) => m.role !== 'system');
    assert.equal(nonSystem[0]?.role, 'user', 'First non-system turn must remain a user turn');
    assert.ok(res.inspection.excludedCandidates.some((c) => c.id === 'u1'));
    assert.ok(res.inspection.excludedCandidates.some((c) => c.id === 'a1'));
    assert.ok(res.inspection.exactRenderedPrompt.startsWith('[INST] <<SYS>>'));
  }
});

test('MANDATORY_EXCEEDS_BUDGET exposes accurate overflowInspection for live preview & Prompt Inspector', () => {
  const hugePrompt = 'constraint '.repeat(1200);
  const res = assembleContext(
    {
      coreInstruction: 'You are LowCon.',
      currentUserMessage: hugePrompt,
      pinnedFacts: [
        { id: 'pin-keep', title: 'Stay local', content: 'Never upload private data.' },
      ],
      retrievedMemories: [
        { id: 'mem-trim', title: 'Trimmed note', excerpt: 'Extra context.', relevanceScore: 0.9, isPinned: false },
      ],
      conversationTurns: [],
      summaries: [],
    },
    {
      modelContextLimit: 512,
      outputReservePct: 20,
      safetyMarginPct: 5,
      templateType: 'ChatML',
    },
  );

  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.code, 'MANDATORY_EXCEEDS_BUDGET');
    assert.ok(res.overflowInspection, 'Expected overflowInspection to be returned');
    const ov = res.overflowInspection!;
    assert.ok(ov.totalTokens > ov.budgetPartition.promptBudget);
    assert.equal(ov.remainingCapacity, 0);
    assert.ok(ov.includedMemoryIds.includes('pin-keep'));
    assert.ok(ov.excludedCandidates.some((c) => c.id === 'mem-trim'));

    const budget = buildTurnContextBudget(ov);
    assert.equal(getFreeTokens(budget), 0);
    assert.equal(getPackedTokens(budget), ov.totalTokens);
    assert.equal(getPromptBudgetTokens(budget), ov.budgetPartition.promptBudget);
    assert.equal(
      getOverflowTokens(budget),
      ov.totalTokens - ov.budgetPartition.promptBudget,
    );
    assert.equal(
      getHeldTokens(budget),
      ov.budgetPartition.outputReserve + ov.budgetPartition.safetyMargin,
    );
  }
});

test('KV-cache prefix stability keeps system message identical when dynamic context changes', () => {
  const baseOptions = {
    modelContextLimit: 4096,
    outputReservePct: 20,
    safetyMarginPct: 10,
    templateType: 'ChatML' as const,
  };
  const sharedHistory = [
    { id: 't1', role: 'user' as const, content: 'First turn question.' },
    { id: 't2', role: 'assistant' as const, content: 'First turn answer.' },
  ];

  const turnA = assembleContext(
    {
      coreInstruction: 'You are LowCon.',
      currentUserMessage: 'Question A',
      pinnedFacts: [{ id: 'p1', title: 'Rule', content: 'Be concise.' }],
      taskState: { goal: 'Goal A' },
      retrievedMemories: [
        { id: 'm1', title: 'Note A', excerpt: 'Alpha facts.', relevanceScore: 1, isPinned: false },
      ],
      conversationTurns: sharedHistory,
      summaries: [],
    },
    baseOptions,
  );
  const turnB = assembleContext(
    {
      coreInstruction: 'You are LowCon.',
      currentUserMessage: 'Question B',
      pinnedFacts: [{ id: 'p1', title: 'Rule', content: 'Be concise.' }],
      taskState: { goal: 'Goal B' },
      retrievedMemories: [
        { id: 'm2', title: 'Note B', excerpt: 'Beta facts completely different.', relevanceScore: 1, isPinned: false },
      ],
      conversationTurns: sharedHistory,
      summaries: [],
    },
    baseOptions,
  );

  assert.equal(turnA.ok, true);
  assert.equal(turnB.ok, true);
  if (turnA.ok && turnB.ok) {
    assert.equal(
      turnA.inspection.structuredMessages[0].content,
      turnB.inspection.structuredMessages[0].content,
    );
    assert.ok(turnA.inspection.structuredMessages[0].content?.includes('Be concise.'));
    assert.ok(!turnA.inspection.structuredMessages[0].content?.includes('Alpha facts.'));
    assert.ok(!turnB.inspection.structuredMessages[0].content?.includes('Beta facts'));
    const lastA = turnA.inspection.structuredMessages.at(-1)?.content ?? '';
    const lastB = turnB.inspection.structuredMessages.at(-1)?.content ?? '';
    assert.ok(lastA.includes('Alpha facts.') && lastA.includes('Goal A'));
    assert.ok(lastB.includes('Beta facts') && lastB.includes('Goal B'));
  }
});

test('Hysteresis chunk trimming drops down to ~72% budget and persists sticky watermark', () => {
  const turns = Array.from({ length: 14 }, (_, i) => ({
    id: `turn_${i}`,
    role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: `Turn ${i}: ` + 'Detailed conversation payload for KV-cache hysteresis test. '.repeat(8),
  }));

  const first = assembleContext(
    {
      coreInstruction: 'You are LowCon.',
      currentUserMessage: 'Latest follow-up message.',
      pinnedFacts: [],
      retrievedMemories: [],
      conversationTurns: turns,
      summaries: [],
    },
    {
      modelContextLimit: 2048,
      outputReservePct: 20,
      safetyMarginPct: 10,
      templateType: 'ChatML',
      trimToTargetRatio: 0.72,
    },
  );
  assert.equal(first.ok, true);
  if (!first.ok) return;

  assert.ok(first.inspection.excludedCandidates.length >= 2, 'Expected a chunk of turns trimmed');
  assert.ok(
    first.inspection.totalTokens <= Math.floor(first.inspection.budgetPartition.promptBudget * 0.72) + 80,
    'Expected chunk trim to land near low-water target ratio',
  );
  const watermark = first.inspection.nextTrimBeforeTurnId;
  assert.ok(watermark, 'Expected sticky trim watermark to be returned');

  // Next turn appends 2 short messages; passing watermark keeps the EXACT same starting turn
  const second = assembleContext(
    {
      coreInstruction: 'You are LowCon.',
      currentUserMessage: 'One more short question.',
      pinnedFacts: [],
      retrievedMemories: [],
      conversationTurns: [
        ...turns,
        { id: 'turn_14', role: 'user', content: 'Short Q' },
        { id: 'turn_15', role: 'assistant', content: 'Short A' },
      ],
      summaries: [],
    },
    {
      modelContextLimit: 2048,
      outputReservePct: 20,
      safetyMarginPct: 10,
      templateType: 'ChatML',
      stickyTrimBeforeTurnId: watermark,
      trimToTargetRatio: 0.72,
    },
  );
  assert.equal(second.ok, true);
  if (!second.ok) return;
  assert.equal(second.inspection.nextTrimBeforeTurnId, watermark);
  assert.equal(
    first.inspection.structuredMessages[1].content,
    second.inspection.structuredMessages[1].content,
  );
});
