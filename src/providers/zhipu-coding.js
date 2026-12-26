import {
  cacheKey,
  hashKey,
  makeCache,
  normalizeQuery,
  page,
  resolveEndpoint,
  safeResultUrl,
  truncateText,
} from "../core.js";
import { callSessionMCPTool, extractMCPResults } from "../mcp/client.js";
import { optInt, optStr, requireKey, resolveCount, timeoutFor } from "./_util.js";

const TOOL_NAMES = ["web_search_prime", "webSearchPrime"];
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
// Discovery metadata only (tool name + input schema), keyed by hashed
// endpoint+key so raw credentials never become Map keys.
const discoveries = new Map();

function buildArguments(schema, query, limit, configured) {
  const props = object(schema?.properties) ? schema.properties : {};
  const args = { search_query: query };
  if (Object.hasOwn(props, "count")) args.count = limit;
  const optional = [
    ["search_recency_filter", configured.recency === "noLimit" ? "" : configured.recency, "recency"],
    ["search_domain_filter", configured.domainFilter, "domainFilter"],
    ["content_size", configured.contentSize, "contentSize"],
  ];
  for (const [wire, value, option] of optional) {
    if (!value) continue;
    if (!Object.hasOwn(props, wire)) {
      throw new TypeError(`${configured.id}.${option} is not supported by the MCP server's current input schema`);
    }
    args[wire] = value;
  }
  return args;
}

// Streamable HTTP MCP session implementation shared by Zhipu Coding Plan and
// Z.ai Coding Plan (the two sites differ only in endpoint + env prefix).
export function createCodingMCP(ctx, { label, endpoint, envPrefix }) {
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
  const domainFilter = optStr(options, env, "domainFilter", `${envPrefix}DOMAIN_FILTER`, "");
  const contentSize = optStr(options, env, "contentSize", `${envPrefix}CONTENT_SIZE`, "", ["", "medium", "high"]);

  return {
    async search({ query, count, signal }) {
      const apiKey = requireKey(key, label);
      const q = normalizeQuery(query);
      if (!q) throw new Error(`${label} query must not be empty`);
      const url = resolveEndpoint(baseUrl, endpoint);
      const limit = resolveCount(count, options, env, `${envPrefix}RESULT_LIMIT`, 10, 50);
      const configured = { id: ctx.id, recency, domainFilter, contentSize };
      const discoveryKey = hashKey(JSON.stringify([url, apiKey]));
      const known = discoveries.get(discoveryKey);
      if (known) {
        const args = buildArguments(known.schema, q, limit, configured);
        const identity = cacheKey(url, { site: ctx.id, toolName: known.toolName, args, limit, contentChars }, apiKey);
        const cached = cache.read(identity);
        if (cached) return cached;
      }

      let pendingIdentity;
      const response = await callSessionMCPTool({
        endpoint: url,
        headers: { Authorization: "Bearer " + apiKey },
        toolNames: TOOL_NAMES,
        argumentsForSchema(schema, toolName) {
          const args = buildArguments(schema, q, limit, configured);
          pendingIdentity = cacheKey(url, { site: ctx.id, toolName, args, limit, contentChars }, apiKey);
          return args;
        },
        timeout: timeoutFor(ctx, envPrefix),
        signal,
        label,
      });
      discoveries.set(discoveryKey, { toolName: response.toolName, schema: response.schema });
      if (discoveries.size > 200) discoveries.delete(discoveries.keys().next().value);

      const cached = pendingIdentity ? cache.read(pendingIdentity) : undefined;
      if (cached) return cached;

      const { results: upstream } = extractMCPResults(response.result, label, {
        arrayKeys: ["results", "search_result"],
        maxJSONDepth: 3,
        decodeStructuredContent: true,
      });
      const valid = upstream.filter((item) => object(item) && (safeResultUrl(item.link) ?? safeResultUrl(item.url)) !== undefined);
      if (upstream.length > 0 && valid.length === 0) {
        throw new Error(`Invalid ${label} MCP search result: no usable search results in payload`);
      }
      const results = valid
        .slice(0, limit)
        .map((item) => {
          const resultURL = safeResultUrl(item.link) ?? safeResultUrl(item.url);
          const text = typeof item.content === "string" ? item.content : typeof item.snippet === "string" ? item.snippet : "";
          return page(item.title, resultURL, truncateText(text, contentChars), item.publish_date);
        })
        .filter(Boolean);
      if (pendingIdentity) cache.write(pendingIdentity, results);
      return results;
    },
  };
}

export function createZhipuCoding(ctx) {
  return createCodingMCP(ctx, {
    label: "Zhipu Coding Plan",
    endpoint: "https://open.bigmodel.cn/api/mcp/web_search_prime/mcp",
    envPrefix: "ZHIPU_CODING",
  });
}

export function createZaiCoding(ctx) {
  return createCodingMCP(ctx, {
    label: "Z.ai Coding Plan",
    endpoint: "https://api.z.ai/api/mcp/web_search_prime/mcp",
    envPrefix: "ZAI_CODING",
  });
}
