import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createApiApp } from '../server.ts';
import {
  createLocalLlmProxyRouter,
  isLocalLoopbackEndpoint,
  normalizeLocalEndpoint,
  validateChatMessages,
} from '../server/localLlmProxy.ts';

async function listenServer(
  handler: http.RequestListener,
): Promise<{ server: http.Server; baseUrl: string; port: number }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${port}`, port };
}

async function closeServer(server: http.Server): Promise<void> {
  server.closeAllConnections?.();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

async function getUnusedLoopbackPort(): Promise<number> {
  const probe = await listenServer((_req, res) => res.end());
  const port = probe.port;
  await closeServer(probe.server);
  return port;
}

test('server loopback proxy allows only local loopback addresses and rejects remote/private/metadata hosts', () => {
  assert.equal(isLocalLoopbackEndpoint('http://127.0.0.1:1234/v1'), true);
  assert.equal(isLocalLoopbackEndpoint('http://localhost:11434/v1'), true);
  assert.equal(isLocalLoopbackEndpoint('http://[::1]:8080/v1'), true);
  assert.equal(isLocalLoopbackEndpoint('127.0.0.1:1234'), true);

  // Reject remote, cloud metadata, LAN, wildcard bind, non-HTTP schemes, and embedded credentials
  assert.equal(isLocalLoopbackEndpoint('https://api.openai.com/v1'), false);
  assert.equal(isLocalLoopbackEndpoint('http://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isLocalLoopbackEndpoint('http://192.168.1.10:1234/v1'), false);
  assert.equal(isLocalLoopbackEndpoint('http://10.0.0.5:1234/v1'), false);
  assert.equal(isLocalLoopbackEndpoint('http://0.0.0.0:1234/v1'), false);
  assert.equal(isLocalLoopbackEndpoint('file:///etc/passwd'), false);
  assert.equal(isLocalLoopbackEndpoint('http://user:pass@127.0.0.1:1234/v1'), false);
  assert.equal(isLocalLoopbackEndpoint(''), false);

  assert.equal(normalizeLocalEndpoint('127.0.0.1:1234'), 'http://127.0.0.1:1234/v1');
  assert.equal(normalizeLocalEndpoint('http://localhost:1234/'), 'http://localhost:1234/v1');
});

test('server chat message validator accepts structured roles including tool calls/results and rejects malformed inputs', () => {
  const valid = validateChatMessages([
    { role: 'system', content: 'Follow pinned rules.' },
    { role: 'user', content: 'Hello' },
    {
      role: 'assistant',
      content: null,
      tool_calls: [
        {
          id: 'call_1',
          type: 'function',
          function: { name: 'create_file', arguments: '{"filename":"a.rs","content":"fn main(){}"}' },
        },
      ],
    },
    { role: 'tool', content: '{"status":"ok"}', tool_call_id: 'call_1', name: 'create_file' },
  ]);
  assert.ok(valid);
  assert.equal(valid.length, 4);

  assert.equal(validateChatMessages([]), null);
  assert.equal(validateChatMessages('not-an-array'), null);
  assert.equal(validateChatMessages([{ role: 'admin', content: 'hack' }]), null);
  assert.equal(validateChatMessages([{ role: 'user', content: 123 }]), null);
  assert.equal(validateChatMessages([{ role: 'tool', content: 'ok' }]), null);
});

test('HTTP integration: /api/health, /api/local-llm/models, and /api/local-llm/chat (streaming, non-streaming, abort, and error handling)', async () => {
  let upstreamAborts = 0;
  let lastChatPayload: Record<string, unknown> | null = null;
  const unloadedInstances: string[] = [];

  const mockLlm = await listenServer((req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'qwen2.5-7b-instruct' }, { id: 'llama-3.2-3b' }] }));
      return;
    }

    if (req.method === 'GET' && req.url === '/redirect-test/v1/models') {
      res.writeHead(302, { Location: 'https://example.com/v1/models' });
      res.end();
      return;
    }

    if (req.method === 'GET' && req.url === '/api/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          models: [
            {
              key: 'google/gemma-4-e2b',
              loaded_instances: [{ id: 'google/gemma-4-e2b' }],
            },
            {
              key: 'qwen2.5-7b-instruct',
              loaded_instances: [{ id: 'qwen2.5-7b-instruct:2' }],
            },
          ],
        }),
      );
      return;
    }

    if (req.method === 'POST' && req.url === '/api/v1/models/unload') {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          instance_id?: string;
        };
        if (parsed.instance_id) {
          unloadedInstances.push(parsed.instance_id);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ instance_id: parsed.instance_id }));
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        lastChatPayload = parsed;

        if (parsed.stream === false) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: 'chatcmpl-nonstream',
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: 'Non-streaming reply' },
                  finish_reason: 'stop',
                },
              ],
            }),
          );
          return;
        }

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
        });

        const holdOpen = parsed.model === 'slow-abort-test';
        let closed = false;
        res.on('close', () => {
          if (!res.writableEnded) {
            closed = true;
            upstreamAborts += 1;
            res.end();
          }
        });

        res.write('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n');
        if (holdOpen) {
          return;
        }

        setTimeout(() => {
          if (closed || res.writableEnded) return;
          res.write('data: {"choices":[{"delta":{"content":" world"}}]}\n\n');
          setTimeout(() => {
            if (closed || res.writableEnded) return;
            res.write('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n');
            res.write('data: [DONE]\n\n');
            res.end();
          }, 15);
        }, 15);
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  const apiApp = createApiApp();
  const proxyServer = await listenServer(apiApp);

  // Also verify mounting createLocalLlmProxyRouter directly with express.json({ strict: false })
  const directApp = express();
  directApp.use(express.json({ strict: false }));
  directApp.use('/api/local-llm', createLocalLlmProxyRouter());
  const directServer = await listenServer(directApp);

  try {
    // 1. /api/health
    const healthResp = await fetch(`${proxyServer.baseUrl}/api/health`);
    assert.equal(healthResp.status, 200);
    assert.deepEqual(await healthResp.json(), { status: 'ok', app: 'LowCon' });

    // 2. /api/local-llm/models -> 200
    const modelsOk = await fetch(`${proxyServer.baseUrl}/api/local-llm/models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: mockLlm.baseUrl }),
    });
    assert.equal(modelsOk.status, 200);
    assert.deepEqual(await modelsOk.json(), {
      endpoint: `${mockLlm.baseUrl}/v1`,
      models: ['qwen2.5-7b-instruct', 'llama-3.2-3b'],
    });

    // 3. /api/local-llm/models -> 403 remote
    const modelsRemote = await fetch(`${proxyServer.baseUrl}/api/local-llm/models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: 'https://api.openai.com/v1' }),
    });
    assert.equal(modelsRemote.status, 403);
    const remoteJson = (await modelsRemote.json()) as { error: string };
    assert.match(remoteJson.error, /privacy boundary/i);

    // 4. /api/local-llm/models -> 502 unreachable
    const deadPort = await getUnusedLoopbackPort();
    const modelsDead = await fetch(`${proxyServer.baseUrl}/api/local-llm/models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: `http://127.0.0.1:${deadPort}/v1` }),
    });
    assert.equal(modelsDead.status, 502);

    // 5. /api/local-llm/chat -> streaming SSE chunks without premature abort (forwards tools & tool_choice)
    const streamResp = await fetch(`${proxyServer.baseUrl}/api/local-llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: mockLlm.baseUrl,
        model: 'qwen2.5-7b-instruct',
        messages: [{ role: 'user', content: 'Say hi' }],
        tools: [
          {
            type: 'function',
            function: {
              name: 'create_file',
              description: 'Create file',
              parameters: { type: 'object', properties: {} },
            },
          },
        ],
        tool_choice: 'auto',
      }),
    });
    assert.equal(streamResp.status, 200);
    assert.match(streamResp.headers.get('content-type') ?? '', /^text\/event-stream/i);
    const sseBody = await streamResp.text();
    assert.ok(sseBody.includes('"content":"Hello"'));
    assert.ok(sseBody.includes('"content":" world"'));
    assert.ok(sseBody.includes('data: [DONE]'));
    assert.equal(upstreamAborts, 0);
    assert.equal(lastChatPayload?.stream, true);
    assert.equal(Array.isArray(lastChatPayload?.tools), true);
    assert.equal(lastChatPayload?.tool_choice, 'auto');

    // 6. /api/local-llm/chat -> non-streaming JSON
    const nonStreamResp = await fetch(`${proxyServer.baseUrl}/api/local-llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: mockLlm.baseUrl,
        model: 'qwen2.5-7b-instruct',
        stream: false,
        messages: [{ role: 'user', content: 'Say hi once' }],
      }),
    });
    assert.equal(nonStreamResp.status, 200);
    assert.match(nonStreamResp.headers.get('content-type') ?? '', /application\/json/i);
    const nonStreamJson = (await nonStreamResp.json()) as {
      id: string;
      choices: Array<{ message: { content: string } }>;
    };
    assert.equal(nonStreamJson.id, 'chatcmpl-nonstream');
    assert.equal(nonStreamJson.choices[0]?.message.content, 'Non-streaming reply');
    assert.equal(lastChatPayload?.stream, false);

    // 7. Client disconnect mid-stream aborts upstream request
    const abortController = new AbortController();
    const abortedResp = await fetch(`${proxyServer.baseUrl}/api/local-llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: mockLlm.baseUrl,
        model: 'slow-abort-test',
        messages: [{ role: 'user', content: 'Wait and abort' }],
      }),
      signal: abortController.signal,
    });
    assert.equal(abortedResp.status, 200);
    const reader = abortedResp.body?.getReader();
    assert.ok(reader);
    const firstChunk = await reader.read();
    assert.equal(firstChunk.done, false);
    abortController.abort();
    await reader.cancel().catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(upstreamAborts, 1);

    // 8. Invalid messages, array body, null body, malformed JSON (400), and >2MB payload (413)
    const invalidMsgs = await fetch(`${proxyServer.baseUrl}/api/local-llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: mockLlm.baseUrl, messages: [] }),
    });
    assert.equal(invalidMsgs.status, 400);

    const arrayBody = await fetch(`${proxyServer.baseUrl}/api/local-llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(['not', 'an', 'object']),
    });
    assert.equal(arrayBody.status, 400);

    const nullBodyDirect = await fetch(`${directServer.baseUrl}/api/local-llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'null',
    });
    assert.equal(nullBodyDirect.status, 400);

    const nullModelsDirect = await fetch(`${directServer.baseUrl}/api/local-llm/models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'null',
    });
    assert.equal(nullModelsDirect.status, 400);

    const malformedJson = await fetch(`${proxyServer.baseUrl}/api/local-llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad json',
    });
    assert.equal(malformedJson.status, 400);
    assert.match(malformedJson.headers.get('content-type') ?? '', /application\/json/i);

    const oversizedPayload = JSON.stringify({
      endpoint: mockLlm.baseUrl,
      messages: [{ role: 'user', content: 'x'.repeat(16 * 1024 * 1024 + 1024) }],
    });
    const tooLarge = await fetch(`${proxyServer.baseUrl}/api/local-llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversizedPayload,
    });
    assert.equal(tooLarge.status, 413);
    assert.match(tooLarge.headers.get('content-type') ?? '', /application\/json/i);

    // 9. /api/local-llm/unload-all enforces loopback boundary and unloads loaded instances
    const unloadRemote = await fetch(`${proxyServer.baseUrl}/api/local-llm/unload-all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: 'https://api.openai.com/v1' }),
    });
    assert.equal(unloadRemote.status, 403);

    const unloadOk = await fetch(`${proxyServer.baseUrl}/api/local-llm/unload-all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: mockLlm.baseUrl }),
    });
    assert.equal(unloadOk.status, 200);
    const unloadJson = (await unloadOk.json()) as {
      ok: boolean;
      unloaded: string[];
      cliFallbackUsed: boolean;
    };
    assert.equal(unloadJson.ok, true);
    assert.deepEqual(unloadJson.unloaded.sort(), ['google/gemma-4-e2b', 'qwen2.5-7b-instruct:2']);
    assert.deepEqual(unloadedInstances.sort(), ['google/gemma-4-e2b', 'qwen2.5-7b-instruct:2']);
    assert.equal(unloadJson.cliFallbackUsed, false);

    // 10. Cross-origin / Sec-Fetch-Site protection (403) and strict JSON Content-Type (415)
    const crossOrigin = await fetch(`${proxyServer.baseUrl}/api/local-llm/models`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
      },
      body: JSON.stringify({ endpoint: mockLlm.baseUrl }),
    });
    assert.equal(crossOrigin.status, 403);

    const crossSiteFetch = await fetch(`${proxyServer.baseUrl}/api/local-llm/models`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'cross-site',
      },
      body: JSON.stringify({ endpoint: mockLlm.baseUrl }),
    });
    assert.equal(crossSiteFetch.status, 403);

    const nonJsonContentType = await fetch(`${proxyServer.baseUrl}/api/local-llm/models`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ endpoint: mockLlm.baseUrl }),
    });
    assert.equal(nonJsonContentType.status, 415);

    const sameOriginOk = await fetch(`${proxyServer.baseUrl}/api/local-llm/models`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: proxyServer.baseUrl,
        'Sec-Fetch-Site': 'same-origin',
      },
      body: JSON.stringify({ endpoint: mockLlm.baseUrl }),
    });
    assert.equal(sameOriginOk.status, 200);

    // 11. Upstream HTTP 302 redirect to external host is blocked (redirect: 'error' -> 502)
    const redirectBlocked = await fetch(`${proxyServer.baseUrl}/api/local-llm/models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: `${mockLlm.baseUrl}/redirect-test/v1` }),
    });
    assert.equal(redirectBlocked.status, 502);
  } finally {
    await closeServer(directServer.server);
    await closeServer(proxyServer.server);
    await closeServer(mockLlm.server);
  }
});

test('HTTP integration: /api/local-llm/chat syncs LM Studio context_length and retries exceed_context_size_error', async () => {
  let loadedCtx: number | null = 8192;
  let loadCalls = 0;
  let unloadCalls = 0;
  let chatAttempts = 0;
  let hideLoadedConfigOnce = false;

  const mockLmStudio = await listenServer((req, res) => {
    if (req.method === 'GET' && req.url === '/api/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          models: [
            {
              key: 'qwen/qwen3.5-9b',
              max_context_length: 131072,
              loaded_instances:
                loadedCtx !== null
                  ? [
                      {
                        id: 'qwen/qwen3.5-9b',
                        ...(hideLoadedConfigOnce ? {} : { config: { context_length: loadedCtx } }),
                      },
                    ]
                  : [],
            },
          ],
        }),
      );
      return;
    }

    if (req.method === 'POST' && req.url === '/api/v1/models/unload') {
      req.resume();
      req.on('end', () => {
        unloadCalls += 1;
        loadedCtx = null;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ instance_id: 'qwen/qwen3.5-9b' }));
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/api/v1/models/load') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          model?: string;
          context_length?: number;
        };
        loadCalls += 1;
        loadedCtx = parsed.context_length ?? 8192;
        hideLoadedConfigOnce = false;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            instance_id: parsed.model || 'qwen/qwen3.5-9b',
            status: 'loaded',
            load_config: { context_length: loadedCtx },
          }),
        );
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      req.resume();
      req.on('end', () => {
        chatAttempts += 1;
        if ((loadedCtx ?? 8192) < 65536) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: {
                code: 400,
                message:
                  'request (9690 tokens) exceeds the available context size (8192 tokens), try increasing it',
                type: 'exceed_context_size_error',
                n_prompt_tokens: 9690,
                n_ctx: loadedCtx ?? 8192,
              },
            }),
          );
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [{ index: 0, message: { role: 'assistant', content: 'Synced 64K reply' } }],
          }),
        );
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  const proxyServer = await listenServer(createApiApp());

  try {
    // 1. Loaded at 8192 while request wants 65536 -> proactively unloads + reloads at 65536 before chat
    const resp1 = await fetch(`${proxyServer.baseUrl}/api/local-llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: mockLmStudio.baseUrl,
        model: 'qwen/qwen3.5-9b',
        target_context_length: 65536,
        stream: false,
        messages: [{ role: 'user', content: 'Implement app functionality' }],
      }),
    });
    assert.equal(resp1.status, 200);
    const json1 = (await resp1.json()) as { choices: Array<{ message: { content: string } }> };
    assert.equal(json1.choices[0]?.message.content, 'Synced 64K reply');
    assert.equal(unloadCalls, 1);
    assert.equal(loadCalls, 1);
    assert.equal(loadedCtx, 65536);

    // 2. Subsequent turn already has 65536 loaded -> 0 extra unloads/loads
    const resp2 = await fetch(`${proxyServer.baseUrl}/api/local-llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: mockLmStudio.baseUrl,
        model: 'qwen/qwen3.5-9b',
        target_context_length: 65536,
        stream: false,
        messages: [{ role: 'user', content: 'Follow-up turn' }],
      }),
    });
    assert.equal(resp2.status, 200);
    assert.equal(unloadCalls, 1);
    assert.equal(loadCalls, 1);

    // 3. Even if /api/v1/models hid config.context_length and 400 exceed_context_size_error happens,
    // proxy reloads to 65536 and retries automatically
    loadedCtx = 8192;
    hideLoadedConfigOnce = true;
    chatAttempts = 0;
    const resp3 = await fetch(`${proxyServer.baseUrl}/api/local-llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: mockLmStudio.baseUrl,
        model: 'qwen/qwen3.5-9b',
        target_context_length: 65536,
        stream: false,
        messages: [{ role: 'user', content: 'Retry on 400 n_ctx' }],
      }),
    });
    assert.equal(resp3.status, 200);
    assert.equal(chatAttempts, 2);
    assert.equal(loadCalls, 2);
    assert.equal(loadedCtx, 65536);

    // 4. /api/local-llm/ensure-context enforces loopback boundary
    const remoteEnsure = await fetch(`${proxyServer.baseUrl}/api/local-llm/ensure-context`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: 'https://api.openai.com/v1',
        model: 'gpt-4o',
        target_context_length: 65536,
      }),
    });
    assert.equal(remoteEnsure.status, 403);

    // 5. /api/local-llm/ensure-context & upstream messages preserve a non-empty user query for Qwen3.5 Jinja
    const { ensureUserQueryInMessages } = (await import(
      '../desktop/lmStudioContext.cjs'
    )) as {
      ensureUserQueryInMessages: (
        msgs: Array<{ role: string; content: string | null }>,
      ) => Array<{ role: string; content: string | null }>;
    };
    const repaired = ensureUserQueryInMessages([
      { role: 'system', content: 'System prompt' },
      { role: 'assistant', content: null },
      { role: 'tool', content: '{"ok":true}' },
    ]);
    assert.equal(repaired[1].role, 'user');
    assert.ok(repaired[1].content);
  } finally {
    await closeServer(proxyServer.server);
    await closeServer(mockLmStudio.server);
  }
});

test('lmStudioContext VRAM fit helpers detect GPU overflow, select GPU-safe context cap, and compute bounded stall timeouts', async () => {
  const {
    parseLmsEstimateOutput,
    assessVramFitForLoad,
    computeFirstChunkTimeoutMs,
    estimateMinRequiredContextTokens,
    selectGpuSafeContextPlan,
  } = (await import('../desktop/lmStudioContext.cjs')) as {
    parseLmsEstimateOutput: (text: string) => number | null;
    assessVramFitForLoad: (params: {
      modelSizeBytes?: number | null;
      loadedInstancesCount?: number;
      desiredContextLength: number;
      nvidiaVram?: { freeBytes: number; totalBytes: number } | null;
      estimatedGpuBytes?: number | null;
    }) => { shouldDisableGpuKvOffload: boolean; reason?: string };
    computeFirstChunkTimeoutMs: (
      messages: Array<{ role: string; content: string | null }>,
      tools?: unknown[],
    ) => number;
    estimateMinRequiredContextTokens: (
      messages: Array<{ role: string; content: string | null }>,
      tools?: unknown[],
    ) => number;
    selectGpuSafeContextPlan: (params: {
      desiredContextLength: number;
      minRequiredContextLength?: number;
      availableVramBytes?: number | null;
      baseCtx?: number;
      estimateAtBase?: number | null;
      desiredEstimateBytes?: number | null;
      modelSizeBytes?: number | null;
    }) => { contextLength: number; offloadKvGpu: boolean; reason?: string };
  };

  const giB = 1024 ** 3;
  assert.equal(parseLmsEstimateOutput('Estimated GPU Memory:   13.36 GiB\n'), Math.round(13.36 * giB));
  assert.equal(parseLmsEstimateOutput('Estimated GPU Memory: 512 MiB'), 512 * 1024 ** 2);
  assert.equal(parseLmsEstimateOutput('no memory info'), null);

  // 27B at 64K (13.36 GiB) on 12 GiB GPU (10.7 GiB free) -> overflows at 64K
  const overflow = assessVramFitForLoad({
    modelSizeBytes: 8.6 * giB,
    loadedInstancesCount: 0,
    desiredContextLength: 65536,
    nvidiaVram: { freeBytes: 10.7 * giB, totalBytes: 11.94 * giB },
    estimatedGpuBytes: 13.36 * giB,
  });
  assert.equal(overflow.shouldDisableGpuKvOffload, true);
  assert.ok(overflow.reason);

  // Normal-sized prompt on 27B at 64K cap selects 16,384 GPU-resident context (preserves full GPU tok/s!)
  const gpuFitPlan = selectGpuSafeContextPlan({
    desiredContextLength: 65536,
    minRequiredContextLength: estimateMinRequiredContextTokens([{ role: 'user', content: 'Say hi' }]),
    availableVramBytes: 10.56 * giB,
    baseCtx: 8192,
    estimateAtBase: 9.43 * giB,
    desiredEstimateBytes: 13.36 * giB,
    modelSizeBytes: 8.6 * giB,
  });
  assert.equal(gpuFitPlan.offloadKvGpu, true);
  assert.equal(gpuFitPlan.contextLength, 16384);

  // Huge prompt exceeding 16,384 falls back to 64K with CPU KV offload so prompt still succeeds
  const cpuFallbackPlan = selectGpuSafeContextPlan({
    desiredContextLength: 65536,
    minRequiredContextLength: 32000,
    availableVramBytes: 10.56 * giB,
    baseCtx: 8192,
    estimateAtBase: 9.43 * giB,
    desiredEstimateBytes: 13.36 * giB,
    modelSizeBytes: 8.6 * giB,
  });
  assert.equal(cpuFallbackPlan.offloadKvGpu, false);
  assert.equal(cpuFallbackPlan.contextLength, 65536);

  // Without linear lms estimate probe, a 6.66 GiB model with 18K floor still caps to <=32K on GPU instead of 64K CPU KV
  const noProbeGpuPlan = selectGpuSafeContextPlan({
    desiredContextLength: 65536,
    minRequiredContextLength: 18000,
    availableVramBytes: 10.56 * giB,
    modelSizeBytes: 6.66 * giB,
  });
  assert.equal(noProbeGpuPlan.offloadKvGpu, true);
  assert.ok(noProbeGpuPlan.contextLength <= 32768 && noProbeGpuPlan.contextLength >= 18000);

  // 9B at 64K (10.04 GiB) on 12 GiB GPU (10.7 GiB free) -> fits full 64K with GPU KV offload
  const fits = assessVramFitForLoad({
    modelSizeBytes: 6.1 * giB,
    loadedInstancesCount: 0,
    desiredContextLength: 65536,
    nvidiaVram: { freeBytes: 10.7 * giB, totalBytes: 11.94 * giB },
    estimatedGpuBytes: 10.04 * giB,
  });
  assert.equal(fits.shouldDisableGpuKvOffload, false);

  // Lowering desired context (64K -> 32K) preserves exact same GPU-fit cap (16,384) and GPU KV offload
  const plan32k = selectGpuSafeContextPlan({
    desiredContextLength: 32768,
    minRequiredContextLength: estimateMinRequiredContextTokens([{ role: 'user', content: 'Say hi' }]),
    availableVramBytes: 10.56 * giB,
    baseCtx: 8192,
    estimateAtBase: 9.43 * giB,
    desiredEstimateBytes: 11.11 * giB,
    modelSizeBytes: 8.6 * giB,
  });
  assert.equal(plan32k.offloadKvGpu, true);
  assert.equal(plan32k.contextLength, 16384);

  // Mid-step linear fit (floor=13000 between 12288 and 16384 when 16384 overflows) picks aligned GPU-fit step
  const midStepPlan = selectGpuSafeContextPlan({
    desiredContextLength: 32768,
    minRequiredContextLength: 13000,
    availableVramBytes: 10.18 * giB,
    baseCtx: 8192,
    estimateAtBase: 9.43 * giB,
    desiredEstimateBytes: 11.11 * giB,
    modelSizeBytes: 8.6 * giB,
  });
  assert.equal(midStepPlan.offloadKvGpu, true);
  assert.ok(midStepPlan.contextLength >= 13000 && midStepPlan.contextLength < 16384);

  // Sub-8K step-down when 8192 slightly overflows VRAM (uses 4096 baseCtx instead of forcing CPU KV)
  const sub8kPlan = selectGpuSafeContextPlan({
    desiredContextLength: 8192,
    minRequiredContextLength: 3000,
    availableVramBytes: 10.45 * giB,
    baseCtx: 4096,
    estimateAtBase: 9.93 * giB,
    desiredEstimateBytes: 10.23 * giB,
    modelSizeBytes: 9.0 * giB,
  });
  assert.equal(sub8kPlan.offloadKvGpu, true);
  assert.equal(sub8kPlan.contextLength, 6144);

  // Already-loaded GPU instance includes its full weight + KV footprint in available VRAM
  const reloadedFit = assessVramFitForLoad({
    modelSizeBytes: 8.25 * giB,
    loadedInstancesCount: 1,
    currentLoadedGpuBytes: 9.99 * giB,
    loadedOffloadKvCacheToGpu: true,
    desiredContextLength: 16384,
    nvidiaVram: { freeBytes: 0.57 * giB, totalBytes: 11.94 * giB },
    estimatedGpuBytes: 9.99 * giB,
  });
  assert.equal(reloadedFit.shouldDisableGpuKvOffload, false);
  assert.ok((reloadedFit.availableVramBytes ?? 0) > 10.5 * giB);

  // Fallback heuristic when lms estimate is unavailable
  const heuristicTight = assessVramFitForLoad({
    modelSizeBytes: 9.0 * giB,
    loadedInstancesCount: 0,
    desiredContextLength: 32768,
    nvidiaVram: { freeBytes: 10.7 * giB, totalBytes: 11.94 * giB },
    estimatedGpuBytes: null,
  });
  assert.equal(heuristicTight.shouldDisableGpuKvOffload, true);

  assert.ok(computeFirstChunkTimeoutMs([{ role: 'user', content: 'hi' }]) >= 45000);
  assert.equal(
    computeFirstChunkTimeoutMs([{ role: 'user', content: 'x'.repeat(1_000_000) }]),
    180000,
  );
});

test('HTTP integration: proxy recovers from prompt-processing stall with CPU KV reload, unloads other models, and returns 504 on persistent stall', async () => {
  let offloadKvGpu: boolean | null = true;
  let loadedOtherModel = true;
  const unloadedIds: string[] = [];
  const loadPayloads: Array<Record<string, unknown>> = [];
  let forcePermanentStall = false;
  let abortedUpstreamRequests = 0;

  const stallingLmStudio = await listenServer((req, res) => {
    if (req.method === 'GET' && req.url === '/api/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          models: [
            ...(loadedOtherModel
              ? [{ key: 'old/model-9b', loaded_instances: [{ id: 'old/model-9b' }] }]
              : []),
            {
              key: 'prism-ml/test-27b',
              max_context_length: 131072,
              loaded_instances: [
                {
                  id: 'prism-ml/test-27b',
                  config: {
                    context_length: 65536,
                    ...(offloadKvGpu !== null ? { offload_kv_cache_to_gpu: offloadKvGpu } : {}),
                  },
                },
              ],
            },
          ],
        }),
      );
      return;
    }

    if (req.method === 'POST' && req.url === '/api/v1/models/unload') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { instance_id?: string };
        if (parsed.instance_id) unloadedIds.push(parsed.instance_id);
        if (parsed.instance_id === 'old/model-9b') loadedOtherModel = false;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ instance_id: parsed.instance_id }));
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/api/v1/models/load') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        loadPayloads.push(parsed);
        offloadKvGpu = parsed.offload_kv_cache_to_gpu !== false;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            instance_id: parsed.model,
            status: 'loaded',
            load_config: {
              context_length: parsed.context_length ?? 65536,
              offload_kv_cache_to_gpu: offloadKvGpu,
              parallel: parsed.parallel ?? 1,
            },
          }),
        );
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
        });
        // Flush headers immediately (matching LM Studio), then hang silently if GPU KV or permanent stall
        res.flushHeaders?.();
        if (forcePermanentStall || offloadKvGpu !== false) {
          res.on('close', () => {
            if (!res.writableEnded) {
              abortedUpstreamRequests += 1;
              res.end();
            }
          });
          return;
        }
        res.write('data: {"choices":[{"delta":{"content":"Recovered!"}}]}\n\n');
        res.write('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });

  const app = express();
  app.use(express.json());
  app.use('/api/local-llm', createLocalLlmProxyRouter({ firstChunkTimeoutMs: 120 }));
  const proxyServer = await listenServer(app);

  try {
    // 1. Initial request stalls at 0.0% -> proxy aborts upstream, unloads stale models,
    // reloads with offload_kv_cache_to_gpu=false & parallel=1, and streams the recovered reply
    const recoveredResp = await fetch(`${proxyServer.baseUrl}/api/local-llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: stallingLmStudio.baseUrl,
        model: 'prism-ml/test-27b',
        target_context_length: 65536,
        messages: [{ role: 'user', content: 'Hello' }],
      }),
    });
    assert.equal(recoveredResp.status, 200);
    const sse = await recoveredResp.text();
    assert.ok(sse.includes('"content":"Recovered!"'));
    assert.equal(abortedUpstreamRequests, 1);
    assert.ok(unloadedIds.includes('old/model-9b'));
    assert.ok(unloadedIds.includes('prism-ml/test-27b'));
    assert.equal(loadPayloads[0]?.offload_kv_cache_to_gpu, false);
    assert.equal(loadPayloads[0]?.parallel, 1);

    // 2. If it still stalls even after CPU KV reload, proxy returns HTTP 504 instead of hanging forever
    forcePermanentStall = true;
    const timeoutResp = await fetch(`${proxyServer.baseUrl}/api/local-llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: stallingLmStudio.baseUrl,
        model: 'prism-ml/test-27b',
        target_context_length: 65536,
        messages: [{ role: 'user', content: 'Hello again' }],
      }),
    });
    assert.equal(timeoutResp.status, 504);
    const timeoutJson = (await timeoutResp.json()) as { error: string };
    assert.match(timeoutJson.error, /stalled during prompt processing/i);
  } finally {
    await closeServer(proxyServer.server);
    await closeServer(stallingLmStudio.server);
  }
});

test('HTTP integration: /api/local-llm/models hides embedding models and supports Ollama /api/tags + keep_alive unload', async () => {
  const ollamaUnloaded: string[] = [];
  const fakeLocalServer = await listenServer((req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          data: [
            { id: 'text-embedding-nomic-embed-text-v1.5' },
            { id: 'BAAI/bge-m3' },
            { id: 'lowcon1.2-4b' },
            { id: 'custom/helper', type: 'embedding' },
            { id: 'qwen/qwen3-8b' },
          ],
        }),
      );
      return;
    }

    if (req.url === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          models: [
            { name: 'nomic-embed-text:latest' },
            { name: 'qwen3:8b' },
            { name: 'lowcon1.2:4b' },
          ],
        }),
      );
      return;
    }

    if (req.url === '/api/ps') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'qwen3:8b' }] }));
      return;
    }

    if (req.url === '/api/generate' && req.method === 'POST') {
      let raw = '';
      req.on('data', (c) => {
        raw += String(c);
      });
      req.on('end', () => {
        const parsed = JSON.parse(raw) as { model?: string; keep_alive?: number };
        if (parsed.model && parsed.keep_alive === 0) {
          ollamaUnloaded.push(parsed.model);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ done: true }));
      });
      return;
    }

    res.writeHead(404).end();
  });

  const ollamaOnlyTagsServer = await listenServer((req, res) => {
    if (req.url === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          models: [{ name: 'nomic-embed-text:latest' }, { name: 'qwen3:8b' }],
        }),
      );
      return;
    }
    res.writeHead(404).end();
  });

  const app = express();
  app.use(express.json({ limit: '16mb' }));
  app.use('/api/local-llm', createLocalLlmProxyRouter());
  const proxy = await listenServer(app);

  try {
    // 1. Filters out embedding & type='embedding' models cleanly
    const lmModelsResp = await fetch(`${proxy.baseUrl}/api/local-llm/models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: fakeLocalServer.baseUrl }),
    });
    assert.equal(lmModelsResp.status, 200);
    const lmJson = (await lmModelsResp.json()) as { models: string[] };
    assert.deepEqual(lmJson.models, ['lowcon1.2-4b', 'qwen/qwen3-8b']);

    // 2. Falls back to Ollama /api/tags and still filters out nomic-embed-text:latest
    const ollamaResp = await fetch(`${proxy.baseUrl}/api/local-llm/models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: ollamaOnlyTagsServer.baseUrl }),
    });
    assert.equal(ollamaResp.status, 200);
    const ollamaJson = (await ollamaResp.json()) as { models: string[] };
    assert.deepEqual(ollamaJson.models, ['qwen3:8b']);

    // 3. Unloads running Ollama model cleanly with keep_alive: 0
    const unloadResp = await fetch(`${proxy.baseUrl}/api/local-llm/unload-all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: fakeLocalServer.baseUrl, models: ['qwen3:8b'] }),
    });
    assert.equal(unloadResp.status, 200);
    const unloadJson = (await unloadResp.json()) as { unloaded: string[] };
    assert.deepEqual(ollamaUnloaded, ['qwen3:8b']);
    assert.ok(unloadJson.unloaded.includes('qwen3:8b'));
  } finally {
    await closeServer(proxy.server);
    await closeServer(fakeLocalServer.server);
    await closeServer(ollamaOnlyTagsServer.server);
  }
});

test('HTTP integration: /api/local-llm/chat forwards repetition penalties and drops them cleanly on 422 rejection', async () => {
  const capturedBodies: Array<Record<string, unknown>> = [];
  let rejectRepeatPenalty = false;

  const upstream = await listenServer((req, res) => {
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        capturedBodies.push(parsed);
        if (rejectRepeatPenalty && 'repeat_penalty' in parsed) {
          res.writeHead(422, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ detail: 'extra_forbidden: repeat_penalty' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        res.write('data: {"choices":[{"delta":{"content":"Clean reply"}}]}\n\n');
        res.write('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
      });
      return;
    }
    res.writeHead(404).end();
  });

  const app = express();
  app.use(express.json());
  app.use('/api/local-llm', createLocalLlmProxyRouter());
  const proxy = await listenServer(app);

  try {
    // 1. Forwards clamped repetition/frequency/presence penalties
    const okResp = await fetch(`${proxy.baseUrl}/api/local-llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: upstream.baseUrl,
        model: 'qwen3-4b',
        temperature: 0.3,
        top_p: 0.9,
        frequency_penalty: 0.22,
        presence_penalty: 0.3,
        repeat_penalty: 1.15,
        messages: [{ role: 'user', content: 'Hi' }],
      }),
    });
    assert.equal(okResp.status, 200);
    await okResp.text();
    assert.equal(capturedBodies[0]?.frequency_penalty, 0.22);
    assert.equal(capturedBodies[0]?.presence_penalty, 0.3);
    assert.equal(capturedBodies[0]?.repeat_penalty, 1.15);

    // 2. Retries cleanly without penalty extensions if strict server rejects them with 422
    rejectRepeatPenalty = true;
    const retryResp = await fetch(`${proxy.baseUrl}/api/local-llm/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        endpoint: upstream.baseUrl,
        model: 'strict-openai',
        temperature: 0.3,
        top_p: 0.9,
        frequency_penalty: 0.22,
        presence_penalty: 0.3,
        repeat_penalty: 1.15,
        messages: [{ role: 'user', content: 'Hi again' }],
      }),
    });
    assert.equal(retryResp.status, 200);
    const sse = await retryResp.text();
    assert.ok(sse.includes('Clean reply'));
    assert.equal(capturedBodies.length, 3);
    assert.equal('repeat_penalty' in (capturedBodies[2] ?? {}), false);
    assert.equal('frequency_penalty' in (capturedBodies[2] ?? {}), false);
    assert.equal('presence_penalty' in (capturedBodies[2] ?? {}), false);
  } finally {
    await closeServer(proxy.server);
    await closeServer(upstream.server);
  }
});

