import {
  cacheKey,
  makeCache,
  normalizeQuery,
  page,
  requestJSON,
  resolveEndpoint,
  searchRows,
} from "../core.js";
import { callMCPSearch } from "../mcp/client.js";
import { optStr, resolveCount, timeoutFor } from "./_util.js";

export function createTinyfish(ctx) {
  const { options, env, key, baseUrl } = ctx;
  const cache = makeCache(ctx.cacheTTL);
  const domainType = optStr(options, env, "domainType", "TINYFISH_DOMAIN_TYPE", "web", ["web", "news", "research_paper"]);
  const params = { domain_type: domainType };
  for (const [name, field, envName] of [
    ["location", "location", "TINYFISH_LOCATION"],
    ["language", "language", "TINYFISH_LANGUAGE"],
    ["includeDomains", "include_domains", "TINYFISH_INCLUDE_DOMAINS"],
    ["excludeDomains", "exclude_domains", "TINYFISH_EXCLUDE_DOMAINS"],
  ]) {
    const value = optStr(options, env, name, envName, "");
    if (value) params[field] = value;
  }

  return {
    async search({ query, count, signal }) {
      const apiKey = String(key ?? "").trim();
      if (!apiKey && domainType === "research_paper") {
        throw new Error("TinyFish research_paper search needs a key: add one in settings");
      }
      const endpoint = resolveEndpoint(baseUrl, apiKey ? "https://api.search.tinyfish.ai/" : "https://agent.tinyfish.ai/mcp");
      const args = { query: normalizeQuery(query), ...params };
      if (!args.query || [...args.query].length > 2000) throw new Error("TinyFish query must contain 1–2000 characters");
      const limit = resolveCount(count, options, env, "TINYFISH_RESULT_LIMIT", 10, 20);
      const identity = cacheKey(endpoint, { mode: apiKey ? "rest" : "mcp", ...args, limit }, apiKey);
      const cached = cache.read(identity);
      if (cached) return cached;
      const timeout = timeoutFor(ctx, "TINYFISH");

      let json;
      if (!apiKey) {
        json = await callMCPSearch(endpoint, "search", args, {
          label: "TinyFish",
          timeout,
          signal,
          headers: { "X-TinyFish-Access-Mode": "keyless" },
        });
      } else {
        const target = new URL(endpoint);
        target.search = new URLSearchParams(args).toString();
        json = await requestJSON(
          target.href,
          { method: "GET", headers: { Accept: "application/json", "X-API-Key": apiKey }, redirect: "error" },
          { label: "TinyFish", timeout, signal },
        );
      }
      if (!Array.isArray(json?.results)) throw new Error("Invalid TinyFish response: expected results array");
      const results = searchRows(json.results, "TinyFish")
        .slice(0, limit)
        .map((item) => page(item.title, item.url, item.snippet, item.date))
        .filter(Boolean);
      cache.write(identity, results);
      return results;
    },
  };
}
