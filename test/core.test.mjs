import test from "node:test";
import assert from "node:assert/strict";

import {
  boundDetail,
  cacheKey,
  cleanRetryAfter,
  hashKey,
  makeCache,
  normalizeQuery,
  page,
  requestJSON,
  resolveEndpoint,
  safeResultUrl,
  searchRows,
  truncateText,
} from "../src/core.js";
import { decodeEntities, stripTags } from "../src/utils/html.js";
import { parseJSLiteral } from "../src/utils/jsliteral.js";
import { parseBingHtml, parseBraveHtml, parseDuckDuckGoHtml } from "../src/engines/index.js";
import { loadRuntime, describeRuntime, normalizeKeyList } from "../src/config.js";
import { runSearch } from "../src/search.js";

test("safeResultUrl accepts only clean http(s) URLs", () => {
  assert.equal(safeResultUrl("https://example.com/a"), "https://example.com/a");
  assert.equal(safeResultUrl("http://example.com"), "http://example.com/");
  assert.equal(safeResultUrl("javascript:alert(1)"), undefined);
  assert.equal(safeResultUrl("data:text/html,hi"), undefined);
  assert.equal(safeResultUrl("https://user:pass@example.com/"), undefined);
  assert.equal(safeResultUrl("not a url"), undefined);
  assert.equal(safeResultUrl("https://example.com/\u0000x"), undefined);
  assert.equal(safeResultUrl(""), undefined);
});

test("page drops unsafe URLs and keeps optional age", () => {
  assert.equal(page("x", "ftp://example.com"), undefined);
  const p = page(" Title ", "https://example.com/x", " desc ", "2024-01-01");
  assert.deepEqual(p, { title: "Title", url: "https://example.com/x", description: " desc ", age: "2024-01-01" });
});

test("searchRows rejects malformed payloads but allows explicit empty arrays", () => {
  assert.deepEqual(searchRows([], "T"), []);
  assert.equal(searchRows([{ url: "https://a.com" }, { url: "bad" }], "T").length, 1);
  assert.throws(() => searchRows([{ url: "bad" }], "T"), /no usable search results/);
  assert.throws(() => searchRows({}, "T"), /expected results array/);
});

test("helpers: normalizeQuery, truncateText, boundDetail, cleanRetryAfter, hashKey", () => {
  assert.equal(normalizeQuery("  a   b\n c "), "a b c");
  assert.equal(truncateText("abcdef", 3), "abc…");
  assert.equal(truncateText("abc", 10), "abc");
  assert.equal(boundDetail("x".repeat(400)).length, 301);
  assert.equal(cleanRetryAfter(" 3 "), "3");
  assert.equal(cleanRetryAfter("Wed, 21 Oct 2026 07:28:00 GMT"), "Wed, 21 Oct 2026 07:28:00 GMT");
  assert.equal(cleanRetryAfter("nonsense"), undefined);
  assert.notEqual(hashKey("key-a"), hashKey("key-b"));
  assert.equal(cacheKey("https://x", { q: 1 }, "k"), cacheKey("https://x", { q: 1 }, "k"));
  assert.notEqual(cacheKey("https://x", { q: 1 }, "k"), cacheKey("https://x", { q: 2 }, "k"));
});

test("resolveEndpoint validates custom base URLs", () => {
  assert.equal(resolveEndpoint("", "https://default.example/x"), "https://default.example/x");
  assert.equal(resolveEndpoint("https://custom.example/api", "https://default.example/x"), "https://custom.example/api");
  assert.throws(() => resolveEndpoint("https://custom.example/api?x=1", "https://d"), /without credentials/);
  assert.throws(() => resolveEndpoint("ftp://custom.example/api", "https://d"), /HTTP\(S\)/);
});

test("makeCache honours ttl and moves hits to the tail", () => {
  const cache = makeCache(50, 2);
  cache.write("a", [1]);
  assert.deepEqual(cache.read("a"), [1]);
  cache.write("b", [2]);
  cache.write("c", [3]);
  assert.equal(cache.read("a"), undefined);
  assert.deepEqual(cache.read("b"), [2]);
  const off = makeCache(0);
  off.write("a", [1]);
  assert.equal(off.read("a"), undefined);
});

test("decodeEntities / stripTags", () => {
  assert.equal(decodeEntities("A &amp; B &#x27;c&#39; &lt;d&gt;"), "A & B 'c' <d>");
  assert.equal(stripTags("<b>Hello</b> <span>world</span>"), "Hello world");
});

test("parseJSLiteral parses Brave-style JS literals without eval", () => {
  const value = parseJSLiteral('[{type:"data",data:{title:\'hi\',n:1.5,ok:true,nil:null,list:[1,2,],nested:{a:"b\\"c"}}}]');
  assert.equal(value[0].type, "data");
  assert.equal(value[0].data.title, "hi");
  assert.equal(value[0].data.n, 1.5);
  assert.equal(value[0].data.ok, true);
  assert.equal(value[0].data.nil, null);
  assert.deepEqual(value[0].data.list, [1, 2]);
  assert.equal(value[0].data.nested.a, 'b"c');
});

test("parseBraveHtml reads embedded data payload", () => {
  const payload = JSON.stringify({
    type: "data",
    data: { body: { response: { web: { results: [{ title: "A", url: "https://a.com", description: "desc" }] } } } },
  }).replace(/"(\w+)":/g, "$1:").replace(/"/g, '"');
  const html = `<html><script>\n  data: [${payload},]\n</script></html>`;
  const rows = parseBraveHtml(html);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, "A");
  assert.equal(rows[0].url, "https://a.com/");
});

test("parseDuckDuckGoHtml decodes redirect URLs and snippets", () => {
  const html = `
  <div class="result results_links">
    <h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa&amp;rut=x">Example <b>A</b></a></h2>
    <a class="result__snippet" href="#">Snippet &amp; text</a>
  </div>
  <div class="result results_links">
    <h2 class="result__title"><a class="result__a" href="https://direct.example/b">Direct</a></h2>
    <a class="result__snippet" href="#">Second</a>
  </div>`;
  const rows = parseDuckDuckGoHtml(html);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].url, "https://example.com/a");
  assert.equal(rows[0].title, "Example A");
  assert.equal(rows[0].description, "Snippet & text");
  assert.equal(rows[1].url, "https://direct.example/b");
});

test("parseBingHtml extracts title, url and caption", () => {
  const html = `<ol><li class="b_algo" data-id><h2><a href="https://example.com/a">Title <b>A</b></a></h2><div class="b_caption"><p>Snippet here</p></div></li><li class="b_algo"><h2><a href="https://example.com/b">Title B</a></h2><div class="b_caption"><p>Second</p></div></li></ol>`;
  const rows = parseBingHtml(html);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].title, "Title A");
  assert.equal(rows[0].description, "Snippet here");
  assert.equal(rows[1].url, "https://example.com/b");
});

test("loadRuntime enables anonymous providers, keyed ones only with keys, honours overrides", async () => {
  const runtime = await loadRuntime({});
  assert.deepEqual(runtime.enabled.sort(), ["anysearch", "bing", "keenable", "parallel", "tinyfish"]);
  assert.equal(runtime.providers.bocha.configured, false);

  const withKeys = await loadRuntime({ BOCHA_KEY: "k1", KEYS_JSON: JSON.stringify({ jina: "k2" }) });
  assert.ok(withKeys.enabled.includes("bocha"));
  assert.ok(withKeys.enabled.includes("jina"));
  assert.equal(withKeys.providers.bocha.key, "k1");
  assert.equal(withKeys.providers.jina.key, "k2");

  const explicit = await loadRuntime({ ENABLED_PROVIDERS: "duckduckgo,brave", DISABLED_PROVIDERS: "brave" });
  assert.deepEqual(explicit.enabled, ["duckduckgo"]);

  const googleOff = await loadRuntime({ ENABLED_PROVIDERS: "google" });
  assert.deepEqual(googleOff.enabled, []);
  const googleOn = await loadRuntime({ GOOGLE_API_KEY: "a", GOOGLE_CX: "b" });
  assert.ok(googleOn.enabled.includes("google"));

  const described = describeRuntime(withKeys);
  assert.equal(described.length, 25);
  assert.ok(described.every((p) => !("key" in p)));
});

test("requestJSON maps HTTP errors, retry hints and timeouts", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ message: "nope" }), { status: 401, headers: { "Retry-After": "2" } });
    await assert.rejects(() => requestJSON("https://x.test", {}, { label: "Test" }), (e) => e.status === 401 && /nope/.test(e.message));

    globalThis.fetch = async () => new Response("rate", { status: 429, headers: { "Retry-After": "7" } });
    await assert.rejects(() => requestJSON("https://x.test", {}, { label: "Test" }), (e) => e.status === 429 && /retry after 7s/.test(e.message));

    globalThis.fetch = async () => new Response("not json", { status: 200 });
    await assert.rejects(() => requestJSON("https://x.test", {}, { label: "Test" }), /malformed JSON/);

    globalThis.fetch = async () => new Response(JSON.stringify({ ok: 1 }), { status: 200 });
    assert.deepEqual(await requestJSON("https://x.test", {}, { label: "Test" }), { ok: 1 });

    globalThis.fetch = async (_url, init) => {
      await new Promise((resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "TimeoutError" })));
      });
    };
    await assert.rejects(() => requestJSON("https://x.test", {}, { label: "Test", timeout: 20 }), /timed out after 20ms/);
  } finally {
    globalThis.fetch = original;
  }
});

test("multiple keys: env list / KEYS_JSON array / runtime + failover on 401", async () => {
  assert.deepEqual(normalizeKeyList("k1,k2"), ["k1", "k2"]);
  assert.deepEqual(normalizeKeyList(["a", "a", " b ", ""]), ["a", "b"]);
  assert.deepEqual(normalizeKeyList('["x","y"]'), ["x", "y"]);
  assert.deepEqual(normalizeKeyList(""), []);

  const runtime = await loadRuntime({
    BOCHA_KEY: "k1,k2",
    KEYS_JSON: JSON.stringify({ jina: ["j1", "j2"] }),
  });
  assert.deepEqual(runtime.providers.bocha.keys, ["k1", "k2"]);
  assert.equal(runtime.providers.bocha.key, "k1");
  assert.deepEqual(runtime.providers.jina.keys, ["j1", "j2"]);
  assert.equal(runtime.providers.bocha.configured, true);
  const described = describeRuntime(runtime);
  assert.equal(described.find((p) => p.id === "bocha").keyCount, 2);
  assert.equal(described.find((p) => p.id === "bocha").keyHints.length, 2);
  assert.ok(!JSON.stringify(described).includes("k1"));

  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const auth = init.headers?.Authorization || "";
    calls.push(auth);
    if (auth === "Bearer bad-key") {
      return new Response(JSON.stringify({ message: "invalid key" }), { status: 401 });
    }
    return new Response(
      JSON.stringify({ code: 200, data: { webPages: { value: [{ name: "Good", url: "https://good.example", snippet: "ok" }] } } }),
      { status: 200 },
    );
  };
  try {
    const rt = await loadRuntime({
      KEYS_JSON: JSON.stringify({ bocha: ["bad-key", "good-key"] }),
      ENABLED_PROVIDERS: "bocha",
      CACHE_TTL: "0",
    });
    const result = await runSearch(rt, { query: "hello", count: 1 });
    assert.equal(result.results[0].title, "Good");
    assert.deepEqual(calls, ["Bearer bad-key", "Bearer good-key"]);
  } finally {
    globalThis.fetch = original;
  }
});

test("runSearch merges round-robin, dedupes by URL and reports errors", async () => {
  const original = globalThis.fetch;
  const calls = [];
  try {
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), body: init?.body });
      if (String(url).includes("api.anysearch.com")) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              results: [
                { title: "Same", url: "https://same.example/page/", content: "from anysearch" },
                { title: "A2", url: "https://a2.example/", content: "a2" },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (String(url).includes("api.keenable.ai")) {
        return new Response(
          JSON.stringify({
            results: [
              { title: "Same dup", url: "https://same.example/page", snippet: "from keenable" },
              { title: "K2", url: "https://k2.example/", snippet: "k2" },
            ],
          }),
          { status: 200 },
        );
      }
      if (String(url).includes("api.bochaai.com")) {
        return new Response(JSON.stringify({ code: 400, message: "bad key" }), { status: 401 });
      }
      return new Response("{}", { status: 404 });
    };

    const runtime = await loadRuntime({ ENABLED_PROVIDERS: "anysearch,keenable,bocha", BOCHA_KEY: "x", COUNT: "2", CACHE_TTL: "0" });
    const result = await runSearch(runtime, { query: "hello", count: 2 });
    assert.equal(result.query, "hello");
    assert.equal(result.number_of_results, 3);
    assert.deepEqual(result.results.map((r) => r.title), ["Same", "A2", "K2"]);
    assert.deepEqual(result.results[0].sources, ["anysearch", "keenable"]);
    assert.equal(result.results[0].engine, "anysearch");
    assert.ok(result.unresponsive_engines.includes("bocha"));
    assert.equal(result.errors[0].provider, "bocha");
    assert.match(result.errors[0].message, /bad key/);
    assert.equal(calls.length, 3);

    await assert.rejects(() => runSearch(runtime, { query: "  " }), (e) => e.status === 400);
    const unknown = await runSearch(runtime, { query: "hi", providers: ["nope", "duckduckgo"] });
    assert.deepEqual(unknown.unknown_providers, ["nope"]);
  } finally {
    globalThis.fetch = original;
  }
});
