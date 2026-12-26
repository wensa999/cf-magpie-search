// Aggregated search: run selected providers in parallel, merge round-robin,
// dedupe by URL and keep the cloudflare-search response shape.

import { clamp, normalizeQuery, safeResultUrl, truncateText } from "./core.js";
import { PROVIDER_ID_SET } from "./config.js";
import { getProvider } from "./providers/registry.js";

function normalizeUrlKey(url) {
  // safeResultUrl already canonicalized host, scheme and default ports.
  const hash = url.indexOf("#");
  return (hash < 0 ? url : url.slice(0, hash)).replace(/\/$/, "");
}

function normalizeRows(rows, label) {
  if (!Array.isArray(rows)) throw new Error(`Invalid ${label} results: expected array`);
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const url = safeResultUrl(row.url);
    if (!url) continue;
    const item = {
      title: typeof row.title === "string" && row.title.trim() ? row.title.trim() : url,
      url,
      description: typeof row.description === "string" ? row.description : "",
    };
    if (typeof row.age === "string" && row.age.trim()) item.age = row.age.trim();
    out.push(item);
  }
  return out;
}

// Validate before opening an HTTP stream so invalid queries still return 400.
export function prepareSearch(runtime, { query, providers, count, signal } = {}) {
  const q = normalizeQuery(query);
  if (!q) {
    const error = new Error("Missing query parameter: provide 'q' or 'query'");
    error.status = 400;
    throw error;
  }

  const unknown = [];
  let ids;
  if (Array.isArray(providers) && providers.length > 0) {
    ids = [];
    for (const raw of providers) {
      const id = String(raw).trim().toLowerCase();
      if (!id) continue;
      if (!PROVIDER_ID_SET.has(id)) {
        if (!unknown.includes(id)) unknown.push(id);
        continue;
      }
      if (!ids.includes(id)) ids.push(id);
    }
  } else {
    ids = runtime.enabled.slice();
  }
  if (ids.length === 0) {
    const error = new Error(
      unknown.length > 0
        ? `No known providers selected (unknown: ${unknown.join(", ")})`
        : "No providers enabled: configure a key or ENABLED_PROVIDERS",
    );
    error.status = 400;
    throw error;
  }

  const limit = clamp(Number(count) > 0 ? Math.floor(Number(count)) : runtime.count, 1, 20);
  return async function execute(onPreview) {
    const startedAt = Date.now();
    let previewSent = false;
    const outcomes = await Promise.all(ids.map(async (id) => {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, runtime.timeout + 250);
      const onAbort = () => controller.abort();
      signal?.addEventListener?.("abort", onAbort, { once: true });
      const t0 = Date.now();
      try {
        if (signal?.aborted) throw signal.reason;
        const provider = getProvider(runtime, id);
        if (!provider) throw new Error(`Unknown provider: ${id}`);
        const rows = await provider.search({ query: q, count: limit, signal: controller.signal });
        const results = normalizeRows(rows, id);
        const outcome = { id, results, ms: Date.now() - t0 };
        // Send a single small preview. The definitive merge always uses the
        // caller's provider order, regardless of network completion order.
        if (onPreview && ids.length > 1 && !previewSent && results.length && !signal?.aborted) {
          previewSent = true;
          onPreview(mergeResults([outcome], Math.min(5, runtime.maxResults)));
        }
        return outcome;
      } catch (error) {
        const message =
          timedOut || error?.name === "AbortError" || error?.name === "TimeoutError"
            ? `${id} timed out after ${runtime.timeout}ms`
            : error?.message ?? String(error);
        return { id, error: message, status: error?.status, ms: Date.now() - t0 };
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener?.("abort", onAbort);
      }
    }));
    return summarize(q, ids, unknown, outcomes, runtime.maxResults, startedAt);
  };
}

export async function runSearch(runtime, params) {
  return prepareSearch(runtime, params)();
}

// Round-robin merge so no single provider dominates the top of the list.
function mergeResults(outcomes, maxResults) {
  const successful = outcomes.filter((o) => Array.isArray(o.results) && o.results.length > 0);
  const merged = [];
  const byUrl = new Map();
  let index = 0;
  while (true) {
    let added = false;
    for (const outcome of successful) {
      const row = outcome.results[index];
      if (!row) continue;
      added = true;
      const key = normalizeUrlKey(row.url);
      const existing = byUrl.get(key);
      if (existing) {
        if (!existing.sources.includes(outcome.id)) existing.sources.push(outcome.id);
        continue;
      }
      if (merged.length >= maxResults) continue; // still collect duplicate sources
      const item = {
        title: row.title,
        url: row.url,
        description: row.description,
        engine: outcome.id,
        provider: outcome.id,
        sources: [outcome.id],
      };
      if (row.age) item.age = row.age;
      byUrl.set(key, item);
      merged.push(item);
    }
    if (!added) break;
    index++;
  }

  return merged;
}

function summarize(q, ids, unknown, outcomes, maxResults, startedAt) {
  const merged = mergeResults(outcomes, maxResults);
  const response = {
    query: q,
    number_of_results: merged.length,
    enabled_engines: ids,
    unresponsive_engines: outcomes.filter((o) => !o.results || o.results.length === 0).map((o) => o.id),
    results: merged,
    errors: outcomes
      .filter((o) => o.error)
      .map((o) => ({ provider: o.id, message: o.error, ...(o.status ? { status: o.status } : {}) })),
    providers: outcomes.map((o) => ({
      id: o.id,
      ok: !o.error,
      count: o.results?.length ?? 0,
      ms: o.ms,
      ...(o.error ? { error: o.error } : {}),
    })),
    took_ms: Date.now() - startedAt,
  };
  if (unknown.length > 0) response.unknown_providers = unknown;
  return response;
}

export function formatMarkdown(result, { maxDescription = 400 } = {}) {
  const lines = [];
  lines.push(`Search query: "${result.query}"`);
  lines.push(
    `Results: ${result.number_of_results} · providers: ${result.enabled_engines.join(", ")}${
      result.unresponsive_engines?.length ? ` · no response: ${result.unresponsive_engines.join(", ")}` : ""
    }`,
  );
  lines.push("");
  if (result.results.length === 0) {
    lines.push("No results found.");
  }
  result.results.forEach((item, i) => {
    const tags = [item.provider ?? item.engine, item.age ? `age: ${item.age}` : ""].filter(Boolean).join(" · ");
    lines.push(`${i + 1}. [${item.title}](${item.url})`);
    if (item.description) lines.push(`   ${truncateText(item.description.replace(/\s+/g, " ").trim(), maxDescription)}`);
    if (tags) lines.push(`   — ${tags}`);
  });
  if (result.errors?.length) {
    lines.push("");
    lines.push("Provider errors:");
    for (const e of result.errors) lines.push(`- ${e.provider}: ${e.message}`);
  }
  return lines.join("\n");
}

export function formatText(result) {
  return result.results
    .map((item, i) => `${i + 1}. [${item.provider ?? item.engine}] ${item.title}\n   ${item.description}\n   ${item.url}`)
    .join("\n\n");
}
