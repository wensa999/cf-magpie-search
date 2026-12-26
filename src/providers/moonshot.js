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

const MAX_RESET_DELAY_SECONDS = 86_400;

function parseMoonshotRetryAfter(response) {
  if (response.status !== 429) return response.headers.get("Retry-After") ?? undefined;
  const standard = cleanRetryAfter(response.headers.get("Retry-After"));
  if (standard !== undefined) return standard;
  const raw = response.headers.get("X-RateLimit-Reset");
  if (!raw) return undefined;
  const trimmed = String(raw).trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const reset = Number(trimmed);
  if (!Number.isSafeInteger(reset)) return undefined;
  const nowSec = Date.now() / 1000;
  const secondsDelay = Math.ceil(reset - nowSec);
  if (secondsDelay >= 1 && secondsDelay <= MAX_RESET_DELAY_SECONDS) return String(secondsDelay);
  if (reset > 1e11) {
    const msDelay = Math.ceil(reset / 1000 - nowSec);
    if (msDelay >= 1 && msDelay <= MAX_RESET_DELAY_SECONDS) return String(msDelay);
  }
  return undefined;
}

// Shared implementation for Moonshot (international) and Moonshot CN.
export function createMoonshot(ctx, { label, endpoint, envPrefix, defaultTimeout = 25_000 }) {
  const { options, env, key, baseUrl } = ctx;
  const cache = makeCache(ctx.cacheTTL);
  const content = optStr(options, env, "content", `${envPrefix}CONTENT`, "snippet", ["snippet", "full"]);
  const contentChars = optInt(options, env, "contentChars", `${envPrefix}CONTENT_CHARS`, 4000);

  return {
    async search({ query, count, signal }) {
      const apiKey = requireKey(key, label);
      const q = requireQuery(query, label);
      const url = resolveEndpoint(baseUrl, endpoint);
      const limit = resolveCount(count, options, env, `${envPrefix}RESULT_LIMIT`, 10, 20);
      const body = {
        text_query: q,
        limit,
        ...(content === "full" ? { include_content: true } : {}),
      };
      const identity = cacheKey(url, { ...body, content, contentChars }, apiKey);
      const cached = cache.read(identity);
      if (cached) return cached;

      const json = await requestJSON(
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
          timeout: timeoutFor(ctx, envPrefix, defaultTimeout),
          signal,
          messages: {
            401: `${label} API error 401: invalid API key (check key and site platform)`,
            403: `${label} API error 403: account not activated or disabled`,
          },
          retryAfterFromResponse: parseMoonshotRetryAfter,
        },
      );

      if (!json || typeof json !== "object" || Array.isArray(json)) {
        throw new Error(`Invalid ${label} response: expected an object`);
      }
      if (json.error) {
        const detail = typeof json.error === "object" ? (json.error.message ?? JSON.stringify(json.error)) : String(json.error);
        throw new Error(`${label} API error: ${boundDetail(detail)}`);
      }
      if (!Array.isArray(json.search_results)) {
        throw new Error(`Invalid ${label} response: search_results must be an array`);
      }
      const valid = json.search_results.filter((item) => item && typeof item === "object" && !Array.isArray(item) && safeResultUrl(item.url) !== undefined);
      if (json.search_results.length > 0 && valid.length === 0) {
        throw new Error(`Invalid ${label} response: no usable search results in payload`);
      }
      const results = valid
        .slice(0, limit)
        .map((item) => {
          const snippet = typeof item.snippet === "string" ? item.snippet : "";
          const text = typeof item.text === "string" ? item.text : "";
          const chosen = content === "full" && text.trim() ? text : snippet;
          return page(item.title, item.url, truncateText(chosen, contentChars), item.date);
        })
        .filter(Boolean);
      cache.write(identity, results);
      return results;
    },
  };
}

export function createMoonshotIntl(ctx) {
  return createMoonshot(ctx, {
    label: "Moonshot",
    endpoint: "https://api.moonshot.ai/v1/tools/search",
    envPrefix: "MOONSHOT",
  });
}

export function createMoonshotCN(ctx) {
  return createMoonshot(ctx, {
    label: "Moonshot CN",
    endpoint: "https://api.moonshot.cn/v1/tools/search",
    envPrefix: "MOONSHOT_CN",
  });
}
