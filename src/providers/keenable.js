import { cacheKey, makeCache, page, requestJSON, requireQuery, resolveEndpoint, searchRows } from "../core.js";
import { optStr, resolveCount, timeoutFor } from "./_util.js";

export function createKeenable(ctx) {
  const { options, env, key, baseUrl } = ctx;
  const cache = makeCache(ctx.cacheTTL);
  const mode = optStr(options, env, "mode", "KEENABLE_MODE", "", ["", "pro", "realtime"]);
  const title = (optStr(options, env, "title", "KEENABLE_TITLE", "cf-magpie-search") || "cf-magpie-search").slice(0, 256);

  return {
    async search({ query, count, signal }) {
      const apiKey = String(key ?? "").trim();
      const q = requireQuery(query, "Keenable");
      const endpoint = resolveEndpoint(
        baseUrl,
        apiKey ? "https://api.keenable.ai/v1/search" : "https://api.keenable.ai/v1/search/public",
      );
      const maxResults = resolveCount(count, options, env, "KEENABLE_RESULT_LIMIT", 10, 50);
      const body = { query: q, max_results: maxResults, ...(mode ? { mode } : {}) };
      const identity = cacheKey(endpoint, body, apiKey);
      const cached = cache.read(identity);
      if (cached) return cached;

      const json = await requestJSON(
        endpoint,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-Keenable-Title": title,
            ...(apiKey ? { "X-API-Key": apiKey } : {}),
          },
          body: JSON.stringify(body),
          redirect: "error",
        },
        {
          label: "Keenable",
          timeout: timeoutFor(ctx, "KEENABLE"),
          signal,
          messages: apiKey
            ? { 402: "Keenable credits exhausted (HTTP 402). Check your account balance." }
            : {},
        },
      );

      const results = searchRows(json?.results, "Keenable")
        .slice(0, maxResults)
        .map((item) => page(item.title, item.url, item.snippet || item.description, item.published_at))
        .filter(Boolean);
      cache.write(identity, results);
      return results;
    },
  };
}
