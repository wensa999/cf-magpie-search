import test from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";

const origin = "https://cf-magpie-search.test";
const AUTH = { Authorization: "Bearer tok-123" };

async function call(env, path, init = {}) {
  const res = await worker.fetch(new Request(origin + path, init), env, {});
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {}
  return { res, text, json };
}

function postMCP(env, body, headers = {}) {
  return call(env, "/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

test("worker: unconfigured instance shows setup page and locks APIs", async () => {
  const env = {};
  const health = await call(env, "/health");
  assert.equal(health.res.status, 200);
  assert.equal(health.json.name, "cf-magpie-search");
  assert.equal(health.json.configured, false);

  const home = await call(env, "/");
  assert.equal(home.res.status, 200);
  assert.match(home.res.headers.get("content-type"), /text\/html/);
  assert.match(home.text, /首次设置访问密钥/);
  assert.match(home.text, /\/api\/setup/);
  assert.match(home.res.headers.get("access-control-allow-origin"), /\*/);

  const locked = await call(env, "/search?q=hello");
  assert.equal(locked.res.status, 503);
  assert.match(locked.json.message, /not initialized/);

  const mcp = await postMCP(env, { jsonrpc: "2.0", id: 1, method: "ping" });
  assert.equal(mcp.res.status, 503);

  const robots = await call(env, "/robots.txt");
  assert.match(robots.text, /Disallow/);
});

test("worker: OPTIONS preflight returns CORS headers", async () => {
  const { res } = await call({}, "/search", { method: "OPTIONS" });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  assert.match(res.headers.get("access-control-allow-methods"), /POST/);
});

test("worker: /api/providers requires auth and never leaks keys", async () => {
  const env = { TOKEN: "tok-123", BOCHA_KEY: "secret-bocha", KEYS_JSON: JSON.stringify({ jina: "secret-jina" }) };
  const unauth = await call(env, "/api/providers");
  assert.equal(unauth.res.status, 401);

  const { res, json } = await call(env, "/api/providers", { headers: AUTH });
  assert.equal(res.status, 200);
  assert.equal(json.providers.length, 25);
  assert.equal(json.providers.find((p) => p.id === "bocha").configured, true);
  assert.equal(json.providers.find((p) => p.id === "jina").configured, true);
  assert.ok(!JSON.stringify(json).includes("secret-bocha"));
  assert.ok(json.enabled.includes("bocha"));
  assert.equal(json.token_required, true);
  assert.equal(json.auth_mode, "env");
});

test("worker: TOKEN protects /search and /mcp, query token accepted", async () => {
  const env = { TOKEN: "tok-123", ENABLED_PROVIDERS: "duckduckgo" };
  const noAuth = await call(env, "/search?q=hello");
  assert.equal(noAuth.res.status, 401);
  assert.equal(noAuth.json.error, "Unauthorized");

  const queryToken = await call(env, "/search?q=hello&token=tok-123&providers=nope");
  assert.equal(queryToken.res.status, 400);
  assert.equal(queryToken.json.message.includes("No known providers"), true);

  const bearer = await call(env, "/search?q=hello&providers=nope", { headers: AUTH });
  assert.equal(bearer.res.status, 400);

  const mcpNoAuth = await postMCP(env, { jsonrpc: "2.0", id: 1, method: "ping" });
  assert.equal(mcpNoAuth.res.status, 401);
  const mcpAuth = await postMCP(env, { jsonrpc: "2.0", id: 1, method: "ping" }, AUTH);
  assert.equal(mcpAuth.res.status, 200);
  assert.deepEqual(mcpAuth.json.result, {});
});

test("worker: /search POST JSON body and markdown format with mocked upstream", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("html.duckduckgo.com")) {
      return new Response(
        `<div class="result results_links"><h2><a class="result__a" href="https://example.com/x">Example X</a></h2><a class="result__snippet" href="#">Snippet X</a></div>`,
        { status: 200 },
      );
    }
    return new Response("{}", { status: 404 });
  };
  try {
    const env = { TOKEN: "tok-123", ENABLED_PROVIDERS: "duckduckgo", CACHE_TTL: "0" };
    const res = await call(env, "/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify({ query: "example", providers: ["duckduckgo"], count: 3 }),
    });
    assert.equal(res.res.status, 200);
    assert.equal(res.json.number_of_results, 1);
    assert.equal(res.json.results[0].title, "Example X");
    assert.equal(res.json.results[0].engine, "duckduckgo");
    assert.equal(res.json.enabled_engines[0], "duckduckgo");
    assert.equal(res.json.providers[0].ok, true);

    const md = await call(env, "/search?q=example&providers=duckduckgo&format=markdown&count=3", { headers: AUTH });
    assert.equal(md.res.status, 200);
    assert.match(md.res.headers.get("content-type"), /text\/markdown/);
    assert.match(md.text, /1\. \[Example X\]\(https:\/\/example\.com\/x\)/);
  } finally {
    globalThis.fetch = original;
  }
});

test("worker: /api/config writes keys and enabled list (env token mode)", async () => {
  const original = globalThis.fetch;
  let seenAuth;
  globalThis.fetch = async (url, init = {}) => {
    seenAuth = init.headers?.Authorization;
    return new Response(
      JSON.stringify({ code: 200, data: { webPages: { value: [{ name: "B", url: "https://b.example", snippet: "s" }] } } }),
      { status: 200 },
    );
  };
  try {
    const env = { ADMIN_TOKEN: "adm-1" };
    const unauth = await call(env, "/api/config", {
      method: "POST",
      body: "{}",
      headers: { "Content-Type": "application/json" },
    });
    assert.equal(unauth.res.status, 401);

    const admin = { Authorization: "Bearer adm-1" };
    const save = await call(env, "/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...admin },
      body: JSON.stringify({ keys: { bocha: "bocha-live-key" }, enabled: ["bocha"] }),
    });
    assert.equal(save.res.status, 200);
    assert.equal(save.json.ok, true);
    assert.deepEqual(save.json.enabled, ["bocha"]);
    assert.equal(save.json.providers.find((p) => p.id === "bocha").configured, true);
    assert.ok(!JSON.stringify(save.json).includes("bocha-live-key"));

    const search = await call(env, "/search?q=test&count=1", { headers: admin });
    assert.equal(search.res.status, 200);
    assert.equal(search.json.results[0].title, "B");
    assert.equal(seenAuth, "Bearer bocha-live-key");

    const config = await call(env, "/api/config", { headers: admin });
    assert.equal(config.json.keys.bocha.count, 1);
    assert.equal(config.json.keys.bocha.hints.length, 1);
    assert.match(config.json.keys.bocha.hints[0], /^••••/);
    assert.deepEqual(config.json.effective_enabled, ["bocha"]);

    // Adding a second key: a non-empty string appends to the provider's key list.
    const addSecond = await call(env, "/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...admin },
      body: JSON.stringify({ keys: { bocha: "bocha-second-key" } }),
    });
    assert.equal(addSecond.res.status, 200);
    assert.equal(addSecond.json.providers.find((p) => p.id === "bocha").keyCount, 2);
    const config2 = await call(env, "/api/config", { headers: admin });
    assert.equal(config2.json.keys.bocha.count, 2);
    assert.equal(config2.json.keys.bocha.hints.length, 2);

    // Removing one key by index: the remaining key is the one used for search.
    const removeFirst = await call(env, "/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...admin },
      body: JSON.stringify({ removeKeys: { bocha: 0 } }),
    });
    assert.equal(removeFirst.res.status, 200);
    assert.equal(removeFirst.json.providers.find((p) => p.id === "bocha").keyCount, 1);
    const search2 = await call(env, "/search?q=test&count=1", { headers: admin });
    assert.equal(search2.res.status, 200);
    assert.equal(seenAuth, "Bearer bocha-second-key");

    const badRemove = await call(env, "/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...admin },
      body: JSON.stringify({ removeKeys: { bocha: 5 } }),
    });
    assert.equal(badRemove.res.status, 400);

    const bad = await call(env, "/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...admin },
      body: JSON.stringify({ keys: { nope: "x" } }),
    });
    assert.equal(bad.res.status, 400);

    // cleanup in-memory store
    await call(env, "/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...admin },
      body: JSON.stringify({ keys: { bocha: "" }, enabled: null }),
    });
  } finally {
    globalThis.fetch = original;
  }
});

test("worker: MCP initialize / tools/list / tools/call / notification / GET 405", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("api.anysearch.com")) {
      return new Response(
        JSON.stringify({
          code: 0,
          data: { results: [{ title: "MCP Result", url: "https://mcp.example/a", content: "mcp snippet" }] },
        }),
        { status: 200 },
      );
    }
    return new Response("{}", { status: 404 });
  };
  try {
    const env = { TOKEN: "tok-123", ENABLED_PROVIDERS: "anysearch", CACHE_TTL: "0" };

    const init = await postMCP(
      env,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1" } },
      },
      AUTH,
    );
    assert.equal(init.res.status, 200);
    assert.equal(init.json.result.protocolVersion, "2025-03-26");
    assert.equal(init.json.result.serverInfo.name, "cf-magpie-search");
    assert.ok(init.json.result.capabilities.tools);

    const unknownVersion = await postMCP(
      env,
      { jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } },
      AUTH,
    );
    assert.equal(unknownVersion.json.result.protocolVersion, "2025-06-18");

    const notify = await postMCP(env, { jsonrpc: "2.0", method: "notifications/initialized" }, AUTH);
    assert.equal(notify.res.status, 202);

    const list = await postMCP(env, { jsonrpc: "2.0", id: 3, method: "tools/list", params: {} }, AUTH);
    const names = list.json.result.tools.map((t) => t.name);
    assert.deepEqual(names, ["web_search", "search", "web_search_providers"]);

    const providersTool = await postMCP(
      env,
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "web_search_providers", arguments: {} } },
      AUTH,
    );
    assert.equal(providersTool.json.result.structuredContent.providers.length, 25);

    const called = await postMCP(
      env,
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "web_search", arguments: { query: "hello mcp", count: 3 } },
      },
      AUTH,
    );
    assert.equal(called.res.status, 200);
    assert.equal(called.json.result.isError, false);
    assert.match(called.json.result.content[0].text, /MCP Result/);
    assert.equal(called.json.result.structuredContent.results[0].url, "https://mcp.example/a");
    assert.equal(called.json.result.structuredContent.number_of_results, 1);

    const jsonFormat = await postMCP(
      env,
      {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: { name: "search", arguments: { query: "hello mcp", count: 3, responseFormat: "json" } },
      },
      AUTH,
    );
    assert.equal(JSON.parse(jsonFormat.json.result.content[0].text).results.length, 1);

    const badTool = await postMCP(
      env,
      { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "nope", arguments: {} } },
      AUTH,
    );
    assert.equal(badTool.json.error.code, -32602);

    const missingQuery = await postMCP(
      env,
      { jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "web_search", arguments: {} } },
      AUTH,
    );
    assert.equal(missingQuery.json.error.code, -32602);

    const unknownMethod = await postMCP(env, { jsonrpc: "2.0", id: 9, method: "does/not/exist" }, AUTH);
    assert.equal(unknownMethod.json.error.code, -32601);

    const getMcp = await call(env, "/mcp", { headers: AUTH });
    assert.equal(getMcp.res.status, 405);
    assert.equal(getMcp.json.error.code, -32000);

    const batch = await call(env, "/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH },
      body: JSON.stringify([
        { jsonrpc: "2.0", id: 10, method: "ping" },
        { jsonrpc: "2.0", id: 11, method: "tools/list" },
      ]),
    });
    assert.equal(batch.res.status, 200);
    assert.equal(batch.json.length, 2);

    const parseError = await call(env, "/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH },
      body: "{",
    });
    assert.equal(parseError.res.status, 400);
    assert.equal(parseError.json.error.code, -32700);
  } finally {
    globalThis.fetch = original;
  }
});
