import {
  boundDetail,
  cacheKey,
  cleanRetryAfter,
  makeCache,
  page,
  requestJSON,
  requireQuery,
  resolveEndpoint,
  safeResultUrl,
  truncateText,
} from "../core.js";
import { optInt, optStr, requireKey, resolveCount, timeoutFor } from "./_util.js";

export function createPerplexity(ctx) {
  const { options, env, key, baseUrl } = ctx;
  const cache = makeCache(ctx.cacheTTL);
  const contentChars = optInt(options, env, "contentChars", "PERPLEXITY_CONTENT_CHARS", 4000);
  const searchType = optStr(options, env, "searchType", "PERPLEXITY_SEARCH_TYPE", "web", ["web", "fast"]);
  const recency = optStr(options, env, "recency", "PERPLEXITY_RECENCY", "", ["", "hour", "day", "week", "month", "year"]);
  const country = optStr(options, env, "country", "PERPLEXITY_COUNTRY", "").toUpperCase();
  const language = optStr(options, env, "language", "PERPLEXITY_LANGUAGE", "");
  const languages = language
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((code) => /^[a-z]{2}$/.test(code))
    .slice(0, 20);

  return {
    async search({ query, count, signal }) {
      const apiKey = requireKey(key, "Perplexity");
      const q = requireQuery(query, "Perplexity");
      const endpoint = resolveEndpoint(baseUrl, "https://api.perplexity.ai/search");
      const limit = resolveCount(count, options, env, "PERPLEXITY_RESULT_LIMIT", 10, 20);
      const body = {
        query: q,
        max_results: limit,
        search_type: searchType,
        ...(recency ? { search_recency_filter: recency } : {}),
        ...(/^[A-Z]{2}$/.test(country) ? { country } : {}),
        ...(languages.length ? { search_language_filter: languages } : {}),
      };
      const identity = cacheKey(endpoint, { ...body, contentChars }, apiKey);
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
        {
          label: "Perplexity",
          timeout: timeoutFor(ctx, "PERPLEXITY"),
          signal,
          retryAfterFromResponse: (res) => cleanRetryAfter(res.headers.get("Retry-After")),
        },
      );

      if (!json || typeof json !== "object" || Array.isArray(json)) {
        throw new Error("Invalid Perplexity response: expected an object");
      }
      if (json.error) {
        throw new Error(`Perplexity API error: ${boundDetail(typeof json.error === "string" ? json.error : JSON.stringify(json.error))}`);
      }
      if (!Array.isArray(json.results)) throw new Error("Invalid Perplexity response: results must be an array");
      const valid = json.results.filter((item) => item && typeof item === "object" && !Array.isArray(item) && safeResultUrl(item.url) !== undefined);
      if (json.results.length > 0 && valid.length === 0) {
        throw new Error("Invalid Perplexity response: no usable search results in payload");
      }
      const results = valid
        .slice(0, limit)
        .map((item) =>
          page(
            item.title,
            item.url,
            truncateText(typeof item.snippet === "string" ? item.snippet : "", contentChars),
            item.date ?? item.last_updated,
          ),
        )
        .filter(Boolean);
      cache.write(identity, results);
      return results;
    },
  };
}
