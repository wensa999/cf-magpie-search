import {
  cacheKey,
  makeCache,
  normalizeQuery,
  page,
  requestJSON,
  resolveEndpoint,
  safeResultUrl,
} from "../core.js";
import { optStr, requireKey, resolveCount, timeoutFor } from "./_util.js";

export function createSerpapi(ctx) {
  const { options, env, key, baseUrl } = ctx;
  const cache = makeCache(ctx.cacheTTL);
  const location = optStr(options, env, "location", "SERPAPI_LOCATION", "");
  const gl = optStr(options, env, "gl", "SERPAPI_GL", "");
  const hl = optStr(options, env, "hl", "SERPAPI_HL", "");
  const googleDomain = optStr(options, env, "googleDomain", "SERPAPI_GOOGLE_DOMAIN", "");
  const safe = optStr(options, env, "safe", "SERPAPI_SAFE", "", ["", "active", "off"]);

  return {
    async search({ query, count, signal }) {
      const apiKey = requireKey(key, "SerpApi");
      const q = normalizeQuery(query);
      if (!q) throw new Error("SerpApi query must not be empty");
      const endpoint = resolveEndpoint(baseUrl, "https://serpapi.com/search");
      const limit = resolveCount(count, options, env, "SERPAPI_RESULT_LIMIT", 10, 10);
      const params = {
        engine: "google",
        output: "json",
        q,
        ...(location ? { location } : {}),
        ...(gl ? { gl } : {}),
        ...(hl ? { hl } : {}),
        ...(googleDomain ? { google_domain: googleDomain } : {}),
        ...(safe ? { safe } : {}),
      };
      const identity = cacheKey(endpoint, { ...params, limit }, apiKey);
      const cached = cache.read(identity);
      if (cached) return cached;

      const target = new URL(endpoint);
      for (const [name, value] of Object.entries(params)) target.searchParams.set(name, value);
      target.searchParams.set("api_key", apiKey);

      // sensitive: never echo upstream error bodies or the request URL (it carries the key).
      const json = await requestJSON(
        target.href,
        { method: "GET", headers: { Accept: "application/json" }, redirect: "error" },
        { label: "SerpApi", timeout: timeoutFor(ctx, "SERPAPI"), signal, sensitive: true },
      );

      if (!json || typeof json !== "object" || Array.isArray(json)) {
        throw new Error("Invalid SerpApi response: expected JSON object");
      }
      const status = json.search_metadata?.status;
      if (status === "Error") throw new Error("SerpApi search failed");
      if (status === "Processing" || status === "Queued") throw new Error("SerpApi search in progress");
      if (status !== undefined && status !== "Success") throw new Error("Invalid SerpApi response: unexpected search status");
      if (json.organic_results !== undefined && !Array.isArray(json.organic_results)) {
        throw new Error("Invalid SerpApi response: expected organic_results array");
      }
      const state = json.search_information?.organic_results_state;
      const empty =
        status === "Success" &&
        typeof state === "string" &&
        state.trim().toLowerCase() === "fully empty" &&
        (json.organic_results === undefined || json.organic_results.length === 0);
      if (json.error !== undefined && (!empty || typeof json.error !== "string")) {
        throw new Error("SerpApi search failed");
      }

      if (Array.isArray(json.organic_results)) {
        const valid = json.organic_results.filter((item) => item && safeResultUrl(item.link) !== undefined);
        if (json.organic_results.length > 0 && valid.length === 0) {
          throw new Error("Invalid SerpApi response: no usable search results in payload");
        }
        const results = valid
          .slice(0, limit)
          .map((item) => page(item.title, item.link, typeof item.snippet === "string" ? item.snippet : "", item.date))
          .filter(Boolean);
        cache.write(identity, results);
        return results;
      }
      if (empty) {
        cache.write(identity, []);
        return [];
      }
      throw new Error("Invalid SerpApi response: missing organic_results");
    },
  };
}
