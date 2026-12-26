import { boundDetail, cacheKey, makeCache, page, requestJSON, requireQuery, resolveEndpoint, searchRows } from "../core.js";
import { requireKey, resolveCount, timeoutFor } from "./_util.js";

export function createQuerit(ctx) {
  const { options, env, key, baseUrl } = ctx;
  const cache = makeCache(ctx.cacheTTL);

  return {
    async search({ query, count, signal }) {
      const apiKey = requireKey(key, "Querit");
      const q = requireQuery(query, "Querit");
      const endpoint = resolveEndpoint(baseUrl, "https://api.querit.ai/v1/search");
      const limit = resolveCount(count, options, env, "QUERIT_RESULT_LIMIT", 8, 50);
      const body = { query: q, count: limit };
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
        { label: "Querit", timeout: timeoutFor(ctx, "QUERIT"), signal },
      );

      if (!json || typeof json !== "object" || Array.isArray(json)) {
        throw new Error("Invalid Querit response: expected an object");
      }
      if (json.error_code !== undefined && Number(json.error_code) !== 200) {
        throw new Error(
          `Querit API error ${json.error_code}: ${boundDetail(json.error_msg ?? "unknown error")} (search_id ${json.search_id ?? "unknown"})`,
        );
      }
      const results = searchRows(json.results?.result, "Querit")
        .slice(0, limit)
        .map((item) =>
          page(
            item.title,
            item.url,
            item.snippet ?? (Array.isArray(item.sentence) ? item.sentence.join(" ") : ""),
            item.page_age,
          ),
        )
        .filter(Boolean);
      cache.write(identity, results);
      return results;
    },
  };
}
