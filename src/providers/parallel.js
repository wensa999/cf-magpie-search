import {
  cacheKey,
  makeCache,
  normalizeQuery,
  page,
  requestJSON,
  resolveEndpoint,
  searchRows,
  truncateText,
} from "../core.js";
import { callMCPSearch } from "../mcp/client.js";
import { optInt, optStr, resolveCount, timeoutFor } from "./_util.js";

function extractText(excerpts) {
  if (!Array.isArray(excerpts)) return "";
  return excerpts.filter((e) => typeof e === "string" && e).join("\n\n");
}

export function createParallel(ctx) {
  const { options, env, key, baseUrl } = ctx;
  const cache = makeCache(ctx.cacheTTL);
  const contentChars = optInt(options, env, "contentChars", "PARALLEL_CONTENT_CHARS", 4000);
  const mode = optStr(options, env, "mode", "PARALLEL_MODE", "fast", ["turbo", "fast", "basic", "advanced"]);

  return {
    async search({ query, count, signal }) {
      const apiKey = String(key ?? "").trim();
      const q = normalizeQuery(query);
      if (!q || [...q].length > 200) throw new Error("Parallel query must contain 1–200 characters");
      if (!apiKey && mode !== "fast") {
        throw new Error(`Parallel ${mode} search needs a key: add one in settings`);
      }
      const limit = resolveCount(count, options, env, "PARALLEL_RESULT_LIMIT", 10, 20);
      const endpoint = resolveEndpoint(baseUrl, apiKey ? "https://api.parallel.ai/v1/search" : "https://mcp.parallel.ai/mcp");
      const timeout = timeoutFor(ctx, "PARALLEL");

      let json;
      if (apiKey) {
        const advanced_settings = { max_results: limit };
        if (contentChars > 0) advanced_settings.excerpt_settings = { max_chars_per_result: contentChars };
        const body = { objective: q, search_queries: [q], mode, advanced_settings };
        const identity = cacheKey(endpoint, { ...body, contentChars }, apiKey);
        const cached = cache.read(identity);
        if (cached) return cached;
        json = await requestJSON(
          endpoint,
          {
            method: "POST",
            headers: {
              Accept: "application/json",
              "Content-Type": "application/json",
              "x-api-key": apiKey,
            },
            body: JSON.stringify(body),
            redirect: "error",
          },
          { label: "Parallel", timeout, signal },
        );
        if (!Array.isArray(json?.results)) throw new Error("Invalid Parallel response: expected results array");
        const results = searchRows(json.results, "Parallel")
          .slice(0, limit)
          .map((item) => page(item.title, item.url, truncateText(extractText(item.excerpts), contentChars), item.publish_date))
          .filter(Boolean);
        cache.write(identity, results);
        return results;
      }

      const identity = cacheKey(endpoint, { mode: "mcp", q, limit, contentChars }, "");
      const cached = cache.read(identity);
      if (cached) return cached;
      json = await callMCPSearch(
        endpoint,
        "web_search",
        { objective: q, search_queries: [q] },
        { label: "Parallel", timeout, signal },
      );
      if (!Array.isArray(json?.results)) throw new Error("Invalid Parallel response: expected results array");
      const results = searchRows(json.results, "Parallel")
        .slice(0, limit)
        .map((item) => page(item.title, item.url, truncateText(extractText(item.excerpts), contentChars), item.publish_date))
        .filter(Boolean);
      cache.write(identity, results);
      return results;
    },
  };
}
