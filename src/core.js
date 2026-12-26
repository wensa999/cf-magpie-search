// Shared runtime helpers. No Node-only APIs: this file runs on Cloudflare Workers
// and in Node >= 20.3 for the test-suite.

export const MAX_RESULT_URL_CHARS = 8192;
export const MAX_REST_BYTES = 16 * 1024 * 1024;
export const MAX_ERROR_BYTES = 64 * 1024;

const RESULT_URL_CONTROLS =
  /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069]/;

export class SearchTimeoutError extends Error {
  constructor(label, timeout) {
    super(`${label} search timed out after ${timeout}ms`);
    this.name = "SearchTimeoutError";
  }
}

export function apiError(status, message, retryAfter) {
  const error = new Error(message);
  error.status = status;
  if (retryAfter) error.retryAfter = retryAfter;
  return error;
}

export function normalizeQuery(query) {
  return String(query ?? "").trim().replace(/\s+/g, " ");
}

export function requireQuery(query, label) {
  const value = normalizeQuery(query);
  if (!value) throw new Error(`${label} query must not be empty`);
  return value;
}

export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function truncateCodePoints(text, limit) {
  if (limit <= 0) return text;
  let count = 0;
  let end = 0;
  for (const point of String(text)) {
    if (count === limit) break;
    end += point.length;
    count++;
  }
  return end >= String(text).length ? String(text) : String(text).slice(0, end) + "…";
}

export function boundDetail(detail) {
  const text = String(detail ?? "");
  return truncateCodePoints(text, 300);
}

// A search result must be an absolute http(s) URL without embedded credentials.
export function safeResultUrl(value) {
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  if (!raw || raw.length > MAX_RESULT_URL_CHARS) return undefined;
  if (RESULT_URL_CONTROLS.test(raw)) return undefined;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
  if (parsed.username || parsed.password) return undefined;
  return parsed.href.length <= MAX_RESULT_URL_CHARS ? parsed.href : undefined;
}

export function page(title, url, text, age) {
  const safeUrl = safeResultUrl(url);
  if (!safeUrl) return undefined;
  const titleText = typeof title === "string" && title.trim() ? title.trim() : undefined;
  const out = {
    title: titleText ?? safeUrl,
    url: safeUrl,
    description: typeof text === "string" ? text : text == null ? "" : String(text),
  };
  if (typeof age === "string" && age.trim()) out.age = age.trim();
  return out;
}

// Validate a provider's rows: an explicitly empty array is valid, rows that are
// not objects or carry unusable URLs are dropped, an all-bad payload is an error.
export function searchRows(value, label, { url = (item) => item.url, ignore = () => false } = {}) {
  if (!Array.isArray(value)) throw new Error(`Invalid ${label} response: expected results array`);
  const candidates = value.filter((item) => !ignore(item));
  const valid = candidates.filter(
    (item) =>
      item &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      safeResultUrl(url(item)) !== undefined,
  );
  if (candidates.length > 0 && valid.length === 0) {
    throw new Error(`Invalid ${label} response: no usable search results in payload`);
  }
  return valid;
}

export function cleanRetryAfter(raw) {
  const value = String(raw ?? "").trim();
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return value.replace(/^0+(?=\d)/, "");
  if (
    /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/i.test(
      value,
    )
  ) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) {
      const canonical = new Date(parsed).toUTCString();
      if (canonical.toLowerCase() === value.toLowerCase()) return canonical;
    }
  }
  return undefined;
}

export function retryHint(retry) {
  const value = retry?.trim();
  if (!value) return "";
  return ", retry after " + value + (/^\d+$/.test(value) ? "s" : "");
}

export function resolveEndpoint(customUrl, defaultEndpoint) {
  if (!customUrl || !String(customUrl).trim()) return defaultEndpoint;
  const url = new URL(String(customUrl).trim());
  if (!["http:", "https:"].includes(url.protocol) || url.search || url.hash || url.username || url.password) {
    throw new TypeError("Base URL must be HTTP(S), without credentials, query or fragment");
  }
  return url.href;
}

// Combine a caller signal with a per-request timeout signal.
export function signalFor(signal, timeout) {
  const timeoutSignal = timeout > 0 ? AbortSignal.timeout(timeout) : undefined;
  if (!signal) return timeoutSignal;
  if (!timeoutSignal) return signal;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([signal, timeoutSignal]);
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason ?? timeoutSignal.reason);
  if (signal.aborted || timeoutSignal.aborted) {
    abort();
    return controller.signal;
  }
  signal.addEventListener("abort", abort, { once: true });
  timeoutSignal.addEventListener("abort", abort, { once: true });
  return controller.signal;
}

function codePointPrefixEnd(text, limit) {
  if (text.length <= limit) return text.length;
  let count = 0;
  let end = 0;
  for (const point of text) {
    if (count === limit) break;
    end += point.length;
    count++;
  }
  return end;
}

export function truncateText(text, limit) {
  const value = String(text ?? "");
  const end = codePointPrefixEnd(value, limit);
  return end === value.length ? value : value.slice(0, end) + "…";
}

async function readBoundedText(response, limit, signal) {
  if (!response.body) {
    const value = await response.text();
    if (new TextEncoder().encode(value).byteLength > limit) throw new Error("response body too large");
    return value;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  let completed = false;
  const cancel = () => {
    try {
      reader.cancel().catch(() => {});
    } catch {}
  };
  const onAbort = () => cancel();
  signal?.addEventListener?.("abort", onAbort, { once: true });
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        completed = true;
        return text + decoder.decode();
      }
      bytes += value?.byteLength ?? 0;
      if (bytes > limit) throw new Error("response body too large");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    signal?.removeEventListener?.("abort", onAbort);
    if (!completed) cancel();
    try {
      reader.releaseLock();
    } catch {}
  }
}

/**
 * Fetch JSON with a hard timeout, bounded body and uniform error diagnostics.
 * options: { label, timeout, signal, sensitive, withholdErrorBody, maxBytes,
 *            messages: { [status]: "..." }, errorDetailFromBody(raw), retryAfterFromResponse(res) }
 */
export async function requestJSON(input, init = {}, options = {}) {
  const {
    label = "search",
    timeout = 25_000,
    signal: callerSignal,
    sensitive = false,
    withholdErrorBody = false,
    maxBytes = MAX_REST_BYTES,
    maxErrorBytes = MAX_ERROR_BYTES,
    messages = {},
    errorDetailFromBody,
    retryAfterFromResponse,
  } = options;
  const protectedError = sensitive || withholdErrorBody;
  const signal = signalFor(callerSignal, timeout);

  const extractRetry = (res) => {
    if (typeof retryAfterFromResponse === "function") return retryAfterFromResponse(res);
    const raw = res.headers.get("Retry-After");
    return protectedError ? cleanRetryAfter(raw) : raw ?? undefined;
  };

  let response;
  try {
    response = await fetch(input, { ...init, signal });
  } catch (error) {
    if (callerSignal?.aborted) throw new Error(`${label} search cancelled`);
    if (error?.name === "TimeoutError" || signal?.reason?.name === "TimeoutError") {
      throw new SearchTimeoutError(label, timeout);
    }
    if (sensitive) throw new Error(`${label} request failed`);
    throw new Error(`${label} request failed: ${error?.message ?? error}`);
  }

  if (!response.ok && protectedError) {
    try {
      response.body?.cancel?.().catch(() => {});
    } catch {}
    const retry = extractRetry(response);
    const defaultMsg =
      response.status === 400
        ? "bad request"
        : response.status === 401
          ? "invalid API key"
          : response.status === 403
            ? "access denied"
            : response.status === 429
              ? "rate limit or search quota exceeded"
              : response.status === 500
                ? "server error"
                : response.status === 503
                  ? "service unavailable"
                  : `HTTP ${response.status}`;
    let message = messages[response.status] ?? `${label} API error ${response.status}: ${defaultMsg}`;
    if (response.status === 429) message += retryHint(retry);
    throw apiError(response.status, message, retry);
  }

  let raw;
  try {
    raw = await readBoundedText(response, response.ok ? maxBytes : maxErrorBytes, signal);
  } catch (error) {
    if (callerSignal?.aborted) throw new Error(`${label} search cancelled`);
    if (error?.name === "TimeoutError") throw new SearchTimeoutError(label, timeout);
    if (!response.ok) {
      const retry = extractRetry(response);
      throw apiError(response.status, `${label} API error ${response.status}: response body unavailable${retryHint(retry)}`, retry);
    }
    throw new Error(`Invalid ${label} response: ${error?.message ?? "body unavailable"}`);
  }

  if (!response.ok) {
    const retry = extractRetry(response);
    const custom = messages[response.status];
    let detail = raw;
    if (custom === undefined && typeof errorDetailFromBody === "function") {
      try {
        const formatted = errorDetailFromBody(raw, response);
        if (typeof formatted === "string") detail = formatted;
      } catch {}
    }
    let message = custom ?? `${label} API error ${response.status}: ${boundDetail(detail)}`;
    if (response.status === 429) message += retryHint(retry);
    throw apiError(response.status, message, retry);
  }

  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    if (sensitive) throw new Error(`Invalid ${label} response: malformed JSON`);
    throw new Error(`Invalid ${label} response: malformed JSON`);
  }
}

// ---- small LRU-ish cache (per isolate) ----

export function makeCache(ttl, limit = 200) {
  const entries = new Map();
  return {
    read(key) {
      if (ttl <= 0) return undefined;
      const hit = entries.get(key);
      if (!hit) return undefined;
      if (Date.now() - hit.at >= hit.ttl) {
        entries.delete(key);
        return undefined;
      }
      entries.delete(key);
      entries.set(key, hit);
      return hit.results;
    },
    write(key, results) {
      if (ttl <= 0) return;
      const ttlFor = results.length > 0 ? ttl : Math.min(ttl, 30_000);
      entries.delete(key);
      entries.set(key, { at: Date.now(), ttl: ttlFor, results });
      if (entries.size > limit) entries.delete(entries.keys().next().value);
    },
    clear() {
      entries.clear();
    },
  };
}

// cyrb53 — non-cryptographic hash so raw API keys never become Map keys.
export function hashKey(input) {
  const str = String(input);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function cacheKey(endpoint, body, key) {
  return hashKey(JSON.stringify([endpoint, body, key]));
}

export function list(value) {
  return Array.isArray(value) ? value : [];
}
