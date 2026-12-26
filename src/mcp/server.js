// Stateless MCP (Model Context Protocol) server endpoint over Streamable HTTP.
// Clients: Claude Code, Codex, OpenClaw, OpenCode, Magpie.

import { VERSION } from "../config.js";
import { formatMarkdown, formatText, runSearch } from "../search.js";

export const SUPPORTED_PROTOCOL_VERSIONS = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];
const LATEST_PROTOCOL_VERSION = "2025-06-18";

const SEARCH_INPUT_SCHEMA = {
  type: "object",
  properties: {
    query: {
      type: "string",
      description: "The search query string",
    },
    count: {
      type: "integer",
      minimum: 1,
      maximum: 20,
      default: 6,
      description: "Results requested per provider (1-20, default 6)",
    },
    providers: {
      type: "array",
      items: { type: "string" },
      description:
        "Optional provider IDs to use, e.g. [\"duckduckgo\",\"brave\",\"anysearch\",\"bocha\"]. Defaults to all enabled providers. See the web_search_providers tool for the available list.",
    },
    responseFormat: {
      type: "string",
      enum: ["markdown", "text", "json"],
      default: "markdown",
      description: "How the result text is formatted",
    },
  },
  required: ["query"],
};

const TOOLS = [
  {
    name: "web_search",
    description:
      "Search the web for current information, news, or any topic. Aggregates scraping engines (DuckDuckGo, Brave, Bing, Google) and magpie-websearch API providers (AnySearch, Bocha, Jina, Kagi, Keenable, Linkup, Metaso, Moonshot, Ollama, Parallel, Perplexity, Querit, SerpApi, Serper, StepFun, TinyFish, Zhipu, Z.ai and more). Returns aggregated results with source URLs.",
    inputSchema: SEARCH_INPUT_SCHEMA,
  },
  {
    name: "search",
    description: "Alias of web_search (cloudflare-search compatible).",
    inputSchema: SEARCH_INPUT_SCHEMA,
  },
  {
    name: "web_search_providers",
    description: "List the configured search providers, whether each is enabled and whether its key is configured.",
    inputSchema: { type: "object", properties: {} },
  },
];

function rpcResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

function textResult(payload, structured) {
  const result = { content: [{ type: "text", text: payload }], isError: false };
  if (structured) result.structuredContent = structured;
  return result;
}

async function callTool(runtime, params) {
  const name = params?.name;
  const args = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
  if (name === "web_search_providers") {
    const list = Object.values(runtime.providers).map((p) => ({
      id: p.meta.id,
      label: p.meta.label,
      kind: p.meta.kind,
      enabled: p.enabled,
      configured: p.configured,
      keyOptional: Boolean(p.meta.keyOptional),
      description: p.meta.description,
    }));
    return textResult(JSON.stringify(list, null, 2), { providers: list });
  }
  if (name !== "web_search" && name !== "search") {
    const error = new Error(`Unknown tool: ${name}`);
    error.code = -32602;
    throw error;
  }
  const query = args.query ?? args.q;
  if (typeof query !== "string" || !query.trim()) {
    const error = new Error("query must be a non-empty string");
    error.code = -32602;
    throw error;
  }
  let providers = args.providers ?? args.engines;
  if (typeof providers === "string") providers = providers.split(",").map((s) => s.trim()).filter(Boolean);
  if (!Array.isArray(providers)) providers = undefined;
  const count = Number.isFinite(Number(args.count)) ? Number(args.count) : 6;
  const format = ["markdown", "text", "json"].includes(args.responseFormat) ? args.responseFormat : "markdown";

  const result = await runSearch(runtime, { query, providers, count });
  const structured = {
    query: result.query,
    number_of_results: result.number_of_results,
    enabled_engines: result.enabled_engines,
    unresponsive_engines: result.unresponsive_engines,
    results: result.results,
    errors: result.errors,
  };
  const text =
    format === "json" ? JSON.stringify(structured, null, 2) : format === "text" ? formatText(result) : formatMarkdown(result);
  return textResult(text, structured);
}

async function handleMessage(runtime, message) {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return rpcError(null, -32600, "Invalid Request");
  }
  const { id, method, params } = message;
  const isNotification = id === undefined || id === null;

  if (method === "initialize") {
    const requested = params?.protocolVersion;
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST_PROTOCOL_VERSION;
    return rpcResult(id, {
      protocolVersion,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "cf-magpie-search", version: VERSION },
      instructions:
        "Aggregated web search on Cloudflare Workers. Call web_search with { query, count?, providers?, responseFormat? }.",
    });
  }
  if (method === "notifications/initialized" || method === "notifications/cancelled") return null;
  if (isNotification) return null;
  if (method === "ping") return rpcResult(id, {});
  if (method === "tools/list") return rpcResult(id, { tools: TOOLS });
  if (method === "resources/list") return rpcResult(id, { resources: [] });
  if (method === "prompts/list") return rpcResult(id, { prompts: [] });
  if (method === "tools/call") {
    try {
      const result = await callTool(runtime, params);
      return rpcResult(id, result);
    } catch (error) {
      if (error?.code === -32602) return rpcError(id, -32602, error.message);
      return rpcResult(id, {
        content: [{ type: "text", text: `Search failed: ${error?.message ?? error}` }],
        isError: true,
      });
    }
  }
  return rpcError(id, -32601, `Method not found: ${method}`);
}

export async function handleMCPRequest(request, runtime) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(rpcError(null, -32700, "Parse error"), 400);
  }

  if (Array.isArray(body)) {
    if (body.length === 0) return jsonResponse(rpcError(null, -32600, "Invalid Request"), 400);
    const responses = (await Promise.all(body.map((message) => handleMessage(runtime, message)))).filter(Boolean);
    if (responses.length === 0) return new Response(null, { status: 202 });
    return jsonResponse(responses, 200);
  }

  const response = await handleMessage(runtime, body);
  if (response === null) return new Response(null, { status: 202 });
  return jsonResponse(response, 200);
}

export function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
