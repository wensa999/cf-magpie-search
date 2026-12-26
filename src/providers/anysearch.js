import {
  cacheKey,
  makeCache,
  page,
  requestJSON,
  requireQuery,
  resolveEndpoint,
  searchRows,
} from "../core.js";
import { optStr, resolveCount, timeoutFor } from "./_util.js";

export function createAnysearch(ctx) {
  const { options, env, key, baseUrl } = ctx;
  const cache = makeCache(ctx.cacheTTL);
  const tag = optStr(options, env, "tag", "ANYSEARCH_TAG", "");
  const zone = optStr(options, env, "zone", "ANYSEARCH_ZONE", "", ["", "cn", "intl"]);
  const language = optStr(options, env, "language", "ANYSEARCH_LANGUAGE", "");
  const format = optStr(options, env, "format", "ANYSEARCH_FORMAT", "markdown", ["markdown", "json"]);

  return {
    async search({ query, count, signal }) {
      const q = requireQuery(query, "AnySearch");
      const endpoint = resolveEndpoint(baseUrl, "https://api.anysearch.com/v1/search");
      const maxResults = resolveCount(count, options, env, "ANYSEARCH_RESULT_LIMIT", 10, 10);
      const body = {
        query: q,
        max_results: maxResults,
        ...(tag ? { tag } : {}),
        ...(zone ? { zone } : {}),
        ...(language ? { language } : {}),
        format,
      };
      const identity = cacheKey(endpoint, body, key);
      const cached = cache.read(identity);
      if (cached) return cached;

      const json = await requestJSON(
        endpoint,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            ...(key ? { Authorization: "Bearer " + key } : {}),
          },
          body: JSON.stringify(body),
          redirect: "error",
        },
        {
          label: "AnySearch",
          timeout: timeoutFor(ctx, "ANYSEARCH"),
          signal,
          messages: {
            402: "AnySearch quota exhausted (HTTP 402). Add a new AnySearch key or wait for the quota to reset.",
          },
        },
      );

      if (!json || typeof json !== "object" || Array.isArray(json)) {
        throw new Error("Invalid AnySearch response: expected an object");
      }
      if (json.code === undefined) throw new Error("Invalid AnySearch response: missing code");
      if (Number(json.code) !== 0) {
        throw new Error(
          `AnySearch API error ${json.code}: ${json.message ?? "unknown error"} (request_id ${json.request_id ?? "unknown"})`,
        );
      }
      const results = searchRows(json.data?.results, "AnySearch")
        .slice(0, maxResults)
        .map((item) => page(item.title, item.url, item.content ?? item.snippet))
        .filter(Boolean);
      cache.write(identity, results);
      return results;
    },
  };
}
