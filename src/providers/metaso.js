import {
  cacheKey,
  makeCache,
  page,
  requestJSON,
  requireQuery,
  resolveEndpoint,
  safeResultUrl,
  searchRows,
  truncateText,
} from "../core.js";
import { optInt, optStr, requireKey, resolveCount, timeoutFor } from "./_util.js";

const SCOPES = ["webpage", "document", "paper", "image", "video", "podcast"];

export function createMetaso(ctx) {
  const { options, env, key, baseUrl } = ctx;
  const cache = makeCache(ctx.cacheTTL);
  const contentChars = optInt(options, env, "contentChars", "METASO_CONTENT_CHARS", 4000);
  const scope = optStr(options, env, "scope", "METASO_SCOPE", "webpage", SCOPES);

  return {
    async search({ query, count, signal }) {
      const apiKey = requireKey(key, "Metaso");
      const q = requireQuery(query, "Metaso");
      const endpoint = resolveEndpoint(baseUrl, "https://metaso.cn/api/v1/search");
      const limit = resolveCount(count, options, env, "METASO_RESULT_LIMIT", 10, 50);
      const body = { q, scope, size: limit, concise: true };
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
        { label: "Metaso", timeout: timeoutFor(ctx, "METASO"), signal },
      );

      const raw = searchRows(json?.webpages ?? json?.results ?? json?.papers ?? json?.documents ?? json?.data, "Metaso", {
        url: (item) => safeResultUrl(item.link) ?? safeResultUrl(item.url),
      });
      const results = raw
        .slice(0, limit)
        .map((item) => {
          const url = safeResultUrl(item.link) ?? safeResultUrl(item.url);
          return url
            ? page(item.title, url, truncateText(String(item.snippet ?? item.content ?? ""), contentChars), item.date)
            : undefined;
        })
        .filter(Boolean);
      cache.write(identity, results);
      return results;
    },
  };
}
