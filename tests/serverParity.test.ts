import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

function extractMatches(source: string, re: RegExp): string[] {
  const out = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = re.exec(source)) !== null) {
    if (match[1]) out.add(match[1]);
  }
  return [...out].sort();
}

test('server.ts, server/*.ts, and desktop/server.cjs maintain route parity', () => {
  const serverTs = readRepoFile('server.ts');
  const localProxyTs = readRepoFile('server/localLlmProxy.ts');
  const projectRouterTs = readRepoFile('server/projectToolsRouter.ts');
  const desktopCjs = readRepoFile('desktop/server.cjs');

  // 1. /api/project/* routes must match 1:1
  const tsProjectRoutes = extractMatches(projectRouterTs, /\.post\(\s*'([^']+)'/g);
  const cjsProjectRoutes = extractMatches(desktopCjs, /case\s+'\/api\/project([^']+)':/g);
  assert.ok(tsProjectRoutes.length >= 20, 'Expected project tool routes in projectToolsRouter.ts');
  assert.deepEqual(
    cjsProjectRoutes,
    tsProjectRoutes,
    'desktop/server.cjs /api/project/* routes drifted from server/projectToolsRouter.ts',
  );

  // 2. /api/local-llm/*, /api/local-gguf/*, and /api/local-image/* routes must exist in desktop/server.cjs
  const tsProxyRoutes = extractMatches(localProxyTs, /\.(?:get|post|delete)\(\s*'([^']+)'/g);
  for (const route of tsProxyRoutes) {
    const paramPrefix = route.includes('/:') ? route.slice(0, route.indexOf('/:') + 1) : '';
    assert.ok(
      desktopCjs.includes(`/api/local-llm${route}`) ||
        desktopCjs.includes(`/api/local-gguf${route}`) ||
        desktopCjs.includes(`/api/local-image${route}`) ||
        (paramPrefix.length > 1 && desktopCjs.includes(`/api/local-image${paramPrefix}`)),
      `Route ${route} from server/localLlmProxy.ts is missing in desktop/server.cjs`,
    );
  }

  // 3. Top-level API routes in server.ts must exist in desktop/server.cjs
  const tsTopRoutes = extractMatches(serverTs, /app\.(?:get|post|put)\(\s*'(\/api\/[^']+)'/g);
  for (const route of tsTopRoutes) {
    assert.ok(
      desktopCjs.includes(`'${route}'`),
      `Top-level route ${route} from server.ts is missing in desktop/server.cjs`,
    );
  }
});

test('server.ts and desktop/server.cjs share critical security and inference invariants', () => {
  const serverTs = readRepoFile('server.ts');
  const localProxyTs = readRepoFile('server/localLlmProxy.ts');
  const desktopCjs = readRepoFile('desktop/server.cjs');

  // Loopback-only default host + nosniff + origin guard
  assert.match(serverTs, /const HOST = process\.env\.HOST \?\? '127\.0\.0\.1'/);
  assert.match(serverTs, /X-Content-Type-Options', 'nosniff'/);
  assert.match(desktopCjs, /X-Content-Type-Options', 'nosniff'/);
  assert.match(serverTs, /allowTextPlain/);
  assert.match(desktopCjs, /allowTextPlain/);
  assert.match(serverTs, /allowAudioWav/);
  assert.match(serverTs, /req\.method !== 'POST' && req\.method !== 'PUT' && req\.method !== 'PATCH'/);
  assert.match(desktopCjs, /allowAudioWav/);
  assert.match(desktopCjs, /method === 'POST' \|\| method === 'PUT' \|\| method === 'PATCH'/);

  // Every inference compatibility parameter present in both TS proxy and CJS desktop server
  for (const token of [
    'repeat_penalty',
    'presence_penalty',
    'frequency_penalty',
    'reasoning_effort',
    'reasoning_budget_tokens',
    'reasoning_budget_message',
    'chat_template_kwargs',
    'localEffortControl',
    'omitRepetitionPenalties',
    'omitReasoningEffort',
    'omitReasoningBudget',
    'omitChatTemplateKwargs',
    'ensure-context',
    'unloadAllLocalModels',
  ]) {
    assert.ok(localProxyTs.includes(token), `Missing ${token} in server/localLlmProxy.ts`);
    assert.ok(desktopCjs.includes(token), `Missing ${token} in desktop/server.cjs`);
  }
});
