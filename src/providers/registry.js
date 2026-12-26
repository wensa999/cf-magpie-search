import { hashKey, makeCache } from "../core.js";
import { ENGINES } from "../engines/index.js";
import { createAnysearch } from "./anysearch.js";
import { createBocha } from "./bocha.js";
import { createJina } from "./jina.js";
import { createKagi } from "./kagi.js";
import { createKeenable } from "./keenable.js";
import { createLinkup } from "./linkup.js";
import { createMetaso } from "./metaso.js";
import { createMoonshotIntl, createMoonshotCN } from "./moonshot.js";
import { createOllama } from "./ollama.js";
import { createParallel } from "./parallel.js";
import { createPerplexity } from "./perplexity.js";
import { createQuerit } from "./querit.js";
import { createSerpapi } from "./serpapi.js";
import { createSerper } from "./serper.js";
import { createStepfun } from "./stepfun.js";
import { createTinyfish } from "./tinyfish.js";
import { createZai, createZhipu } from "./zhipu.js";
import { createZaiCoding, createZhipuCoding } from "./zhipu-coding.js";

const engineFactory = (id) => (ctx) => {
  // Instances already isolate engines, options, Google API keys and CX.
  const cache = makeCache(ctx.cacheTTL, 64);
  return {
    id,
    async search(args) {
      const key = JSON.stringify([args.query, args.count]);
      const hit = cache.read(key);
      if (hit) return hit;
      const rows = await ENGINES[id]({ ...ctx, timeout: ctx.maxTimeout }, args);
      if (!args.signal?.aborted) cache.write(key, rows);
      return rows;
    },
  };
};

export const FACTORIES = {
  // engines
  duckduckgo: engineFactory("duckduckgo"),
  brave: engineFactory("brave"),
  bing: engineFactory("bing"),
  google: engineFactory("google"),
  // magpie-websearch providers
  anysearch: createAnysearch,
  bocha: createBocha,
  jina: createJina,
  kagi: createKagi,
  keenable: createKeenable,
  linkup: createLinkup,
  metaso: createMetaso,
  moonshot: createMoonshotIntl,
  "moonshot-cn": createMoonshotCN,
  ollama: createOllama,
  parallel: createParallel,
  perplexity: createPerplexity,
  querit: createQuerit,
  serpapi: createSerpapi,
  serper: createSerper,
  stepfun: createStepfun,
  tinyfish: createTinyfish,
  zai: createZai,
  "zai-coding": createZaiCoding,
  zhipu: createZhipu,
  "zhipu-coding": createZhipuCoding,
};

// Statuses that mean "this key is bad / out of quota / rate limited": try the
// next configured key for the same provider.
const ROTATE_STATUS = new Set([401, 402, 403, 429]);

const instances = new Map();

function getInstance(runtime, id, key) {
  const entry = runtime.providers[id];
  const configKey = hashKey(
    JSON.stringify([id, key, entry.key2, entry.options, entry.baseUrl, runtime.cacheTTL, runtime.timeout]),
  );
  let instance = instances.get(configKey);
  if (!instance) {
    const factory = FACTORIES[id];
    if (!factory) return null;
    instance = factory({
      id,
      env: runtime.env,
      key,
      key2: entry.key2,
      options: entry.options,
      baseUrl: entry.baseUrl,
      cacheTTL: runtime.cacheTTL,
      maxTimeout: runtime.timeout,
    });
    instances.set(configKey, instance);
    if (instances.size > 200) instances.delete(instances.keys().next().value);
  }
  return instance;
}

// A provider may have several keys (stored as an ordered list). Each key gets
// its own provider instance (and cache identity); on 401/402/403/429 we fall
// through to the next key and return the last error if all keys fail.
export function getProvider(runtime, id) {
  const entry = runtime.providers[id];
  if (!entry) return null;
  const keys = entry.keys.length > 0 ? entry.keys : [""];
  if (keys.length === 1) return getInstance(runtime, id, keys[0]);
  return {
    id,
    async search(args) {
      let lastError;
      for (const key of keys) {
        if (args.signal?.aborted) throw args.signal.reason;
        try {
          return await getInstance(runtime, id, key).search(args);
        } catch (error) {
          lastError = error;
          if (!ROTATE_STATUS.has(error?.status)) throw error;
        }
      }
      throw lastError;
    },
  };
}
