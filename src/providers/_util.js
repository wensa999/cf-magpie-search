// Small option helpers shared by every provider. Options come from
// OPTIONS_JSON / KV config first, then `<PREFIX>_<OPTION>` env vars.

export function optStr(options, env, name, envName, fallback = "", allowed) {
  const explicit = options?.[name] !== undefined;
  let value;
  if (explicit) {
    value = String(options[name] ?? "").trim();
  } else {
    const raw = envName ? env?.[envName] : undefined;
    value = raw !== undefined && raw !== null && String(raw).trim() !== "" ? String(raw).trim() : fallback;
  }
  if (allowed && !allowed.includes(value)) {
    if (explicit) {
      throw new TypeError(`${name} must be one of ${allowed.map((v) => JSON.stringify(v)).join(", ")}`);
    }
    return fallback;
  }
  return value;
}

export function optInt(options, env, name, envName, fallback, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const explicit = options?.[name] !== undefined;
  let value;
  if (explicit) {
    value = Number(options[name]);
  } else {
    const raw = envName ? env?.[envName] : undefined;
    if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
    value = Number(raw);
    if (!Number.isSafeInteger(value) || value < min || value > max) return fallback;
  }
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new TypeError(`${name} must be an integer from ${min} to ${max}`);
  }
  return value;
}

export function optBool(options, env, name, envName, fallback = false) {
  const explicit = options?.[name] !== undefined;
  if (explicit) {
    if (typeof options[name] !== "boolean") throw new TypeError(`${name} must be a boolean`);
    return options[name];
  }
  const raw = envName ? env?.[envName] : undefined;
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
  const value = String(raw).trim().toLowerCase();
  if (value === "true" || value === "1") return true;
  if (value === "false" || value === "0") return false;
  return fallback;
}

// Result count: the host's `count` wins unless the user configured a lower
// local cap (`resultLimit` option or `<PREFIX>_RESULT_LIMIT` env).
export function resolveCount(count, options, env, envName, fallback, providerMax) {
  const cap = optInt(options, env, "resultLimit", envName, fallback, 1, providerMax);
  const requested = Number.isFinite(count) && count > 0 ? Math.floor(count) : cap;
  return Math.max(1, Math.min(requested, cap, providerMax));
}

export function timeoutFor(ctx, prefix, defaultMs = 25_000) {
  const configured = optInt(ctx.options, ctx.env, "timeout", `${prefix}_TIMEOUT`, defaultMs, 0, 2_147_483_647);
  return ctx.maxTimeout > 0 ? Math.min(configured || ctx.maxTimeout, ctx.maxTimeout) : configured;
}

export function describeFailure(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const tags = [];
    if (typeof value.code === "string" || typeof value.code === "number") tags.push(`[code ${value.code}]`);
    if (typeof value.log_id === "string" && value.log_id.trim()) tags.push(`[log_id ${value.log_id.trim()}]`);
    const message = [value.message, value.msg].find((text) => typeof text === "string" && text.trim());
    if (tags.length || message) return [...tags, ...(message ? [message] : [])].join(" ");
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function errorDetailFromBody(raw) {
  try {
    const parsed = JSON.parse(raw);
    return describeFailure(parsed?.error ?? parsed);
  } catch {
    return raw;
  }
}

export function requireKey(key, label) {
  const value = String(key ?? "").trim();
  if (!value) throw new Error(`${label} needs a key: add one in settings or set the matching *_KEY env var`);
  return value;
}
