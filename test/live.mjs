// Live smoke test: runs the Worker handler in Node (>=20.3) against real
// network endpoints. Usage:
//   node test/live.mjs "bing,anysearch" "cloudflare workers"
//   node test/live.mjs "anysearch,keenable,parallel,tinyfish" "model context protocol"
//
// Access key: uses TOKEN env if set, otherwise an ephemeral "live-test-token"
// (env-token mode, no KV needed). When your deployment uses KV access key,
// pass it: TOKEN=your-key node test/live.mjs ...

import worker from "../src/index.js";

const providers = process.argv[2] || "bing,anysearch";
const query = process.argv[3] || "cloudflare workers";
const token = process.env.TOKEN || "live-test-token";
const env = {
  TOKEN: token,
  ENABLED_PROVIDERS: providers,
  DEFAULT_TIMEOUT: process.env.DEFAULT_TIMEOUT || "15000",
  ...(process.env.KEYS_JSON ? { KEYS_JSON: process.env.KEYS_JSON } : {}),
};

const origin = "https://cf-magpie-search.test";
const auth = { Authorization: `Bearer ${token}` };

async function call(path, init = {}) {
  const headers = { ...(init.headers || {}), ...auth };
  const res = await worker.fetch(new Request(origin + path, { ...init, headers }), env, {});
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {}
  return { res, text, json };
}

const health = await call("/health");
console.log("health:", health.res.status, health.text.slice(0, 200));

const home = await call("/");
console.log("home:", home.res.status, "bytes:", home.text.length, "login page:", home.text.includes("输入访问密钥"));

const search = await call(`/search?q=${encodeURIComponent(query)}&count=5`);
console.log("search:", search.res.status);
if (search.json) {
  console.log("  results:", search.json.number_of_results, "took:", search.json.took_ms + "ms");
  console.log(
    "  providers:",
    (search.json.providers || [])
      .map((p) => `${p.id}:${p.count}${p.error ? " ERR=" + p.error.slice(0, 120) : ""}`)
      .join(" | "),
  );
  for (const item of (search.json.results || []).slice(0, 3)) {
    console.log(`  - [${item.provider}] ${item.title.slice(0, 60)} :: ${item.url}`);
  }
} else {
  console.log("  body:", search.text.slice(0, 400));
}

const init = await call("/mcp", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "live-test", version: "1.0.0" } },
  }),
});
console.log("mcp initialize:", init.res.status, init.json?.result?.serverInfo ?? init.text.slice(0, 200));

const list = await call("/mcp", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
});
console.log("mcp tools:", list.res.status, (list.json?.result?.tools || []).map((t) => t.name).join(", "));

const callTool = await call("/mcp", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "web_search", arguments: { query, count: 5, providers: providers.split(",") } },
  }),
});
console.log("mcp call:", callTool.res.status, "isError:", callTool.json?.result?.isError);
console.log((callTool.json?.result?.content?.[0]?.text || callTool.text).slice(0, 800));
