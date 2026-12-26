// Provider registry + runtime configuration (env vars, KEYS_JSON, KV SETTINGS).

export const VERSION = "1.1.0";

export const PROVIDERS = [
  // ---- scraping engines (from Yrobot/cloudflare-search) ----
  {
    id: "duckduckgo",
    label: "DuckDuckGo",
    kind: "engine",
    keyOptional: true,
    defaultEnabled: false,
    homepage: "https://duckduckgo.com/",
    description: "DuckDuckGo HTML 端点抓取，免 Key；Cloudflare Workers 出口常超时，默认关闭",
  },
  {
    id: "brave",
    label: "Brave",
    kind: "engine",
    keyOptional: true,
    defaultEnabled: false,
    homepage: "https://search.brave.com/",
    description: "Brave 搜索 HTML 抓取，免 Key，可能触发 429 限流，默认关闭",
  },
  {
    id: "bing",
    label: "Bing",
    kind: "engine",
    keyOptional: true,
    defaultEnabled: true,
    homepage: "https://www.bing.com/",
    description: "Bing 网页抓取，免 Key，默认开启",
  },
  {
    id: "google",
    label: "Google",
    kind: "engine",
    keyOptional: false,
    defaultEnabled: "whenConfigured",
    keyEnvs: ["GOOGLE_API_KEY", "GOOGLE_CX"],
    keysURL: "https://developers.google.com/custom-search/v1/overview",
    homepage: "https://programmablesearchengine.google.com/",
    description: "Google Custom Search JSON API，需要 GOOGLE_API_KEY + GOOGLE_CX",
  },

  // ---- magpie-websearch providers (21) ----
  {
    id: "anysearch",
    label: "AnySearch",
    kind: "api",
    keyOptional: true,
    defaultEnabled: true,
    envKey: "ANYSEARCH_KEY",
    envPrefix: "ANYSEARCH",
    maxCount: 10,
    keysURL: "https://www.anysearch.com/",
    description: "意图路由、cn/intl 分区、Markdown/JSON 输出",
  },
  {
    id: "bocha",
    label: "Bocha 博查",
    kind: "api",
    keyOptional: false,
    envKey: "BOCHA_KEY",
    envPrefix: "BOCHA",
    maxCount: 50,
    keysURL: "https://open.bochaai.com/api-keys",
    description: "博查中文搜索，支持摘要与时效筛选",
  },
  {
    id: "jina",
    label: "Jina",
    kind: "api",
    keyOptional: false,
    envKey: "JINA_KEY",
    envPrefix: "JINA",
    maxCount: 20,
    keysURL: "https://jina.ai/?sui=apikey",
    description: "Jina Search，支持 snippet/full 正文与地区语言",
  },
  {
    id: "kagi",
    label: "Kagi",
    kind: "api",
    keyOptional: false,
    envKey: "KAGI_KEY",
    envPrefix: "KAGI",
    maxCount: 1024,
    keysURL: "https://kagi.com/api/keys",
    description: "Kagi Search API Preview，支持 Lens、时间与地区",
  },
  {
    id: "keenable",
    label: "Keenable",
    kind: "api",
    keyOptional: true,
    defaultEnabled: true,
    envKey: "KEENABLE_KEY",
    envPrefix: "KEENABLE",
    maxCount: 50,
    keysURL: "https://keenable.ai/",
    description: "匿名或带 Key 搜索，支持 pro/realtime 模式",
  },
  {
    id: "linkup",
    label: "Linkup",
    kind: "api",
    keyOptional: false,
    envKey: "LINKUP_KEY",
    envPrefix: "LINKUP",
    maxCount: 100,
    keysURL: "https://app.linkup.so",
    description: "查询相关摘录，四档检索深度 flash/fast/standard/deep",
  },
  {
    id: "metaso",
    label: "Metaso 秘塔",
    kind: "api",
    keyOptional: false,
    envKey: "METASO_KEY",
    envPrefix: "METASO",
    maxCount: 50,
    keysURL: "https://metaso.cn/search-api/api-keys",
    description: "秘塔搜索，支持网页、论文、文档等范围",
  },
  {
    id: "moonshot",
    label: "Moonshot",
    kind: "api",
    keyOptional: false,
    envKey: "MOONSHOT_KEY",
    envPrefix: "MOONSHOT",
    maxCount: 20,
    keysURL: "https://platform.kimi.ai/console/api-keys",
    description: "Kimi 国际站网页搜索",
  },
  {
    id: "moonshot-cn",
    label: "Moonshot CN",
    kind: "api",
    keyOptional: false,
    envKey: "MOONSHOT_CN_KEY",
    envPrefix: "MOONSHOT_CN",
    maxCount: 20,
    keysURL: "https://platform.kimi.com/console/api-keys",
    description: "Kimi 国内站网页搜索",
  },
  {
    id: "ollama",
    label: "Ollama",
    kind: "api",
    keyOptional: false,
    envKey: "OLLAMA_KEY",
    envPrefix: "OLLAMA",
    maxCount: 10,
    keysURL: "https://ollama.com/settings/keys",
    description: "Ollama 官方云端网页搜索",
  },
  {
    id: "parallel",
    label: "Parallel",
    kind: "api",
    keyOptional: true,
    defaultEnabled: true,
    envKey: "PARALLEL_KEY",
    envPrefix: "PARALLEL",
    maxCount: 20,
    keysURL: "https://platform.parallel.ai",
    description: "匿名 MCP (fast) 或带 Key REST，最多 20 条",
  },
  {
    id: "perplexity",
    label: "Perplexity",
    kind: "api",
    keyOptional: false,
    envKey: "PERPLEXITY_KEY",
    envPrefix: "PERPLEXITY",
    maxCount: 20,
    keysURL: "https://console.perplexity.ai/project/keys",
    description: "Perplexity 独立 Search API，web/fast 模式",
  },
  {
    id: "querit",
    label: "Querit",
    kind: "api",
    keyOptional: false,
    envKey: "QUERIT_KEY",
    envPrefix: "QUERIT",
    maxCount: 50,
    keysURL: "https://querit.ai",
    description: "摘要或句子级匹配内容",
  },
  {
    id: "serpapi",
    label: "SerpApi",
    kind: "api",
    keyOptional: false,
    envKey: "SERPAPI_KEY",
    envPrefix: "SERPAPI",
    maxCount: 10,
    keysURL: "https://serpapi.com/manage-api-key",
    description: "Google 自然搜索，支持地区、语言与安全搜索",
  },
  {
    id: "serper",
    label: "Serper",
    kind: "api",
    keyOptional: false,
    envKey: "SERPER_KEY",
    envPrefix: "SERPER",
    maxCount: 10,
    keysURL: "https://serper.dev/",
    description: "Google 自然搜索备用渠道，支持地区语言与 tbs",
  },
  {
    id: "stepfun",
    label: "StepFun 阶跃",
    kind: "api",
    keyOptional: false,
    envKey: "STEPFUN_KEY",
    envPrefix: "STEPFUN",
    maxCount: 20,
    keysURL: "https://platform.stepfun.com/interface-key",
    description: "阶跃星辰独立 REST 搜索，支持场景偏好",
  },
  {
    id: "tinyfish",
    label: "TinyFish",
    kind: "api",
    keyOptional: true,
    defaultEnabled: true,
    envKey: "TINYFISH_KEY",
    envPrefix: "TINYFISH",
    maxCount: 20,
    keysURL: "https://agent.tinyfish.ai/api-keys",
    description: "匿名 MCP 或带 Key REST，网页/新闻/论文",
  },
  {
    id: "zai",
    label: "Z.ai",
    kind: "api",
    keyOptional: false,
    envKey: "ZAI_KEY",
    envPrefix: "ZAI",
    maxCount: 50,
    keysURL: "https://z.ai/manage-apikey/apikey-list",
    description: "智谱国际站独立 REST 搜索 search-prime",
  },
  {
    id: "zai-coding",
    label: "Z.ai Coding Plan",
    kind: "api",
    keyOptional: false,
    envKey: "ZAI_CODING_KEY",
    envPrefix: "ZAI_CODING",
    maxCount: 50,
    keysURL: "https://z.ai/manage-apikey/apikey-list",
    description: "国际站 Coding Plan Streamable HTTP MCP 搜索",
  },
  {
    id: "zhipu",
    label: "Zhipu 智谱",
    kind: "api",
    keyOptional: false,
    envKey: "ZHIPU_KEY",
    envPrefix: "ZHIPU",
    maxCount: 50,
    keysURL: "https://bigmodel.cn/apikey/platform",
    description: "智谱国内站 REST 搜索，search_std/search_pro",
  },
  {
    id: "zhipu-coding",
    label: "Zhipu Coding Plan",
    kind: "api",
    keyOptional: false,
    envKey: "ZHIPU_CODING_KEY",
    envPrefix: "ZHIPU_CODING",
    maxCount: 50,
    keysURL: "https://bigmodel.cn/apikey/coding-plan-per",
    description: "国内 Coding Plan Streamable HTTP MCP 搜索",
  },
];

export const PROVIDER_MAP = new Map(PROVIDERS.map((meta) => [meta.id, meta]));
export const PROVIDER_IDS = PROVIDERS.map((meta) => meta.id);
export const PROVIDER_ID_SET = new Set(PROVIDER_IDS);

const memoryStore = { keys: {}, options: {}, enabled: null };

function parseJSON(text, fallback) {
  if (!text) return fallback;
  if (typeof text === "object") return text;
  try {
    const value = JSON.parse(String(text));
    return value && typeof value === "object" ? value : fallback;
  } catch {
    return fallback;
  }
}

export function parseList(value) {
  if (Array.isArray(value)) {
    return value.map((v) => String(v).trim().toLowerCase()).filter(Boolean);
  }
  return String(value ?? "")
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
}

export async function readStoredConfig(env) {
  if (env?.SETTINGS?.get) {
    try {
      const raw = await env.SETTINGS.get("config");
      const parsed = raw == null ? {} : parseJSON(raw, null);
      if (!parsed || Array.isArray(parsed)) throw new Error("Invalid configuration");
      return {
        keys: parsed.keys && typeof parsed.keys === "object" ? parsed.keys : {},
        options: parsed.options && typeof parsed.options === "object" ? parsed.options : {},
        enabled: Array.isArray(parsed.enabled) ? parsed.enabled : null,
      };
    } catch {
      // Never overwrite a user's settings with defaults on a failed KV read.
      throw Object.assign(new Error("暂时无法读取搜索源配置，请稍后重试"), { status: 503 });
    }
  }
  return memoryStore;
}

export async function writeStoredConfig(env, config) {
  const clean = {
    keys: config.keys && typeof config.keys === "object" ? config.keys : {},
    options: config.options && typeof config.options === "object" ? config.options : {},
    enabled: Array.isArray(config.enabled) ? config.enabled : null,
  };
  if (env?.SETTINGS?.put) {
    await env.SETTINGS.put("config", JSON.stringify(clean));
  } else {
    memoryStore.keys = clean.keys;
    memoryStore.options = clean.options;
    memoryStore.enabled = clean.enabled;
  }
  return clean;
}

export function getEnv(env, name) {
  const value = env?.[name];
  return value === undefined || value === null ? "" : String(value).trim();
}

export function normalizeKeyList(value) {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) {
    return [...new Set(value.map((v) => String(v ?? "").trim()).filter(Boolean))];
  }
  const raw = String(value).trim();
  if (!raw) return [];
  if (raw.startsWith("[")) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return normalizeKeyList(parsed);
    } catch {}
  }
  // Comma / newline separated lists let <ID>_KEY="key1,key2" hold several keys.
  return [...new Set(raw.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean))];
}

export function maskKey(key) {
  const value = String(key ?? "");
  if (value.length <= 4) return "••••";
  return "••••" + value.slice(-4);
}

function resolveProviderKeys(meta, env, stored, keysJson) {
  if (meta.id === "google") {
    const rawKeys = stored.keys?.google ?? keysJson.google ?? getEnv(env, "GOOGLE_API_KEY");
    const cx = String(stored.keys?.google_cx ?? keysJson.google_cx ?? getEnv(env, "GOOGLE_CX") ?? "").trim();
    return { keys: normalizeKeyList(rawKeys), key2: cx };
  }
  const fallbackEnv = getEnv(env, `${meta.id.toUpperCase().replaceAll("-", "_")}_API_KEY`);
  let rawKeys = stored.keys?.[meta.id];
  if (rawKeys === undefined || rawKeys === null || rawKeys === "") rawKeys = keysJson[meta.id];
  if (rawKeys === undefined || rawKeys === null || rawKeys === "") {
    rawKeys = meta.envKey ? getEnv(env, meta.envKey) : "";
  }
  if (rawKeys === undefined || rawKeys === null || rawKeys === "") rawKeys = fallbackEnv;
  return { keys: normalizeKeyList(rawKeys), key2: "" };
}

function resolveBaseUrl(meta, env, options) {
  if (options.baseUrl) return String(options.baseUrl);
  const prefix = meta.envPrefix || meta.id.toUpperCase().replaceAll("-", "_");
  return getEnv(env, `${prefix}_BASE_URL`);
}

export async function loadRuntime(env, snapshot) {
  const stored = snapshot ?? await readStoredConfig(env);
  const keysJson = parseJSON(getEnv(env, "KEYS_JSON"), {});
  const optionsJson = parseJSON(getEnv(env, "OPTIONS_JSON"), {});
  const explicitEnv = getEnv(env, "ENABLED_PROVIDERS") || getEnv(env, "PROVIDERS");
  const explicit = parseList(explicitEnv || (stored.enabled ? stored.enabled.join(",") : ""));
  const disabled = new Set(parseList(getEnv(env, "DISABLED_PROVIDERS")));

  const timeout = Number(getEnv(env, "DEFAULT_TIMEOUT")) > 0 ? Number(getEnv(env, "DEFAULT_TIMEOUT")) : 8000;
  const cacheTTL = getEnv(env, "CACHE_TTL") !== "" ? Number(getEnv(env, "CACHE_TTL")) : 600_000;
  const count = Number(getEnv(env, "COUNT")) > 0 ? Number(getEnv(env, "COUNT")) : 10;
  const maxResults = Number(getEnv(env, "MAX_RESULTS")) > 0 ? Number(getEnv(env, "MAX_RESULTS")) : 50;

  const providers = {};
  const enabled = [];
  for (const meta of PROVIDERS) {
    const options = {
      ...(optionsJson[meta.id] && typeof optionsJson[meta.id] === "object" ? optionsJson[meta.id] : {}),
      ...(stored.options?.[meta.id] && typeof stored.options[meta.id] === "object" ? stored.options[meta.id] : {}),
    };
    const { keys, key2 } = resolveProviderKeys(meta, env, stored, keysJson);
    const key = keys[0] || "";
    const baseUrl = resolveBaseUrl(meta, env, options);
    const configured = meta.id === "google" ? keys.length > 0 && Boolean(key2) : keys.length > 0;
    const available = meta.kind === "engine" ? (meta.id === "google" ? configured : true) : meta.keyOptional || configured;

    let on;
    if (explicit.length > 0 || Array.isArray(stored.enabled)) on = explicit.includes(meta.id);
    else if (meta.defaultEnabled === true) on = true;
    else if (meta.defaultEnabled === "whenConfigured") on = configured;
    else on = available && configured;
    if (disabled.has(meta.id)) on = false;
    if (!available) on = false;

    providers[meta.id] = {
      meta,
      keys,
      key,
      key2,
      options,
      baseUrl,
      configured,
      available,
      enabled: on,
    };
    if (on) enabled.push(meta.id);
  }

  return {
    env,
    stored,
    providers,
    enabled,
    token: getEnv(env, "TOKEN"),
    adminToken: getEnv(env, "ADMIN_TOKEN") || getEnv(env, "TOKEN"),
    timeout,
    cacheTTL: Number.isFinite(cacheTTL) ? cacheTTL : 600_000,
    count: Math.min(Math.max(count, 1), 20),
    maxResults: Math.min(Math.max(maxResults, 1), 100),
  };
}

// Masked view of the configuration for the Web UI / admin API.
export function describeRuntime(runtime) {
  return PROVIDERS.map((meta) => {
    const p = runtime.providers[meta.id];
    return {
      id: meta.id,
      label: meta.label,
      kind: meta.kind,
      keyOptional: Boolean(meta.keyOptional),
      configured: p.configured,
      available: p.available,
      enabled: p.enabled,
      keyCount: p.keys.length,
      keyHints: p.keys.map(maskKey),
      storedKeys: normalizeKeyList(runtime.stored.keys?.[meta.id]).length,
      ...(meta.id === "google" ? { hasCx: Boolean(p.key2), storedCx: Boolean(runtime.stored.keys?.google_cx) } : {}),
      envKey: meta.envKey ?? (meta.keyEnvs ? meta.keyEnvs.join(" + ") : ""),
      keysURL: meta.keysURL ?? "",
      homepage: meta.homepage ?? "",
      description: meta.description,
      maxCount: meta.maxCount ?? 0,
      hasKey: Boolean(p.key),
    };
  });
}
