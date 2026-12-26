// Access-key gate: first visit sets a key (PBKDF2-SHA256 hash in KV), later
// visits require that key. Browsers get an HMAC-signed HttpOnly session cookie;
// API clients use Authorization: Bearer / X-API-Key / ?token=.

export const AUTH_KV_KEY = "auth";
export const SESSION_COOKIE = "cfms_session";
export const SESSION_TTL_SECONDS = 30 * 24 * 3600;
export const MIN_KEY_LENGTH = 8;
export const PBKDF2_ITERATIONS = 100_000;

const enc = new TextEncoder();

export function bytesToB64url(bytes) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlToBytes(value) {
  const str = String(value).replace(/-/g, "+").replace(/_/g, "/");
  const padded = str + "=".repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function randomToken(bytes = 32) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return bytesToB64url(arr);
}

// Constant-time comparison for equal-length secrets (length is not secret here:
// both sides are fixed-size hashes or tokens).
export function timingSafeEqual(a, b) {
  const x = String(a ?? "");
  const y = String(b ?? "");
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

export async function deriveKeyHash(key, saltB64, iterations = PBKDF2_ITERATIONS) {
  const material = await crypto.subtle.importKey("raw", enc.encode(String(key)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: b64urlToBytes(saltB64), iterations, hash: "SHA-256" },
    material,
    256,
  );
  return bytesToB64url(new Uint8Array(bits));
}

export async function createAuthRecord(key, iterations = PBKDF2_ITERATIONS) {
  const salt = randomToken(16);
  const hash = await deriveKeyHash(key, salt, iterations);
  const now = Date.now();
  return { v: 1, salt, hash, iterations, createdAt: now, updatedAt: now };
}

export function validateKey(key) {
  const value = String(key ?? "");
  if (value.length < MIN_KEY_LENGTH) return `访问密钥至少需要 ${MIN_KEY_LENGTH} 个字符`;
  if (value.length > 256) return "访问密钥过长（最多 256 个字符）";
  if (/[\u0000-\u001f\u007f]/.test(value)) return "访问密钥不能包含控制字符";
  return "";
}

export async function verifyKey(key, record) {
  if (!record || typeof record.salt !== "string" || typeof record.hash !== "string") return false;
  if (typeof key !== "string" || key.length === 0) return false;
  const hash = await deriveKeyHash(key, record.salt, record.iterations || PBKDF2_ITERATIONS);
  return timingSafeEqual(hash, record.hash);
}

export async function getAuthRecord(env) {
  if (!env?.SETTINGS?.get) return null;
  try {
    const raw = await env.SETTINGS.get(AUTH_KV_KEY);
    if (raw == null) return null;
    const record = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!record || typeof record !== "object" || typeof record.salt !== "string" || typeof record.hash !== "string") {
      throw new Error("Invalid access key record");
    }
    return record;
  } catch {
    throw Object.assign(new Error("暂时无法读取访问设置，请稍后重试"), { status: 503 });
  }
}

export async function saveAuthRecord(env, record) {
  if (!env?.SETTINGS?.put) {
    const error = new Error("SETTINGS KV namespace is not bound: cannot persist the access key");
    error.status = 503;
    throw error;
  }
  await env.SETTINGS.put(AUTH_KV_KEY, JSON.stringify(record));
  return record;
}

// ---- session cookie ----

// In env-only mode, bind the session to the configured tokens. Replacing a
// token or setting a KV key invalidates those cookies without storing the token.
export function sessionRecord(record, envTokens) {
  if (record) return record;
  return envTokens.length ? { hash: JSON.stringify(envTokens), salt: "env" } : null;
}

async function signSession(record, exp) {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(`cfms-session:${record.hash}:${record.salt}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`v1.${exp}`));
  return `v1.${exp}.${bytesToB64url(new Uint8Array(sig))}`;
}

export async function createSessionCookie(record, { secure = true } = {}) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const value = await signSession(record, exp);
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${secure ? "; Secure" : ""}`;
}

export function clearSessionCookie({ secure = true } = {}) {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

function readCookie(request, name) {
  const header = request.headers.get("Cookie") || "";
  const parts = header.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return "";
}

export async function verifySession(request, record) {
  if (!record) return false;
  const raw = readCookie(request, SESSION_COOKIE);
  if (!raw) return false;
  const value = raw; // v1 signatures only contain unreserved URL-safe characters.
  const parts = value.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const exp = Number(parts[1]);
  if (!Number.isSafeInteger(exp) || exp * 1000 <= Date.now()) return false;
  const expected = await signSession(record, exp);
  return timingSafeEqual(value, expected);
}

// ---- request authentication ----

export function extractKey(request, url) {
  const auth = request.headers.get("Authorization") || "";
  if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, "").trim();
  const apiKey = request.headers.get("X-API-Key");
  if (apiKey) return apiKey.trim();
  return url.searchParams.get("token") || "";
}

/**
 * Accepts: valid session cookie, the KV-stored access key, or an env
 * TOKEN/ADMIN_TOKEN (break-glass / backward compatibility).
 * Returns { ok, via }.
 */
export async function authenticate(request, url, { record, envTokens = [] } = {}) {
  if (await verifySession(request, sessionRecord(record, envTokens))) return { ok: true, via: "session" };
  const key = extractKey(request, url);
  if (key) {
    for (const token of envTokens) {
      if (token && timingSafeEqual(key, token)) return { ok: true, via: "env" };
    }
    if (record && (await verifyKey(key, record))) return { ok: true, via: "key" };
  }
  return { ok: false, via: "" };
}

export function authMode(record, envTokens = []) {
  if (record) return "kv";
  if (envTokens.length > 0) return "env";
  return "none";
}
