import {
  boundDetail,
  cacheKey,
  cleanRetryAfter,
  makeCache,
  normalizeQuery,
  page,
  requestJSON,
  resolveEndpoint,
  safeResultUrl,
} from "../core.js";
import { errorDetailFromBody, optStr, requireKey, resolveCount, timeoutFor } from "./_util.js";

export function createSerper(ctx) {
  const { options, env, key, baseUrl } = ctx;
  const cache = makeCache(ctx.cacheTTL);
  const gl = optStr(options, env, "gl", "SERPER_GL", "");
  const hl = optStr(options, env, "hl", "SERPER_HL", "");
  const tbs = optStr(options, env, "tbs", "SERPER_TBS", "", ["", "qdr:h", "qdr:d", "qdr:w", "qdr:m", "qdr:y"]);

  return {
    async search({ query, count, signal }) {
      const apiKey = requireKey(key, "Serper");
      const q = normalizeQuery(query);
      if (!q) throw new Error("Serper query must not be empty");
      const endpoint = resolveEndpoint(baseUrl, "https://google.serper.dev/search");
      const limit = resolveCount(count, options, env, "SERPER_RESULT_LIMIT", 10, 10);
      const body = { q, num: 10, ...(gl ? { gl } : {}), ...(hl ? { hl } : {}), ...(tbs ? { tbs } : {}) };
      const identity = cacheKey(endpoint, { ...body, limit }, apiKey);
      const cached = cache.read(identity);
      if (cached) return cached;

      const json = await requestJSON(
        endpoint,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-API-KEY": apiKey,
          },
          body: JSON.stringify(body),
          redirect: "error",
        },
        {
          label: "Serper",
          timeout: timeoutFor(ctx, "SERPER"),
          signal,
          retryAfterFromResponse: (res) => cleanRetryAfter(res.headers.get("Retry-After")),
          errorDetailFromBody,
        },
      );

      if (!json || typeof json !== "object" || Array.isArray(json)) {
        throw new Error("Invalid Serper response: expected an object");
      }
      const hasMessage = typeof json.message === "string" && json.message.trim().length > 0;
      const hasError = json.error !== undefined && json.error !== null && (Array.isArray(json.error) ? json.error.length > 0 : true);
      if (hasMessage || hasError) {
        throw new Error(`Serper API error: ${boundDetail(json.message ?? JSON.stringify(json.error))}`);
      }
      if (json.organic === undefined) {
        const hasRichMedia =
          (json.knowledgeGraph && typeof json.knowledgeGraph === "object") ||
          (json.answerBox && typeof json.answerBox === "object") ||
          Array.isArray(json.peopleAlsoAsk) ||
          Array.isArray(json.relatedSearches);
        if (hasRichMedia) {
          cache.write(identity, []);
          return [];
        }
        throw new Error("Invalid Serper response: missing organic");
      }
      if (!Array.isArray(json.organic)) throw new Error("Invalid Serper response: organic must be an array");
      if (json.organic.length === 0) {
        cache.write(identity, []);
        return [];
      }
      const valid = json.organic.filter((item) => item && typeof item === "object" && !Array.isArray(item) && safeResultUrl(item.link) !== undefined);
      if (valid.length === 0) throw new Error("Invalid Serper response: no usable search results in payload");

      const results = valid
        .slice(0, limit)
        .map((item) => page(item.title, item.link, typeof item.snippet === "string" ? item.snippet : "", item.date))
        .filter(Boolean);
      cache.write(identity, results);
      return results;
    },
  };
}
