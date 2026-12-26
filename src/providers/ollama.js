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
import { optInt, requireKey, resolveCount, timeoutFor } from "./_util.js";

export function createOllama(ctx) {
  const { options, env, key, baseUrl } = ctx;
  const cache = makeCache(ctx.cacheTTL);
  const contentChars = optInt(options, env, "contentChars", "OLLAMA_CONTENT_CHARS", 2000);

  return {
    async search({ query, count, signal }) {
      const apiKey = requireKey(key, "Ollama");
      const q = requireQuery(query, "Ollama");
      const endpoint = resolveEndpoint(baseUrl, "https://ollama.com/api/web_search");
      const limit = resolveCount(count, options, env, "OLLAMA_RESULT_LIMIT", 5, 10);
      const body = { query: q, max_results: limit };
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
          label: "Ollama",
          timeout: timeoutFor(ctx, "OLLAMA"),
          signal,
          retryAfterFromResponse: (res) => cleanRetryAfter(res.headers.get("Retry-After")),
        },
      );

      if (!json || typeof json !== "object" || Array.isArray(json)) {
        throw new Error("Invalid Ollama response: expected an object");
      }
      if (json.error) {
        throw new Error(`Ollama API error: ${boundDetail(typeof json.error === "string" ? json.error : JSON.stringify(json.error))}`);
      }
      if (!Array.isArray(json.results)) throw new Error("Invalid Ollama response: results must be an array");
      const valid = json.results.filter((item) => item && typeof item === "object" && !Array.isArray(item) && safeResultUrl(item.url) !== undefined);
      if (json.results.length > 0 && valid.length === 0) {
        throw new Error("Invalid Ollama response: no usable search results in payload");
      }
      const results = valid
        .slice(0, limit)
        .map((item) => page(item.title, item.url, truncateText(typeof item.content === "string" ? item.content : "", contentChars)))
        .filter(Boolean);
      cache.write(identity, results);
      return results;
    },
  };
}
