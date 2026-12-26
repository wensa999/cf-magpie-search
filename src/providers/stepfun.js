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
  truncateText,
} from "../core.js";
import { errorDetailFromBody, optInt, optStr, requireKey, resolveCount, timeoutFor } from "./_util.js";

export function createStepfun(ctx) {
  const { options, env, key, baseUrl } = ctx;
  const cache = makeCache(ctx.cacheTTL);
  const category = optStr(options, env, "category", "STEPFUN_CATEGORY", "", ["", "programming", "research", "gov", "business"]);
  const content = optStr(options, env, "content", "STEPFUN_CONTENT", "snippet", ["snippet", "full"]);
  const contentChars = optInt(options, env, "contentChars", "STEPFUN_CONTENT_CHARS", 4000);

  return {
    async search({ query, count, signal }) {
      const apiKey = requireKey(key, "StepFun");
      const q = normalizeQuery(query);
      if (!q) throw new Error("StepFun query must not be empty");
      const endpoint = resolveEndpoint(baseUrl, "https://api.stepfun.com/v1/search");
      const limit = resolveCount(count, options, env, "STEPFUN_RESULT_LIMIT", 10, 20);
      const body = { query: q, n: limit, ...(category ? { category } : {}) };
      const identity = cacheKey(endpoint, { ...body, content, contentChars }, apiKey);
      const cached = cache.read(identity);
      if (cached) return cached;

      let json;
      try {
        json = await requestJSON(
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
            label: "StepFun",
            timeout: timeoutFor(ctx, "STEPFUN"),
            signal,
            messages: {
              402: "StepFun API error 402: insufficient balance or organization Credit; top up at https://platform.stepfun.com",
            },
            retryAfterFromResponse: (res) => cleanRetryAfter(res.headers.get("Retry-After")),
            errorDetailFromBody,
          },
        );
      } catch (error) {
        const hint =
          error.status === 401
            ? "Check the API key and account access on https://platform.stepfun.com/interface-key"
            : error.status === 429
              ? "Rate limit or Credit quota exceeded; check account, project and member limits"
              : error.status === 451
                ? "Query or result content failed moderation; try rephrasing the query"
                : "";
        if (hint) error.message += (/[.!?]$/.test(error.message) ? " " : ". ") + hint;
        throw error;
      }

      if (!json || typeof json !== "object" || Array.isArray(json)) {
        throw new Error("Invalid StepFun response: expected an object");
      }
      if (json.error) throw new Error(`StepFun API error: ${boundDetail(JSON.stringify(json.error))}`);
      if (!Array.isArray(json.results)) throw new Error("Invalid StepFun response: results must be an array");
      const valid = json.results.filter((item) => item && typeof item === "object" && !Array.isArray(item) && safeResultUrl(item.url) !== undefined);
      if (json.results.length > 0 && valid.length === 0) {
        throw new Error("Invalid StepFun response: no usable search results in payload");
      }
      const results = valid
        .slice(0, limit)
        .map((item) => {
          const snippet = typeof item.snippet === "string" ? item.snippet : "";
          const full = typeof item.content === "string" ? item.content : "";
          const preferred = content === "full" ? full : snippet;
          const fallback = content === "full" ? snippet : full;
          return page(item.title, item.url, truncateText(preferred.trim() ? preferred : fallback, contentChars), item.time);
        })
        .filter(Boolean);
      cache.write(identity, results);
      return results;
    },
  };
}
