// cf-magpie-search — Cloudflare Worker entry point.
// Routes: / (setup/login/UI), /search (aggregated API), /mcp (MCP),
// /api/providers, /api/config, /api/auth/*, /health.
//
// Access control: the first browser visit sets an access key (stored as a
// PBKDF2 hash in KV SETTINGS); every later request needs that key via session
// cookie, Authorization: Bearer, X-API-Key or ?token=. Env TOKEN/ADMIN_TOKEN
// keep working as break-glass tokens.

import {
  describeRuntime,
  getEnv,
  loadRuntime,
  maskKey,
  normalizeKeyList,
  parseList,
  PROVIDER_MAP,
  readStoredConfig,
  VERSION,
  writeStoredConfig,
} from "./config.js";
import {
  authMode,
  authenticate,
  clearSessionCookie,
  createAuthRecord,
  createSessionCookie,
  getAuthRecord,
  saveAuthRecord,
  sessionRecord,
  timingSafeEqual,
  validateKey,
  verifyKey,
} from "./auth.js";
import { formatMarkdown, formatText, prepareSearch } from "./search.js";
import { handleMCPRequest } from "./mcp/server.js";
import { renderHome, renderLoginPage, renderSetupPage } from "./ui.js";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-API-Key",
  "Access-Control-Max-Age": "86400",
};

function finalize(response) {
  // Only dynamic routes reach the Worker. Public assets are served by the CDN.
  for (const [k, v] of Object.entries(CORS_HEADERS)) response.headers.set(k, v);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  return response;
}

function json(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

function html(body, status = 200, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      ...extraHeaders,
    },
  });
}

async function readJson(request) {
  try {
    const body = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

async function readParams(request, url) {
  if (request.method === "GET" || request.method === "HEAD") {
    return Object.fromEntries(url.searchParams.entries());
  }
  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  if (contentType.includes("application/json")) {
    try {
      const body = await request.json();
      return body && typeof body === "object" && !Array.isArray(body) ? body : {};
    } catch {
      return {};
    }
  }
  if (contentType.includes("form-urlencoded") || contentType.includes("multipart/form-data")) {
    try {
      const form = await request.formData();
      return Object.fromEntries(form.entries());
    } catch {
      return {};
    }
  }
  return Object.fromEntries(url.searchParams.entries());
}

function toProviderList(value) {
  if (Array.isArray(value)) return value.map((v) => String(v));
  if (typeof value === "string" && value.trim()) return parseList(value);
  return undefined;
}

function normalizePath(pathname) {
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.replace(/\/+$/, "");
  return pathname;
}

async function handleSearch(request, url, runtime) {
  const params = await readParams(request, url);
  const query = params.q ?? params.query;
  const providers = toProviderList(params.providers ?? params.engines);
  const count = params.count ?? params.limit ?? params.num;
  const format = String(params.format || "json").toLowerCase();

  try {
    if (format === "ndjson") {
      const controller = new AbortController();
      const execute = prepareSearch(runtime, { query, providers, count, signal: controller.signal });
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(sink) {
          const send = (event) => {
            if (!controller.signal.aborted) sink.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
          };
          try {
            const result = await execute((results) => send({ type: "preview", results }));
            send({ type: "complete", ...result });
          } catch {
            send({ type: "error", message: "搜索未完成，请重试" });
          } finally {
            if (!controller.signal.aborted) sink.close();
          }
        },
        cancel() { controller.abort(); },
      });
      return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8" } });
    }
    const result = await prepareSearch(runtime, { query, providers, count, signal: request.signal })();
    if (format === "markdown" || format === "md") {
      return new Response(formatMarkdown(result), {
        headers: { "Content-Type": "text/markdown; charset=utf-8", ...CORS_HEADERS },
      });
    }
    if (format === "text" || format === "txt") {
      return new Response(formatText(result), {
        headers: { "Content-Type": "text/plain; charset=utf-8", ...CORS_HEADERS },
      });
    }
    return json(result, 200);
  } catch (error) {
    const status = error?.status || 500;
    return json(
      { error: status === 400 ? "Bad Request" : "Internal Server Error", message: error?.message ?? String(error) },
      status,
    );
  }
}

async function handleConfig(request, runtime, env) {
  if (request.method === "GET") {
    const { stored } = runtime;
    const keys = {};
    for (const [id, value] of Object.entries(stored.keys || {})) {
      const list = normalizeKeyList(value);
      if (list.length > 0) keys[id] = { count: list.length, hints: list.map(maskKey) };
    }
    return json({
      keys,
      options: stored.options || {},
      enabled: stored.enabled ?? null,
      effective_enabled: runtime.enabled,
      kv: Boolean(env?.SETTINGS?.get),
      providers: describeRuntime(runtime),
    });
  }
  if (request.method !== "POST") {
    return json({ error: "Method Not Allowed" }, 405);
  }

  const body = await readJson(request);
  if (!body) {
    return json({ error: "Bad Request", message: "Expected a JSON object body" }, 400);
  }

  const { stored } = runtime;
  const next = {
    keys: { ...(stored.keys || {}) },
    options: { ...(stored.options || {}) },
    enabled: stored.enabled ?? null,
  };

  if (body.keys && typeof body.keys === "object") {
    for (const [rawId, rawValue] of Object.entries(body.keys)) {
      const id = String(rawId).trim().toLowerCase();
      const known = PROVIDER_MAP.has(id) || id === "google_cx" || id === "google_api_key";
      if (!known) return json({ error: "Bad Request", message: `Unknown provider: ${id}` }, 400);
      const keyId = id === "google_api_key" ? "google" : id;
      const existing = normalizeKeyList(next.keys[keyId]);
      if (keyId === "google_cx") {
        const cx = String(rawValue ?? "").trim();
        if (cx) next.keys.google_cx = cx;
        else delete next.keys.google_cx;
      } else if (Array.isArray(rawValue)) {
        // Full replacement with an explicit list.
        const list = normalizeKeyList(rawValue);
        if (list.length > 0) next.keys[keyId] = list;
        else delete next.keys[keyId];
      } else if (rawValue == null || String(rawValue).trim() === "") {
        // Empty string clears every key for this provider (backward compatible).
        delete next.keys[keyId];
      } else {
        // A single string appends a key (use this to add a second key).
        const value = String(rawValue).trim();
        const list = existing.includes(value) ? existing : [...existing, value];
        next.keys[keyId] = list;
      }
    }
  }
  if (body.removeKeys && typeof body.removeKeys === "object" && !Array.isArray(body.removeKeys)) {
    for (const [rawId, rawIndex] of Object.entries(body.removeKeys)) {
      const id = String(rawId).trim().toLowerCase();
      const known = PROVIDER_MAP.has(id) || id === "google_cx" || id === "google_api_key";
      if (!known) return json({ error: "Bad Request", message: `Unknown provider: ${id}` }, 400);
      const keyId = id === "google_api_key" ? "google" : id;
      const existing = normalizeKeyList(next.keys[keyId]);
      const index = Number(rawIndex);
      if (!Number.isSafeInteger(index) || index < 0 || index >= existing.length) {
        return json({ error: "Bad Request", message: `Invalid key index for ${keyId}` }, 400);
      }
      existing.splice(index, 1);
      if (existing.length > 0) next.keys[keyId] = existing;
      else delete next.keys[keyId];
    }
  }
  if (body.options && typeof body.options === "object" && !Array.isArray(body.options)) {
    for (const [rawId, options] of Object.entries(body.options)) {
      const id = String(rawId).trim().toLowerCase();
      if (!PROVIDER_MAP.has(id)) return json({ error: "Bad Request", message: `Unknown provider: ${id}` }, 400);
      if (options === null) delete next.options[id];
      else if (options && typeof options === "object" && !Array.isArray(options)) {
        next.options[id] = { ...(next.options[id] || {}), ...options };
      } else return json({ error: "Bad Request", message: `options.${id} must be an object` }, 400);
    }
  }
  if (Object.hasOwn(body, "enabled")) {
    if (body.enabled === null) {
      next.enabled = null;
    } else if (Array.isArray(body.enabled)) {
      next.enabled = [...new Set(body.enabled.map((v) => String(v).trim().toLowerCase()).filter((v) => PROVIDER_MAP.has(v)))];
    } else {
      return json({ error: "Bad Request", message: "enabled must be an array of provider IDs or null" }, 400);
    }
  }

  const saved = await writeStoredConfig(env, next);
  // KV is eventually consistent. Return the acknowledged snapshot, not a
  // second read that might still contain the old keys and enabled list.
  const fresh = await loadRuntime(env, saved);
  return json({
    ok: true,
    kv: Boolean(env?.SETTINGS?.get),
    enabled: fresh.enabled,
    providers: describeRuntime(fresh),
  });
}

async function handleChangeKey(request, env, record, envTokens, secure) {
  const body = await readJson(request);
  if (!body) return json({ error: "Bad Request", message: "Expected a JSON object body" }, 400);
  const currentKey = String(body.currentKey ?? "");
  const newKey = String(body.newKey ?? "");
  const invalid = validateKey(newKey);
  if (invalid) return json({ error: "Bad Request", message: invalid }, 400);

  let currentOk = false;
  if (record) currentOk = await verifyKey(currentKey, record);
  if (!currentOk) {
    for (const token of envTokens) {
      if (token && timingSafeEqual(currentKey, token)) {
        currentOk = true;
        break;
      }
    }
  }
  if (!currentOk) {
    return json({ error: "Unauthorized", message: "当前访问密钥不正确" }, 401);
  }
  if (!env?.SETTINGS?.put) {
    return json({ error: "Service Unavailable", message: "未绑定 SETTINGS KV 命名空间，无法保存访问密钥" }, 503);
  }
  const next = await createAuthRecord(newKey);
  next.createdAt = record?.createdAt ?? next.createdAt;
  await saveAuthRecord(env, next);
  const cookie = await createSessionCookie(next, { secure });
  return json({ ok: true }, 200, { "Set-Cookie": cookie });
}

async function handleRequest(request, env) {
  const url = new URL(request.url);
  const path = normalizePath(url.pathname);
  const secure = url.protocol === "https:";

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (path === "/robots.txt" && request.method === "GET") {
    return new Response("User-agent: *\nDisallow: /\n", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  if (path === "/api/logout" && request.method === "POST") {
    return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie({ secure }) });
  }

  const envTokens = [getEnv(env, "TOKEN"), getEnv(env, "ADMIN_TOKEN")].filter(Boolean);
  const needsRuntime = ["/", "/search", "/api/config", "/api/providers", "/mcp"].includes(path);
  const hasCredentials = request.headers.has("Authorization") || request.headers.has("X-API-Key") ||
    request.headers.get("Cookie")?.includes("cfms_session=") || url.searchParams.has("token");
  // No configuration reads on public/auth-only paths. Overlap independent KV
  // reads for signed requests, and build the registry only after validation.
  const [record, snapshot] = await Promise.all([
    getAuthRecord(env),
    needsRuntime && hasCredentials ? readStoredConfig(env) : undefined,
  ]);
  const mode = authMode(record, envTokens);
  const configured = mode !== "none";

  // ---------- public: first-run setup / login / status ----------
  if (path === "/" && request.method === "GET") {
    if (!configured) return html(renderSetupPage({ kv: Boolean(env?.SETTINGS?.put) }));
    const auth = await authenticate(request, url, { record, envTokens });
    if (!auth.ok) return html(renderLoginPage({ mode }));
    if (url.searchParams.has("token")) {
      const cookie = await createSessionCookie(sessionRecord(record, envTokens), { secure });
      return new Response(null, { status: 303, headers: { Location: "/", "Set-Cookie": cookie } });
    }
    return html(renderHome(await loadRuntime(env, snapshot), { authMode: mode }));
  }

  if (path === "/api/auth/status" && request.method === "GET") {
    const auth = configured ? await authenticate(request, url, { record, envTokens }) : { ok: false };
    return json({
      configured,
      mode,
      authenticated: auth.ok,
      kv: Boolean(env?.SETTINGS?.get),
    });
  }

  if (path === "/api/setup" && request.method === "POST") {
    if (configured) {
      return json({ error: "Conflict", message: "访问密钥已设置；重置请删除 KV 中的 auth 记录后重试" }, 409);
    }
    if (!env?.SETTINGS?.put) {
      return json({ error: "Service Unavailable", message: "未绑定 SETTINGS KV 命名空间，无法保存访问密钥" }, 503);
    }
    const body = await readJson(request);
    if (!body) return json({ error: "Bad Request", message: "Expected a JSON object body" }, 400);
    const key = String(body.key ?? "");
    const invalid = validateKey(key);
    if (invalid) return json({ error: "Bad Request", message: invalid }, 400);
    const newRecord = await createAuthRecord(key);
    await saveAuthRecord(env, newRecord);
    const cookie = await createSessionCookie(newRecord, { secure });
    return json({ ok: true }, 200, { "Set-Cookie": cookie });
  }

  if (path === "/api/login" && request.method === "POST") {
    if (!configured) return json({ error: "Conflict", message: "尚未设置访问密钥，请先在首页设置" }, 409);
    const body = await readJson(request);
    if (!body) return json({ error: "Bad Request", message: "Expected a JSON object body" }, 400);
    const key = String(body.key ?? "");
    let ok = false;
    if (record) ok = await verifyKey(key, record);
    if (!ok) {
      for (const token of envTokens) {
        if (token && timingSafeEqual(key, token)) {
          ok = true;
          break;
        }
      }
    }
    if (!ok) return json({ error: "Unauthorized", message: "访问密钥不正确" }, 401);
    const cookie = await createSessionCookie(sessionRecord(record, envTokens), { secure });
    return json({ ok: true, mode }, 200, { "Set-Cookie": cookie });
  }

  if (path === "/health" && request.method === "GET") {
    return json({ ok: true, name: "cf-magpie-search", version: VERSION, configured, locked: configured });
  }

  // ---------- everything below requires the access key ----------
  if (!configured) {
    return json(
      {
        error: "Service Unavailable",
        message: "Service is not initialized: open / in a browser to set the access key",
      },
      503,
    );
  }

  const auth = await authenticate(request, url, { record, envTokens });
  if (!auth.ok) {
    return json(
      {
        error: "Unauthorized",
        message: "Access key required: Authorization: Bearer <key>, X-API-Key, ?token=, or sign in via /",
      },
      401,
    );
  }

  if (path === "/api/auth/key") {
    if (request.method !== "POST") return json({ error: "Method Not Allowed" }, 405);
    return handleChangeKey(request, env, record, envTokens, secure);
  }

  const runtime = needsRuntime ? await loadRuntime(env, snapshot) : null;
  if (path === "/api/providers" && request.method === "GET") {
    return json({
      providers: describeRuntime(runtime),
      enabled: runtime.enabled,
      token_required: true,
      auth_mode: mode,
    });
  }

  if (path === "/api/config") {
    return handleConfig(request, runtime, env);
  }

  if (path === "/search") {
    if (request.method !== "GET" && request.method !== "POST") {
      return json({ error: "Method Not Allowed" }, 405);
    }
    return handleSearch(request, url, runtime);
  }

  if (path === "/mcp") {
    if (request.method === "GET") {
      return json(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32000, message: "Method Not Allowed: this MCP server is stateless; POST JSON-RPC to /mcp" },
        },
        405,
      );
    }
    if (request.method !== "POST") {
      return json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Method Not Allowed" } }, 405);
    }
    return handleMCPRequest(request, runtime);
  }

  return json({ error: "Not Found", message: `No route for ${request.method} ${path}` }, 404);
}

export default {
  async fetch(request, env, ctx) {
    try {
      const response = await handleRequest(request, env);
      return finalize(response);
    } catch (error) {
      if (error?.status === 503) return finalize(json({ error: "Service Unavailable", message: error.message }, 503));
      console.error("[cf-magpie-search] unhandled error:", error.name);
      return finalize(json({ error: "Internal Server Error" }, 500));
    }
  },
};
