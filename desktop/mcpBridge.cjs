const http = require('node:http');
const https = require('node:https');

const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const MAX_MCP_RESPONSE_BYTES = 1024 * 1024;
const MAX_MCP_TOOL_RESULT_CHARS = 12_000;
const DEFAULT_MCP_TIMEOUT_MS = 12_000;

function isLoopbackMcpEndpoint(rawEndpoint) {
  try {
    const trimmed = String(rawEndpoint || '').trim();
    if (!trimmed) return false;
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return ALLOWED_LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function normalizeMcpEndpoint(rawEndpoint) {
  const trimmed = String(rawEndpoint || '').trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

function parseMcpRpcResponse(contentType, bodyText, expectedId) {
  const ct = String(contentType || '').toLowerCase();
  const trimmed = String(bodyText || '').trim();
  if (!trimmed) return null;

  if (ct.includes('text/event-stream') || /^event:|^data:/m.test(trimmed)) {
    const candidates = [];
    const lines = trimmed.split(/\r?\n/);
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const dataStr = line.slice(5).trim();
      if (!dataStr || dataStr === '[DONE]') continue;
      try {
        const parsed = JSON.parse(dataStr);
        if (parsed && typeof parsed === 'object') {
          candidates.push(parsed);
        }
      } catch {
        // ignore non-JSON SSE keepalive events
      }
    }
    if (candidates.length === 0) {
      throw new Error('Local MCP SSE response did not contain a valid JSON-RPC payload.');
    }
    const exact = candidates.find((c) => expectedId !== undefined && c.id === expectedId);
    return exact ?? candidates[candidates.length - 1];
  }

  let parsed = JSON.parse(trimmed);
  if (Array.isArray(parsed)) {
    parsed =
      parsed.find((item) => expectedId !== undefined && item?.id === expectedId) ?? parsed[0];
  }
  return parsed && typeof parsed === 'object' ? parsed : null;
}

function postLoopbackJsonRpc(urlStr, payload, headers = {}, timeoutMs = DEFAULT_MCP_TIMEOUT_MS) {
  if (!isLoopbackMcpEndpoint(urlStr)) {
    return Promise.reject(
      new Error(
        `LowCon privacy boundary: Remote MCP endpoint '${urlStr}' rejected. Only local loopback addresses (127.0.0.1 / localhost / ::1) are permitted.`,
      ),
    );
  }

  const parsedUrl = new URL(normalizeMcpEndpoint(urlStr));
  const transport = parsedUrl.protocol === 'https:' ? https : http;
  const bodyBuffer = Buffer.from(JSON.stringify(payload), 'utf8');

  return new Promise((resolve, reject) => {
    const req = transport.request(
      parsedUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'Content-Length': bodyBuffer.length,
          ...headers,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          reject(new Error(`Redirect from local MCP server (${status}) rejected.`));
          return;
        }
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total <= MAX_MCP_RESPONSE_BYTES) {
            chunks.push(chunk);
          }
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status,
            headers: res.headers,
            contentType: String(res.headers['content-type'] || ''),
            bodyText: text,
          });
        });
        res.on('error', reject);
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Local MCP request to ${parsedUrl.origin} timed out.`));
    });
    req.on('error', reject);
    req.write(bodyBuffer);
    req.end();
  });
}

async function openMcpSessionHeaders(endpoint, timeoutMs = DEFAULT_MCP_TIMEOUT_MS) {
  const headers = {};
  try {
    const initRes = await postLoopbackJsonRpc(
      endpoint,
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'LowCon', version: '1.0.0' },
        },
      },
      headers,
      Math.min(timeoutMs, 5000),
    );
    const sid = initRes.headers['mcp-session-id'];
    if (typeof sid === 'string' && sid.trim()) {
      headers['mcp-session-id'] = sid.trim();
    } else if (Array.isArray(sid) && typeof sid[0] === 'string' && sid[0].trim()) {
      headers['mcp-session-id'] = sid[0].trim();
    }
    if (initRes.status >= 200 && initRes.status < 300) {
      await postLoopbackJsonRpc(
        endpoint,
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        headers,
        3000,
      ).catch(() => {});
    }
  } catch {
    // Allow stateless MCP servers that do not implement initialize
  }
  return headers;
}

async function listMcpTools(rawEndpoint, timeoutMs = DEFAULT_MCP_TIMEOUT_MS) {
  if (!isLoopbackMcpEndpoint(rawEndpoint)) {
    return {
      ok: false,
      statusCode: 403,
      error: `LowCon privacy boundary: Remote MCP endpoint '${rawEndpoint}' rejected. Only local loopback addresses (127.0.0.1 / localhost / ::1) are permitted.`,
    };
  }
  const endpoint = normalizeMcpEndpoint(rawEndpoint);
  try {
    const sessionHeaders = await openMcpSessionHeaders(endpoint, timeoutMs);
    const resp = await postLoopbackJsonRpc(
      endpoint,
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: {},
      },
      sessionHeaders,
      timeoutMs,
    );
    if (resp.status < 200 || resp.status >= 300) {
      return {
        ok: false,
        statusCode: resp.status || 502,
        error: `Local MCP server returned HTTP ${resp.status}.`,
      };
    }
    const rpc = parseMcpRpcResponse(resp.contentType, resp.bodyText, 2);
    if (!rpc) {
      return { ok: false, statusCode: 502, error: 'Local MCP server returned an empty response.' };
    }
    if (rpc.error) {
      const msg =
        typeof rpc.error?.message === 'string' ? rpc.error.message : JSON.stringify(rpc.error);
      return { ok: false, statusCode: 502, error: `MCP error: ${msg}` };
    }
    const rawTools = Array.isArray(rpc.result?.tools) ? rpc.result.tools : [];
    const tools = [];
    for (const t of rawTools.slice(0, 40)) {
      if (!t || typeof t.name !== 'string' || !t.name.trim()) continue;
      tools.push({
        name: t.name.trim(),
        description:
          typeof t.description === 'string' ? t.description.trim().slice(0, 240) : '',
        ...(t.inputSchema && typeof t.inputSchema === 'object' && !Array.isArray(t.inputSchema)
          ? { inputSchema: t.inputSchema }
          : {}),
      });
    }
    return { ok: true, endpoint, tools };
  } catch (err) {
    return {
      ok: false,
      statusCode: 502,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function flattenMcpToolResult(resultObj) {
  if (!resultObj || typeof resultObj !== 'object') {
    return String(resultObj ?? '');
  }
  const parts = [];
  if (Array.isArray(resultObj.content)) {
    for (const block of resultObj.content) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'text' && typeof block.text === 'string') {
        parts.push(block.text);
      } else if (block.type === 'resource' && block.resource && typeof block.resource.text === 'string') {
        parts.push(block.resource.text);
      } else {
        parts.push(JSON.stringify(block));
      }
    }
  }
  if (parts.length === 0 && resultObj.structuredContent !== undefined) {
    parts.push(JSON.stringify(resultObj.structuredContent, null, 2));
  }
  if (parts.length === 0) {
    parts.push(JSON.stringify(resultObj));
  }
  const combined = parts.join('\n').trim();
  if (combined.length <= MAX_MCP_TOOL_RESULT_CHARS) return combined;
  return `${combined.slice(0, MAX_MCP_TOOL_RESULT_CHARS - 40)}\n... [MCP output truncated]`;
}

async function callMcpTool(
  rawEndpoint,
  toolName,
  args = {},
  timeoutMs = DEFAULT_MCP_TIMEOUT_MS,
) {
  if (!isLoopbackMcpEndpoint(rawEndpoint)) {
    return {
      ok: false,
      statusCode: 403,
      error: `LowCon privacy boundary: Remote MCP endpoint '${rawEndpoint}' rejected. Only local loopback addresses (127.0.0.1 / localhost / ::1) are permitted.`,
    };
  }
  if (typeof toolName !== 'string' || !toolName.trim()) {
    return { ok: false, statusCode: 400, error: 'MCP tool name is required.' };
  }
  const endpoint = normalizeMcpEndpoint(rawEndpoint);
  try {
    const sessionHeaders = await openMcpSessionHeaders(endpoint, timeoutMs);
    const resp = await postLoopbackJsonRpc(
      endpoint,
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: toolName.trim(),
          arguments: args && typeof args === 'object' && !Array.isArray(args) ? args : {},
        },
      },
      sessionHeaders,
      timeoutMs,
    );
    if (resp.status < 200 || resp.status >= 300) {
      return {
        ok: false,
        statusCode: resp.status || 502,
        error: `Local MCP server returned HTTP ${resp.status}.`,
      };
    }
    const rpc = parseMcpRpcResponse(resp.contentType, resp.bodyText, 3);
    if (!rpc) {
      return { ok: false, statusCode: 502, error: 'Local MCP server returned an empty response.' };
    }
    if (rpc.error) {
      const msg =
        typeof rpc.error?.message === 'string' ? rpc.error.message : JSON.stringify(rpc.error);
      return { ok: false, statusCode: 502, error: `MCP error: ${msg}` };
    }
    const isError = rpc.result?.isError === true;
    const text = flattenMcpToolResult(rpc.result);
    return {
      ok: true,
      toolName: toolName.trim(),
      isError,
      content: text,
    };
  } catch (err) {
    return {
      ok: false,
      statusCode: 502,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

module.exports = {
  isLoopbackMcpEndpoint,
  normalizeMcpEndpoint,
  parseMcpRpcResponse,
  listMcpTools,
  callMcpTool,
};
