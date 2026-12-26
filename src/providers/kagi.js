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
} from "../core.js";
import { errorDetailFromBody, optStr, requireKey, resolveCount, timeoutFor } from "./_util.js";

export function createKagi(ctx) {
  const { options, env, key, baseUrl } = ctx;
  const cache = makeCache(ctx.cacheTTL);
  const lens = optStr(options, env, "lens", "KAGI_LENS", "");
  const recency = optStr(options, env, "recency", "KAGI_RECENCY", "", ["", "day", "week", "month"]);
  const region = optStr(options, env, "region", "KAGI_REGION", "");

  return {
    async search({ query, count, signal }) {
      const apiKey = requireKey(key, "Kagi");
      const q = requireQuery(query, "Kagi");
      const endpoint = resolveEndpoint(baseUrl, "https://kagi.com/api/v1/search");
      const limit = resolveCount(count, options, env, "KAGI_RESULT_LIMIT", 10, 1024);
      const body = { query: q, workflow: "search", limit };
      if (lens) body.lens_id = lens;
      else if (recency) body.lens = { time_relative: recency };
      if (region) body.filters = { region };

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
        {
          label: "Kagi",
          timeout: timeoutFor(ctx, "KAGI"),
          signal,
          retryAfterFromResponse: (res) => cleanRetryAfter(res.headers.get("Retry-After")),
          errorDetailFromBody,
        },
      );

      if (!json || typeof json !== "object" || Array.isArray(json)) {
        throw new Error("Invalid Kagi response: expected an object");
      }
      const hasError = json.error !== undefined && json.error !== null && (Array.isArray(json.error) ? json.error.length > 0 : true);
      if (hasError) throw new Error(`Kagi API error: ${boundDetail(JSON.stringify(json.error))}`);
      if (!json.data || typeof json.data !== "object" || Array.isArray(json.data)) {
        throw new Error("Invalid Kagi response: data must be an object");
      }
      if (json.data.search === undefined) {
        cache.write(identity, []);
        return [];
      }
      if (!Array.isArray(json.data.search)) throw new Error("Invalid Kagi response: data.search must be an array");
      if (json.data.search.length === 0) {
        cache.write(identity, []);
        return [];
      }
      const valid = json.data.search.filter((item) => item && typeof item === "object" && !Array.isArray(item) && safeResultUrl(item.url) !== undefined);
      if (valid.length === 0) throw new Error("Invalid Kagi response: no usable search results in payload");

      const results = valid
        .slice(0, limit)
        .map((item) => page(item.title, item.url, typeof item.snippet === "string" ? item.snippet : "", item.time))
        .filter(Boolean);
      cache.write(identity, results);
      return results;
    },
  };
}
