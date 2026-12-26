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
import { errorDetailFromBody, optInt, optStr, requireKey, resolveCount, timeoutFor } from "./_util.js";

export function createJina(ctx) {
  const { options, env, key, baseUrl } = ctx;
  const cache = makeCache(ctx.cacheTTL);
  const content = optStr(options, env, "content", "JINA_CONTENT", "snippet", ["snippet", "full"]);
  const contentChars = optInt(options, env, "contentChars", "JINA_CONTENT_CHARS", 4000);
  const gl = optStr(options, env, "gl", "JINA_GL", "");
  const hl = optStr(options, env, "hl", "JINA_HL", "");
  const location = optStr(options, env, "location", "JINA_LOCATION", "");

  return {
    async search({ query, count, signal }) {
      const apiKey = requireKey(key, "Jina");
      const q = requireQuery(query, "Jina");
      const endpoint = resolveEndpoint(baseUrl, "https://s.jina.ai/search");
      const limit = resolveCount(count, options, env, "JINA_RESULT_LIMIT", 10, 20);
      const body = {
        q,
        num: limit,
        ...(gl ? { gl } : {}),
        ...(hl ? { hl } : {}),
        ...(location ? { location } : {}),
      };
      const identity = cacheKey(endpoint, { ...body, content, contentChars }, apiKey);
      const cached = cache.read(identity);
      if (cached) return cached;

      const headers = {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: "Bearer " + apiKey,
      };
      if (content === "snippet") headers["X-Respond-With"] = "no-content";

      const json = await requestJSON(
        endpoint,
        { method: "POST", headers, body: JSON.stringify(body), redirect: "error" },
        {
          label: "Jina",
          timeout: timeoutFor(ctx, "JINA", content === "full" ? 60_000 : 25_000),
          signal,
          retryAfterFromResponse: (res) => cleanRetryAfter(res.headers.get("Retry-After")),
          errorDetailFromBody,
        },
      );

      if (!json || typeof json !== "object" || Array.isArray(json)) {
        throw new Error("Invalid Jina response: expected an object");
      }
      const codeBad = json.code !== undefined && json.code !== 200;
      const statusBad = json.status !== undefined && json.status !== 20000;
      const hasError = json.error !== undefined && json.error !== null && json.error !== "";
      if (codeBad || statusBad || hasError) {
        throw new Error(`Jina API error: ${boundDetail(json.readableMessage ?? json.message ?? JSON.stringify(json.error ?? json))}`);
      }
      if (!Array.isArray(json.data)) throw new Error("Invalid Jina response: data must be an array");
      if (json.data.length === 0) {
        cache.write(identity, []);
        return [];
      }
      const valid = json.data.filter((item) => item && typeof item === "object" && !Array.isArray(item) && safeResultUrl(item.url) !== undefined);
      if (valid.length === 0) throw new Error("Invalid Jina response: no usable search results in payload");

      const results = valid
        .slice(0, limit)
        .map((item) => {
          const text =
            content === "full"
              ? typeof item.content === "string" && item.content.trim()
                ? item.content
                : typeof item.description === "string"
                  ? item.description
                  : ""
              : typeof item.description === "string"
                ? item.description
                : "";
          return page(item.title, item.url, truncateText(text, contentChars), item.publishedTime);
        })
        .filter(Boolean);
      cache.write(identity, results);
      return results;
    },
  };
}
