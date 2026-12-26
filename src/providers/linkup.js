import { cacheKey, makeCache, page, requestJSON, requireQuery, resolveEndpoint, searchRows, truncateText } from "../core.js";
import { optInt, optStr, requireKey, resolveCount, timeoutFor } from "./_util.js";

export function createLinkup(ctx) {
  const { options, env, key, baseUrl } = ctx;
  const cache = makeCache(ctx.cacheTTL);
  const contentChars = optInt(options, env, "contentChars", "LINKUP_CONTENT_CHARS", 4000);
  const depth = optStr(options, env, "depth", "LINKUP_DEPTH", "fast", ["flash", "fast", "standard", "deep"]);

  return {
    async search({ query, count, signal }) {
      const apiKey = requireKey(key, "Linkup");
      const q = requireQuery(query, "Linkup");
      const endpoint = resolveEndpoint(baseUrl, "https://api.linkup.so/v1/search");
      const limit = resolveCount(count, options, env, "LINKUP_RESULT_LIMIT", 10, 100);
      const body = { q, depth, outputType: "searchResults", maxResults: limit };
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
            Authorization: "Bearer " + apiKey,
          },
          body: JSON.stringify(body),
          redirect: "error",
        },
        { label: "Linkup", timeout: timeoutFor(ctx, "LINKUP"), signal },
      );

      const results = searchRows(json?.results, "Linkup", { ignore: (item) => item?.type === "image" })
        .slice(0, limit)
        .map((item) => page(item.name, item.url, truncateText(String(item.content ?? ""), contentChars)))
        .filter(Boolean);
      cache.write(identity, results);
      return results;
    },
  };
}
