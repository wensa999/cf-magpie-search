// MCP client helpers for providers that expose a Model Context Protocol
// endpoint (Parallel, TinyFish: stateless tools/call; Zhipu/Z.ai Coding Plan:
// Streamable HTTP session with initialize → tools/list → tools/call).

import { apiError, boundDetail, cleanRetryAfter, SearchTimeoutError, signalFor } from "../core.js";

export const MAX_MCP_BYTES = 10 * 1024 * 1024;
const SUPPORTED_PROTOCOL_VERSIONS = new Set(["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"]);
const LATEST_PROTOCOL_VERSION = "2025-06-18";
const CLIENT_INFO = { name: "cf-magpie-search", version: "1.0.0" };
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function timeoutError(label, timeout) {
  return new SearchTimeoutError(label, timeout);
}

function matching(message, id, label) {
  if (!object(message) || message.id !== id) return undefined;
  if (message.jsonrpc !== "2.0") throw new Error(`Invalid ${label} MCP response: expected JSON-RPC 2.0`);
  if (message.error !== undefined) {
    throw new Error(`${label} MCP error: ${boundDetail(message.error?.message ?? "unknown error")}`);
  }
  if (!object(message.result)) throw new Error(`Invalid ${label} MCP response: missing result`);
  return message.result;
}

async function readMCPResult(response, signal, id, label) {
  if (!response.body) throw new Error(`Invalid ${label} MCP response: missing body`);
  const sse = response.headers.get("Content-Type")?.toLowerCase().includes("text/event-stream");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let data = [];
  let skipLF = false;
  let receivedBytes = 0;

  const parse = (raw) => {
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      throw new Error(`Invalid ${label} MCP response: malformed JSON`);
    }
    return matching(message, id, label);
  };
  const dispatch = () => {
    const raw = data.join("\n");
    data = [];
    return raw && raw !== "[DONE]" ? parse(raw) : undefined;
  };
  const line = (value) => {
    if (value === "") return dispatch();
    if (value.startsWith("data:")) data.push(value.slice(5).replace(/^ /, ""));
    return undefined;
  };
  const cancel = () => {
    try {
      reader.cancel().catch(() => {});
    } catch {}
  };
  signal?.addEventListener?.("abort", cancel, { once: true });
  try {
    while (true) {
      const { value, done } = await reader.read();
      receivedBytes += value?.byteLength ?? 0;
      if (receivedBytes > MAX_MCP_BYTES) throw new Error(`Invalid ${label} MCP payload: exceeds ${MAX_MCP_BYTES}-byte limit`);
      buffer += decoder.decode(value, { stream: !done });
      if (sse) {
        if (skipLF && buffer.length > 0) {
          if (buffer.startsWith("\n")) buffer = buffer.slice(1);
          skipLF = false;
        }
        let end;
        while ((end = /[\r\n]/.exec(buffer))) {
          skipLF = end[0] === "\r" && end.index === buffer.length - 1;
          const width = buffer.slice(end.index, end.index + 2) === "\r\n" ? 2 : 1;
          const result = line(buffer.slice(0, end.index));
          buffer = buffer.slice(end.index + width);
          if (result !== undefined) return result;
        }
      }
      if (done) break;
    }
    if (!sse) {
      const result = parse(buffer);
      if (result !== undefined) return result;
    }
    throw new Error(`Invalid ${label} MCP response: no matching response before stream ended`);
  } finally {
    signal?.removeEventListener?.("abort", cancel);
    cancel();
    try {
      reader.releaseLock();
    } catch {}
  }
}

async function mcpRequest(endpoint, body, { headers = {}, timeout = 25_000, signal: callerSignal, label = "search", expectResult = true } = {}) {
  const signal = signalFor(callerSignal, timeout);
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal,
    });
  } catch (error) {
    if (callerSignal?.aborted) throw new Error(`${label} search cancelled`);
    if (error?.name === "TimeoutError" || signal?.reason?.name === "TimeoutError") throw timeoutError(label, timeout);
    throw new Error(`${label} request failed: ${error?.message ?? error}`);
  }
  if (!response.ok) {
    const retry = cleanRetryAfter(response.headers.get("Retry-After"));
    try {
      response.body?.cancel?.().catch(() => {});
    } catch {}
    throw apiError(response.status, `${label} MCP HTTP ${response.status}${retry ? `, retry after ${retry}s` : ""}`, retry);
  }
  if (!expectResult) {
    try {
      response.body?.cancel?.().catch(() => {});
    } catch {}
    return response;
  }
  return { result: await readMCPResult(response, signal, body.id, label), response };
}

export async function callMCPTool(endpoint, name, args, options = {}) {
  const { label = "search", headers = {} } = options;
  const id = 1;
  const { result } = await mcpRequest(
    endpoint,
    { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } },
    { ...options, headers, label },
  );
  if (result.isError === true) throw new Error(`${label} MCP search tool failed`);
  return result;
}

export function extractMCPResults(result, label, { arrayKeys = ["results"], maxJSONDepth = 1, decodeStructuredContent = false } = {}) {
  const primaryKey = arrayKeys[0];
  const extract = (value, depth) => {
    let decoded = value;
    for (let i = 0; i < depth && typeof decoded === "string"; i++) {
      if (new TextEncoder().encode(decoded).byteLength > MAX_MCP_BYTES) {
        throw new Error(`Invalid ${label} MCP payload: exceeds ${MAX_MCP_BYTES}-byte limit`);
      }
      try {
        decoded = JSON.parse(decoded);
      } catch {
        return undefined;
      }
    }
    if (Array.isArray(decoded)) return primaryKey === "results" ? { results: decoded } : undefined;
    if (decoded === null || typeof decoded !== "object") return undefined;
    for (const key of arrayKeys) {
      if (Array.isArray(decoded[key])) {
        return key === primaryKey ? decoded : { ...decoded, [primaryKey]: decoded[key] };
      }
    }
    return undefined;
  };

  const structured = extract(result?.structuredContent, decodeStructuredContent ? maxJSONDepth : 0);
  if (structured) return structured;
  for (const part of Array.isArray(result?.content) ? result.content : []) {
    if (part?.type !== "text" || typeof part.text !== "string") continue;
    const parsed = extract(part.text, maxJSONDepth);
    if (parsed) return parsed;
  }
  throw new Error(`Invalid ${label} MCP search result: expected results array`);
}

export async function callMCPSearch(endpoint, name, args, options = {}) {
  const { label = "search", arrayKey = "results" } = options;
  const result = await callMCPTool(endpoint, name, args, options);
  return extractMCPResults(result, label, { arrayKeys: [arrayKey] });
}

// Streamable HTTP MCP session: initialize → notifications/initialized →
// tools/list → tools/call → best-effort DELETE.
export async function callSessionMCPTool({
  endpoint,
  headers = {},
  toolNames,
  argumentsForSchema,
  timeout = 25_000,
  signal: callerSignal,
  label = "search",
}) {
  const started = Date.now();
  const deadline = timeout > 0 ? started + timeout : undefined;
  let sessionID;
  let protocolVersion;
  let requestID = 0;

  const remaining = () => {
    if (deadline === undefined) return timeout;
    const value = deadline - Date.now();
    if (value <= 0) throw timeoutError(label, timeout);
    return value;
  };
  const commonHeaders = () => ({
    ...headers,
    ...(sessionID ? { "Mcp-Session-Id": sessionID } : {}),
    ...(protocolVersion ? { "MCP-Protocol-Version": protocolVersion } : {}),
  });

  try {
    const initializeID = ++requestID;
    const init = await mcpRequest(
      endpoint,
      {
        jsonrpc: "2.0",
        id: initializeID,
        method: "initialize",
        params: {
          protocolVersion: LATEST_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: CLIENT_INFO,
        },
      },
      { label, timeout: remaining(), signal: callerSignal, headers: commonHeaders() },
    );
    const receivedSessionID = init.response.headers.get("Mcp-Session-Id")?.trim();
    if (!receivedSessionID) throw new Error(`Invalid ${label} MCP response: missing session ID`);
    if (![...receivedSessionID].every((c) => c.charCodeAt(0) >= 0x21 && c.charCodeAt(0) <= 0x7e)) {
      throw new Error(`Invalid ${label} MCP response: invalid session ID`);
    }
    sessionID = receivedSessionID;
    protocolVersion = init.result?.protocolVersion;
    if (!SUPPORTED_PROTOCOL_VERSIONS.has(protocolVersion)) {
      throw new Error(`Invalid ${label} MCP response: unsupported protocol version`);
    }

    await mcpRequest(
      endpoint,
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { label, timeout: remaining(), signal: callerSignal, headers: commonHeaders(), expectResult: false },
    );

    const listed = await mcpRequest(
      endpoint,
      { jsonrpc: "2.0", id: ++requestID, method: "tools/list", params: {} },
      { label, timeout: remaining(), signal: callerSignal, headers: commonHeaders() },
    );
    const tools = listed.result?.tools;
    if (!Array.isArray(tools)) throw new Error(`Invalid ${label} MCP response: tools must be an array`);
    const tool = toolNames.map((name) => tools.find((entry) => entry?.name === name)).find(Boolean);
    if (!tool) {
      const available = tools.map((entry) => entry?.name).filter(Boolean).slice(0, 8).join(", ");
      throw new Error(`${label} MCP server did not publish a supported Web Search tool${available ? ` (available: ${available})` : ""}`);
    }
    const schema = object(tool.inputSchema) ? tool.inputSchema : {};
    const args = await argumentsForSchema(schema, tool.name);
    const callID = ++requestID;
    const called = await mcpRequest(
      endpoint,
      { jsonrpc: "2.0", id: callID, method: "tools/call", params: { name: tool.name, arguments: args } },
      { label, timeout: remaining(), signal: callerSignal, headers: commonHeaders() },
    );
    if (called.result?.isError === true) throw new Error(`${label} MCP search tool failed`);
    return { result: called.result, toolName: tool.name, schema, arguments: args };
  } finally {
    if (sessionID) {
      // Session cleanup has its own short budget and must not hide the search
      // result or failure.
      try {
        await fetch(endpoint, {
          method: "DELETE",
          headers: {
            Accept: "application/json, text/event-stream",
            ...commonHeaders(),
          },
          redirect: "error",
          signal: signalFor(undefined, 1000),
        });
      } catch {}
    }
  }
}
