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
  searchRows,
} from "../core.js";
import { describeFailure, errorDetailFromBody, optBool, optStr, requireKey, resolveCount, timeoutFor } from "./_util.js";

export function createBocha(ctx) {
  const { options, env, key, baseUrl } = ctx;
  const cache = makeCache(ctx.cacheTTL);
  const freshness = optStr(options, env, "freshness", "BOCHA_FRESHNESS", "");
  const summary = optBool(options, env, "summary", "BOCHA_SUMMARY", false);

  return {
    async search({ query, count, signal }) {
      const apiKey = requireKey(key, "Bocha");
      const q = requireQuery(query, "Bocha");
      const endpoint = resolveEndpoint(baseUrl, "https://api.bochaai.com/v1/web-search");
      const limit = resolveCount(count, options, env, "BOCHA_RESULT_LIMIT", 10, 50);
      const body = { query: q, count: limit, summary, ...(freshness ? { freshness } : {}) };
      const identity = cacheKey(endpoint, body, apiKey);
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
            label: "Bocha",
            timeout: timeoutFor(ctx, "BOCHA"),
            signal,
            retryAfterFromResponse: (res) => cleanRetryAfter(res.headers.get("Retry-After")),
            errorDetailFromBody,
          },
        );
      } catch (error) {
        const hint =
          error.status === 401
            ? "Check the API key at https://open.bochaai.com/api-keys"
            : error.status === 403
              ? "Check account access and balance at https://open.bochaai.com/overview"
              : "";
        if (hint) error.message += (/[.!?]$/.test(error.message) ? " " : ". ") + hint;
        throw error;
      }

      if (!json || typeof json !== "object" || Array.isArray(json)) {
        throw new Error("Invalid Bocha response: expected an object");
      }
      if (json.code !== undefined && json.code !== 200 && json.code !== "200") {
        throw new Error(`Bocha API error: ${boundDetail(describeFailure(json))}`);
      }
      if (json.error) {
        throw new Error(`Bocha API error: ${boundDetail(describeFailure({ code: json.code, log_id: json.log_id, message: json.error }))}`);
      }
      const webPages = json.data?.webPages;
      if (webPages == null) {
        cache.write(identity, []);
        return [];
      }
      const valid = searchRows(webPages.value, "Bocha", { url: (item) => item.url });
      const results = valid
        .slice(0, limit)
        .map((item) => {
          const snippet = typeof item.snippet === "string" ? item.snippet : "";
          const text = summary && typeof item.summary === "string" && item.summary.trim() ? item.summary : snippet;
          const published = typeof item.datePublished === "string" && item.datePublished.trim() ? item.datePublished : undefined;
          return page(item.name, item.url, text, published ?? item.dateLastCrawled);
        })
        .filter(Boolean);
      cache.write(identity, results);
      return results;
    },
  };
}
