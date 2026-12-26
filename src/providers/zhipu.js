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
import { optInt, optStr, requireKey, resolveCount, timeoutFor } from "./_util.js";

const SUCCESS_CODES = new Set([0, "0", 200, "200"]);

function describeZhipuFailure(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const message = typeof value.message === "string" ? value.message : typeof value.msg === "string" ? value.msg : "";
    const code = typeof value.code === "string" || typeof value.code === "number" ? value.code : undefined;
    if (message) return boundDetail(message + (code === undefined ? "" : ` (code ${code})`));
  }
  return boundDetail(typeof value === "string" ? value : JSON.stringify(value));
}

// Shared REST implementation for Zhipu (China) and Z.ai (international).
export function createZhipuREST(ctx, { label, endpoint, envPrefix, china }) {
  const { options, env, key, baseUrl } = ctx;
  const cache = makeCache(ctx.cacheTTL);
  const contentChars = optInt(options, env, "contentChars", `${envPrefix}CONTENT_CHARS`, 4000);
  const recency = optStr(options, env, "recency", `${envPrefix}RECENCY`, "noLimit", [
    "noLimit",
    "oneDay",
    "oneWeek",
    "oneMonth",
    "oneYear",
  ]);
  let domainFilter = optStr(options, env, "domainFilter", `${envPrefix}DOMAIN_FILTER`, "");
  const engine = china
    ? optStr(options, env, "engine", `${envPrefix}ENGINE`, "search_std", [
        "search_std",
        "search_pro",
        "search_pro_sogou",
        "search_pro_quark",
      ])
    : "search-prime";
  const contentSize = china ? optStr(options, env, "contentSize", `${envPrefix}CONTENT_SIZE`, "medium", ["medium", "high"]) : "";
  if (engine === "search_pro_quark" && domainFilter) domainFilter = "";

  return {
    async search({ query, count, signal }) {
      const apiKey = requireKey(key, label);
      const q = normalizeQuery(query);
      if (!q) throw new Error(`${label} query must not be empty`);
      if (china && [...q].length > 70) throw new Error("Zhipu query must contain 1–70 characters");
      const url = resolveEndpoint(baseUrl, endpoint);
      const limit = resolveCount(count, options, env, `${envPrefix}RESULT_LIMIT`, 10, 50);
      const upstreamCount = engine === "search_pro_sogou" ? Math.ceil(limit / 10) * 10 : limit;
      const body = {
        search_query: q,
        search_engine: engine,
        ...(china ? { search_intent: false } : {}),
        ...(engine === "search_pro_quark" ? {} : { count: upstreamCount }),
        ...(recency === "noLimit" ? {} : { search_recency_filter: recency }),
        ...(domainFilter ? { search_domain_filter: domainFilter } : {}),
        ...(contentSize === "high" ? { content_size: contentSize } : {}),
      };
      const identity = cacheKey(url, { site: ctx.id, ...body, limit, contentChars }, apiKey);
      const cached = cache.read(identity);
      if (cached) return cached;

      let json;
      try {
        json = await requestJSON(
          url,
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
            label,
            timeout: timeoutFor(ctx, envPrefix),
            signal,
            retryAfterFromResponse: (res) => cleanRetryAfter(res.headers.get("Retry-After")),
          },
        );
      } catch (error) {
        const hint =
          error.status === 401
            ? `Check the key's site and product type; use a Standard API Key from the provider console`
            : error.status === 429
              ? "Rate limit or search quota exceeded; check account balance and usage"
              : "";
        if (hint) error.message += (/[.!?]$/.test(error.message) ? " " : ". ") + hint;
        throw error;
      }

      if (!json || typeof json !== "object" || Array.isArray(json)) {
        throw new Error(`Invalid ${label} response: expected an object`);
      }
      if (json.error) throw new Error(`${label} API error: ${describeZhipuFailure(json.error)}`);
      if (json.code !== undefined && json.code !== null && !SUCCESS_CODES.has(json.code)) {
        throw new Error(`${label} API error: ${describeZhipuFailure(json)}`);
      }
      if (!Array.isArray(json.search_result)) {
        throw new Error(`Invalid ${label} response: search_result must be an array`);
      }
      const valid = json.search_result.filter((item) => item && typeof item === "object" && !Array.isArray(item) && safeResultUrl(item.link) !== undefined);
      if (json.search_result.length > 0 && valid.length === 0) {
        throw new Error(`Invalid ${label} response: no usable search results in payload`);
      }
      const results = valid
        .slice(0, limit)
        .map((item) => page(item.title, item.link, truncateText(typeof item.content === "string" ? item.content : "", contentChars), item.publish_date))
        .filter(Boolean);
      cache.write(identity, results);
      return results;
    },
  };
}

export function createZhipu(ctx) {
  return createZhipuREST(ctx, {
    label: "Zhipu",
    endpoint: "https://open.bigmodel.cn/api/paas/v4/web_search",
    envPrefix: "ZHIPU",
    china: true,
  });
}

export function createZai(ctx) {
  return createZhipuREST(ctx, {
    label: "Z.ai",
    endpoint: "https://api.z.ai/api/paas/v4/web_search",
    envPrefix: "ZAI",
    china: false,
  });
}
