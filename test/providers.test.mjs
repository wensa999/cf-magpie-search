import test from "node:test";
import assert from "node:assert/strict";

import { createAnysearch } from "../src/providers/anysearch.js";
import { createBocha } from "../src/providers/bocha.js";
import { createJina } from "../src/providers/jina.js";
import { createKagi } from "../src/providers/kagi.js";
import { createKeenable } from "../src/providers/keenable.js";
import { createLinkup } from "../src/providers/linkup.js";
import { createMetaso } from "../src/providers/metaso.js";
import { createMoonshotIntl, createMoonshotCN } from "../src/providers/moonshot.js";
import { createOllama } from "../src/providers/ollama.js";
import { createParallel } from "../src/providers/parallel.js";
import { createPerplexity } from "../src/providers/perplexity.js";
import { createQuerit } from "../src/providers/querit.js";
import { createSerpapi } from "../src/providers/serpapi.js";
import { createSerper } from "../src/providers/serper.js";
import { createStepfun } from "../src/providers/stepfun.js";
import { createTinyfish } from "../src/providers/tinyfish.js";
import { createZai, createZhipu } from "../src/providers/zhipu.js";
import { createZaiCoding, createZhipuCoding } from "../src/providers/zhipu-coding.js";

const KEY = "test-key-123";

function makeCtx(id, overrides = {}) {
  return {
    id,
    env: {},
    key: KEY,
    key2: "",
    options: {},
    baseUrl: "",
    cacheTTL: 0,
    maxTimeout: 5000,
    ...overrides,
  };
}

function jsonResponse(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

async function withFetch(mock, fn) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init, body: init.body ? JSON.parse(init.body) : undefined });
    return mock(String(url), init, calls.length);
  };
  try {
    const value = await fn(calls);
    return value;
  } finally {
    globalThis.fetch = original;
  }
}

const mcpStateless = (payload) =>
  jsonResponse({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: JSON.stringify(payload) }] } });

test("anysearch: POST body, optional auth and parsing", async () => {
  await withFetch(
    () => jsonResponse({ code: 0, data: { results: [{ title: "A", url: "https://a.example", content: "ca" }] } }),
    async (calls) => {
      const provider = createAnysearch(makeCtx("anysearch", { key: "", options: { zone: "cn", format: "json" } }));
      const rows = await provider.search({ query: " hello ", count: 3 });
      assert.equal(rows.length, 1);
      assert.equal(rows[0].description, "ca");
      const call = calls[0];
      assert.match(call.url, /api\.anysearch\.com\/v1\/search/);
      assert.equal(call.init.method, "POST");
      assert.equal(call.init.headers.Authorization, undefined);
      assert.deepEqual(call.body, { query: "hello", max_results: 3, zone: "cn", format: "json" });
    },
  );
  await withFetch(
    () => jsonResponse({ code: 0, data: { results: [] } }),
    async (calls) => {
      const provider = createAnysearch(makeCtx("anysearch"));
      await provider.search({ query: "q", count: 1 });
      assert.equal(calls[0].init.headers.Authorization, "Bearer " + KEY);
    },
  );
  await withFetch(
    () => jsonResponse({ error: "quota" }, 402),
    async () => {
      const provider = createAnysearch(makeCtx("anysearch"));
      await assert.rejects(() => provider.search({ query: "q", count: 1 }), /quota exhausted/);
    },
  );
});

test("bocha: body, bearer auth, webPages parsing", async () => {
  await withFetch(
    () =>
      jsonResponse({
        code: 200,
        data: {
          webPages: {
            value: [
              { name: "B", url: "https://b.example", snippet: "snip", summary: "sum", datePublished: "2024-05-01" },
            ],
          },
        },
      }),
    async (calls) => {
      const provider = createBocha(makeCtx("bocha", { options: { summary: true, freshness: "week" } }));
      const rows = await provider.search({ query: "bocha", count: 4 });
      assert.equal(rows[0].title, "B");
      assert.equal(rows[0].description, "sum");
      assert.equal(rows[0].age, "2024-05-01");
      assert.equal(calls[0].init.headers.Authorization, "Bearer " + KEY);
      assert.deepEqual(calls[0].body, { query: "bocha", count: 4, summary: true, freshness: "week" });
    },
  );
});

test("jina: no-content header, data parsing, full content", async () => {
  const payload = {
    code: 200,
    status: 20000,
    data: [{ title: "J", url: "https://j.example", description: "desc", content: "full text", publishedTime: "2024-01-01" }],
  };
  await withFetch(
    () => jsonResponse(payload),
    async (calls) => {
      const provider = createJina(makeCtx("jina", { options: { content: "snippet" } }));
      const rows = await provider.search({ query: "jina", count: 2 });
      assert.equal(rows[0].description, "desc");
      assert.equal(calls[0].init.headers["X-Respond-With"], "no-content");
      assert.deepEqual(calls[0].body, { q: "jina", num: 2 });
    },
  );
  await withFetch(
    () => jsonResponse(payload),
    async (calls) => {
      const provider = createJina(makeCtx("jina", { options: { content: "full" } }));
      const rows = await provider.search({ query: "jina", count: 2 });
      assert.equal(rows[0].description, "full text");
      assert.equal(calls[0].init.headers["X-Respond-With"], undefined);
    },
  );
});

test("kagi: workflow body and data.search parsing", async () => {
  await withFetch(
    () => jsonResponse({ data: { search: [{ title: "K", url: "https://k.example", snippet: "ks", time: "2024-02-02" }] } }),
    async (calls) => {
      const provider = createKagi(makeCtx("kagi", { options: { recency: "week", region: "us" } }));
      const rows = await provider.search({ query: "kagi", count: 3 });
      assert.equal(rows[0].description, "ks");
      assert.equal(rows[0].age, "2024-02-02");
      assert.deepEqual(calls[0].body, { query: "kagi", workflow: "search", limit: 3, lens: { time_relative: "week" }, filters: { region: "us" } });
    },
  );
});

test("keenable: anonymous public endpoint and keyed endpoint", async () => {
  await withFetch(
    () => jsonResponse({ results: [{ title: "Ke", url: "https://ke.example", snippet: "s", published_at: "2024-03-03" }] }),
    async (calls) => {
      const anon = createKeenable(makeCtx("keenable", { key: "" }));
      const rows = await anon.search({ query: "keenable", count: 2 });
      assert.equal(rows[0].title, "Ke");
      assert.match(calls[0].url, /\/v1\/search\/public$/);
      assert.equal(calls[0].init.headers["X-API-Key"], undefined);
      assert.equal(calls[0].init.headers["X-Keenable-Title"], "cf-magpie-search");

      const keyed = createKeenable(makeCtx("keenable"));
      await keyed.search({ query: "keenable", count: 2 });
      assert.match(calls[1].url, /\/v1\/search$/);
      assert.equal(calls[1].init.headers["X-API-Key"], KEY);
    },
  );
});

test("linkup: ignores image rows and uses searchResults", async () => {
  await withFetch(
    () =>
      jsonResponse({
        results: [
          { name: "Img", url: "https://img.example", content: "x", type: "image" },
          { name: "L", url: "https://l.example", content: "content", type: "text" },
        ],
      }),
    async (calls) => {
      const provider = createLinkup(makeCtx("linkup"));
      const rows = await provider.search({ query: "linkup", count: 3 });
      assert.equal(rows.length, 1);
      assert.equal(rows[0].title, "L");
      assert.deepEqual(calls[0].body, { q: "linkup", depth: "fast", outputType: "searchResults", maxResults: 3 });
    },
  );
});

test("metaso: scope body and webpages link parsing", async () => {
  await withFetch(
    () => jsonResponse({ webpages: [{ title: "M", link: "https://m.example", snippet: "ms", date: "2024-04-04" }] }),
    async (calls) => {
      const provider = createMetaso(makeCtx("metaso", { options: { scope: "paper" } }));
      const rows = await provider.search({ query: "metaso", count: 2 });
      assert.equal(rows[0].url, "https://m.example/");
      assert.equal(rows[0].age, "2024-04-04");
      assert.deepEqual(calls[0].body, { q: "metaso", scope: "paper", size: 2, concise: true });
    },
  );
});

test("moonshot intl and cn: distinct endpoints, search_results parsing, full content", async () => {
  const payload = { search_results: [{ title: "Mo", url: "https://mo.example", snippet: "sn", text: "full body", date: "2024-06-06" }] };
  await withFetch(
    () => jsonResponse(payload),
    async (calls) => {
      const intl = createMoonshotIntl(makeCtx("moonshot"));
      const rows = await intl.search({ query: "moonshot", count: 2 });
      assert.equal(rows[0].description, "sn");
      assert.match(calls[0].url, /api\.moonshot\.ai\/v1\/tools\/search/);
      assert.deepEqual(calls[0].body, { text_query: "moonshot", limit: 2 });

      const cn = createMoonshotCN(makeCtx("moonshot-cn", { options: { content: "full" } }));
      const cnRows = await cn.search({ query: "moonshot", count: 2 });
      assert.equal(cnRows[0].description, "full body");
      assert.match(calls[1].url, /api\.moonshot\.cn\/v1\/tools\/search/);
      assert.deepEqual(calls[1].body, { text_query: "moonshot", limit: 2, include_content: true });
    },
  );
});

test("ollama: body and results parsing", async () => {
  await withFetch(
    () => jsonResponse({ results: [{ title: "O", url: "https://o.example", content: "oc" }] }),
    async (calls) => {
      const provider = createOllama(makeCtx("ollama"));
      const rows = await provider.search({ query: "ollama", count: 3 });
      assert.equal(rows[0].description, "oc");
      assert.match(calls[0].url, /ollama\.com\/api\/web_search/);
      assert.deepEqual(calls[0].body, { query: "ollama", max_results: 3 });
    },
  );
});

test("parallel: keyed REST body and anonymous stateless MCP", async () => {
  const rowsPayload = { results: [{ title: "P", url: "https://p.example", excerpts: ["e1", "e2"], publish_date: "2024-07-07" }] };
  await withFetch(
    () => jsonResponse(rowsPayload),
    async (calls) => {
      const keyed = createParallel(makeCtx("parallel", { options: { mode: "advanced" } }));
      const rows = await keyed.search({ query: "parallel", count: 2 });
      assert.equal(rows[0].description, "e1\n\ne2");
      assert.equal(calls[0].init.headers["x-api-key"], KEY);
      assert.equal(calls[0].body.objective, "parallel");
      assert.deepEqual(calls[0].body.search_queries, ["parallel"]);
      assert.equal(calls[0].body.mode, "advanced");
      assert.equal(calls[0].body.advanced_settings.max_results, 2);
    },
  );
  await withFetch(
    () => mcpStateless(rowsPayload),
    async (calls) => {
      const anon = createParallel(makeCtx("parallel", { key: "" }));
      const rows = await anon.search({ query: "parallel", count: 2 });
      assert.equal(rows.length, 1);
      assert.equal(rows[0].title, "P");
      assert.match(calls[0].url, /mcp\.parallel\.ai\/mcp/);
      assert.equal(calls[0].body.method, "tools/call");
      assert.equal(calls[0].body.params.name, "web_search");
    },
  );
});

test("perplexity: body filters and results parsing", async () => {
  await withFetch(
    () => jsonResponse({ results: [{ title: "Px", url: "https://px.example", snippet: "s", date: "2024-08-08" }] }),
    async (calls) => {
      const provider = createPerplexity(makeCtx("perplexity", { options: { searchType: "fast", recency: "day", country: "US", language: "en,zh" } }));
      const rows = await provider.search({ query: "pplx", count: 2 });
      assert.equal(rows[0].description, "s");
      assert.deepEqual(calls[0].body, {
        query: "pplx",
        max_results: 2,
        search_type: "fast",
        search_recency_filter: "day",
        country: "US",
        search_language_filter: ["en", "zh"],
      });
    },
  );
});

test("querit: results.result parsing and business error", async () => {
  await withFetch(
    () => jsonResponse({ error_code: 200, results: { result: [{ title: "Q", url: "https://q.example", sentence: ["a", "b"], page_age: "2024-09-09" }] } }),
    async (calls) => {
      const provider = createQuerit(makeCtx("querit"));
      const rows = await provider.search({ query: "querit", count: 2 });
      assert.equal(rows[0].description, "a b");
      assert.equal(calls[0].body.count, 2);
    },
  );
  await withFetch(
    () => jsonResponse({ error_code: 4001, error_msg: "bad", search_id: "sid" }),
    async () => {
      const provider = createQuerit(makeCtx("querit"));
      await assert.rejects(() => provider.search({ query: "q", count: 1 }), /Querit API error 4001: bad/);
    },
  );
});

test("serpapi: GET with api_key and organic_results parsing", async () => {
  await withFetch(
    () => jsonResponse({ search_metadata: { status: "Success" }, organic_results: [{ title: "S", link: "https://s.example", snippet: "ss", date: "2024-10-10" }] }),
    async (calls) => {
      const provider = createSerpapi(makeCtx("serpapi", { options: { gl: "us", safe: "active" } }));
      const rows = await provider.search({ query: "serp api", count: 2 });
      assert.equal(rows[0].url, "https://s.example/");
      assert.equal(calls[0].init.method, "GET");
      assert.match(calls[0].url, /api_key=test-key-123/);
      assert.match(calls[0].url, /engine=google/);
      assert.match(calls[0].url, /gl=us/);
      assert.match(calls[0].url, /safe=active/);
    },
  );
  await withFetch(
    () => new Response("secret upstream detail", { status: 401 }),
    async () => {
      const provider = createSerpapi(makeCtx("serpapi"));
      await assert.rejects(
        () => provider.search({ query: "q", count: 1 }),
        (e) => e.status === 401 && /invalid API key/.test(e.message) && !/secret upstream/.test(e.message),
      );
    },
  );
});

test("serper: X-API-KEY body and organic parsing", async () => {
  await withFetch(
    () => jsonResponse({ organic: [{ title: "Se", link: "https://se.example", snippet: "ses", date: "2024-11-11" }] }),
    async (calls) => {
      const provider = createSerper(makeCtx("serper", { options: { gl: "cn", hl: "zh-cn", tbs: "qdr:w" } }));
      const rows = await provider.search({ query: "serper", count: 2 });
      assert.equal(rows[0].title, "Se");
      assert.equal(calls[0].init.headers["X-API-KEY"], KEY);
      assert.deepEqual(calls[0].body, { q: "serper", num: 10, gl: "cn", hl: "zh-cn", tbs: "qdr:w" });
    },
  );
});

test("stepfun: category body and content preference", async () => {
  await withFetch(
    () => jsonResponse({ results: [{ title: "St", url: "https://st.example", snippet: "sn", content: "full", time: "2024-12-12" }] }),
    async (calls) => {
      const provider = createStepfun(makeCtx("stepfun", { options: { category: "programming", content: "full" } }));
      const rows = await provider.search({ query: "stepfun", count: 2 });
      assert.equal(rows[0].description, "full");
      assert.deepEqual(calls[0].body, { query: "stepfun", n: 2, category: "programming" });
    },
  );
});

test("tinyfish: keyed REST GET and anonymous MCP", async () => {
  await withFetch(
    () => jsonResponse({ results: [{ title: "T", url: "https://t.example", snippet: "ts", date: "2024-01-02" }] }),
    async (calls) => {
      const keyed = createTinyfish(makeCtx("tinyfish", { options: { domainType: "news", location: "us" } }));
      const rows = await keyed.search({ query: "tiny fish", count: 2 });
      assert.equal(rows[0].title, "T");
      assert.match(calls[0].url, /api\.search\.tinyfish\.ai\/\?/);
      assert.match(calls[0].url, /domain_type=news/);
      assert.match(calls[0].url, /location=us/);
      assert.equal(calls[0].init.headers["X-API-Key"], KEY);
    },
  );
  await withFetch(
    () => mcpStateless({ results: [{ title: "T", url: "https://t.example", snippet: "ts" }] }),
    async (calls) => {
      const anon = createTinyfish(makeCtx("tinyfish", { key: "" }));
      const rows = await anon.search({ query: "tiny fish", count: 2 });
      assert.equal(rows.length, 1);
      assert.match(calls[0].url, /agent\.tinyfish\.ai\/mcp/);
      assert.equal(calls[0].init.headers["X-TinyFish-Access-Mode"], "keyless");
      assert.equal(calls[0].body.params.name, "search");
    },
  );
});

test("zhipu and zai REST: engines, search_intent and search_result parsing", async () => {
  await withFetch(
    () => jsonResponse({ search_result: [{ title: "Z", link: "https://z.example", content: "zc", publish_date: "2024-02-03" }] }),
    async (calls) => {
      const zhipu = createZhipu(makeCtx("zhipu", { options: { engine: "search_pro", recency: "oneWeek", contentSize: "high" } }));
      const rows = await zhipu.search({ query: "智谱", count: 3 });
      assert.equal(rows[0].description, "zc");
      assert.deepEqual(calls[0].body, {
        search_query: "智谱",
        search_engine: "search_pro",
        search_intent: false,
        count: 3,
        search_recency_filter: "oneWeek",
        content_size: "high",
      });
      assert.match(calls[0].url, /open\.bigmodel\.cn\/api\/paas\/v4\/web_search/);

      const zai = createZai(makeCtx("zai"));
      await zai.search({ query: "zai", count: 3 });
      assert.match(calls[1].url, /api\.z\.ai\/api\/paas\/v4\/web_search/);
      assert.deepEqual(calls[1].body, { search_query: "zai", search_engine: "search-prime", count: 3 });
    },
  );
});

test("zhipu-coding / zai-coding: Streamable HTTP MCP session flow", async () => {
  const seen = [];
  const sessionFetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    seen.push({ url: String(url), method: init.method, body, headers: init.headers });
    if (init.method === "DELETE") return new Response(null, { status: 204 });
    if (body?.method === "initialize") {
      return jsonResponse({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-06-18", capabilities: {} } }, 200, {
        "Mcp-Session-Id": "sess-42",
      });
    }
    if (body?.method === "notifications/initialized") return new Response(null, { status: 202 });
    if (body?.method === "tools/list") {
      return jsonResponse({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          tools: [
            {
              name: "web_search_prime",
              inputSchema: { type: "object", properties: { search_query: {}, count: {}, search_recency_filter: {} } },
            },
          ],
        },
      });
    }
    if (body?.method === "tools/call") {
      assert.equal(init.headers["Mcp-Session-Id"], "sess-42");
      assert.equal(body.params.name, "web_search_prime");
      assert.equal(body.params.arguments.search_query, "mcp");
      assert.equal(body.params.arguments.count, 2);
      if (body.params.arguments.search_recency_filter !== undefined) {
        assert.equal(body.params.arguments.search_recency_filter, "oneDay");
      }
      return jsonResponse({
        jsonrpc: "2.0",
        id: body.id,
        result: { content: [{ type: "text", text: JSON.stringify({ search_result: [{ title: "C", link: "https://c.example", content: "cc" }] }) }] },
      });
    }
    throw new Error("unexpected MCP call " + JSON.stringify(body));
  };

  const original = globalThis.fetch;
  globalThis.fetch = sessionFetch;
  try {
    const provider = createZhipuCoding(makeCtx("zhipu-coding", { options: { recency: "oneDay" } }));
    const rows = await provider.search({ query: "mcp", count: 2 });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].title, "C");
    assert.equal(rows[0].description, "cc");
    assert.equal(seen[0].method, "POST");
    assert.equal(seen[0].body.method, "initialize");
    assert.equal(seen[0].body.params.protocolVersion, "2025-06-18");
    assert.equal(seen[0].headers.Authorization, "Bearer " + KEY);
    assert.ok(seen.some((s) => s.body?.method === "notifications/initialized"));
    assert.ok(seen.some((s) => s.method === "DELETE"));

    seen.length = 0;
    const zai = createZaiCoding(makeCtx("zai-coding", { options: { recency: "noLimit" } }));
    const zaiRows = await zai.search({ query: "mcp", count: 2 });
    assert.equal(zaiRows.length, 1);
    assert.match(seen[0].url, /api\.z\.ai\/api\/mcp\/web_search_prime\/mcp/);
  } finally {
    globalThis.fetch = original;
  }
});

test("providers reject missing keys with a clear message", async () => {
  const provider = createBocha(makeCtx("bocha", { key: "" }));
  await assert.rejects(() => provider.search({ query: "x", count: 1 }), /Bocha needs a key/);
  const serp = createSerper(makeCtx("serper", { key: "" }));
  await assert.rejects(() => serp.search({ query: "x", count: 1 }), /Serper needs a key/);
});
