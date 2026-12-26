import test from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { SESSION_COOKIE } from "../src/auth.js";

const origin = "https://cf-magpie-search.test";

function makeKV() {
  const map = new Map();
  return {
    map,
    async get(key, type) {
      const value = map.get(key);
      if (value === undefined) return null;
      return type === "json" ? JSON.parse(value) : value;
    },
    async put(key, value) {
      map.set(key, String(value));
    },
    async delete(key) {
      map.delete(key);
    },
  };
}

async function call(env, path, init = {}) {
  const res = await worker.fetch(new Request(origin + path, init), env, {});
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {}
  return { res, text, json };
}

function cookieFrom(res) {
  const raw = res.headers.get("Set-Cookie") || "";
  return raw.split(";")[0];
}

function postJson(env, path, body, headers = {}) {
  return call(env, path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

test("auth: first visit sets the key, later visits require it (KV mode)", async () => {
  const kv = makeKV();
  const env = { SETTINGS: kv, ENABLED_PROVIDERS: "duckduckgo", CACHE_TTL: "0" };

  // 1. First visit: setup page, APIs locked.
  const setupPage = await call(env, "/");
  assert.equal(setupPage.res.status, 200);
  assert.match(setupPage.text, /首次设置访问密钥/);
  assert.match(setupPage.text, /\/api\/setup/);
  assert.equal((await call(env, "/search?q=hello")).res.status, 503);

  const status0 = await call(env, "/api/auth/status");
  assert.deepEqual(status0.json, { configured: false, mode: "none", authenticated: false, kv: true });

  // 2. Weak key rejected.
  const weak = await postJson(env, "/api/setup", { key: "short" });
  assert.equal(weak.res.status, 400);
  assert.match(weak.json.message, /至少需要 8 个字符/);

  // 3. Setup stores only a PBKDF2 hash and sets a session cookie.
  const KEY = "my-secret-key-1";
  const setup = await postJson(env, "/api/setup", { key: KEY });
  assert.equal(setup.res.status, 200);
  assert.equal(setup.json.ok, true);
  const setCookie = setup.res.headers.get("Set-Cookie");
  assert.match(setCookie, new RegExp(`^${SESSION_COOKIE}=v1\\.`));
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Lax/);
  const stored = JSON.parse(kv.map.get("auth"));
  assert.equal(stored.v, 1);
  assert.equal(stored.iterations, 100000);
  assert.notEqual(stored.hash, KEY);
  assert.ok(!JSON.stringify(stored).includes(KEY));
  assert.ok(stored.salt && stored.hash);

  const sessionCookie = cookieFrom(setup.res);

  // 4. Setup cannot run twice.
  const again = await postJson(env, "/api/setup", { key: "another-key-123" });
  assert.equal(again.res.status, 409);

  // 5. Subsequent visit without cookie -> login page; with cookie -> app.
  const loginPage = await call(env, "/");
  assert.match(loginPage.text, /输入访问密钥/);
  assert.match(loginPage.text, /\/api\/login/);

  const app = await call(env, "/", { headers: { Cookie: sessionCookie } });
  assert.match(app.text, /Magpie <span>CF Search<\/span>/);
  assert.match(app.text, /访问密钥/);

  const status1 = await call(env, "/api/auth/status", { headers: { Cookie: sessionCookie } });
  assert.deepEqual(status1.json, { configured: true, mode: "kv", authenticated: true, kv: true });

  // 6. Login: wrong key rejected, right key sets a cookie.
  const wrongLogin = await postJson(env, "/api/login", { key: "wrong-key-000" });
  assert.equal(wrongLogin.res.status, 401);
  const login = await postJson(env, "/api/login", { key: KEY });
  assert.equal(login.res.status, 200);
  assert.match(login.res.headers.get("Set-Cookie"), new RegExp(`^${SESSION_COOKIE}=v1\\.`));
  const freshCookie = cookieFrom(login.res);

  // 7. Every API requires the cookie or the key.
  assert.equal((await call(env, "/search?q=x")).res.status, 401);
  assert.equal((await call(env, "/search?q=x&providers=nope", { headers: { Cookie: sessionCookie } })).res.status, 400); // authorized, bad providers
  assert.equal((await call(env, "/search?q=x&providers=nope", { headers: { Cookie: freshCookie } })).res.status, 400);
  assert.equal((await call(env, "/search?q=x&providers=nope", { headers: { Authorization: `Bearer ${KEY}` } })).res.status, 400);
  assert.equal((await call(env, "/search?q=x&providers=nope", { headers: { "X-API-Key": KEY } })).res.status, 400);
  assert.equal((await call(env, "/search?q=x&providers=nope&token=" + KEY)).res.status, 400);
  assert.equal((await call(env, "/search?q=x&providers=nope", { headers: { Authorization: "Bearer wrong-key-000" } })).res.status, 401);

  const mcpNoCookie = await postJson(env, "/mcp", { jsonrpc: "2.0", id: 1, method: "ping" });
  assert.equal(mcpNoCookie.res.status, 401);
  const mcpCookie = await postJson(env, "/mcp", { jsonrpc: "2.0", id: 1, method: "ping" }, { Cookie: freshCookie });
  assert.equal(mcpCookie.res.status, 200);
  const mcpKey = await postJson(env, "/mcp", { jsonrpc: "2.0", id: 1, method: "ping" }, { Authorization: `Bearer ${KEY}` });
  assert.equal(mcpKey.res.status, 200);

  assert.equal((await call(env, "/api/config", { headers: { Cookie: freshCookie } })).res.status, 200);
  assert.equal((await call(env, "/api/providers", { headers: { Cookie: freshCookie } })).res.status, 200);

  // 8. Rotating the key invalidates old keys and old sessions.
  const badChange = await postJson(env, "/api/auth/key", { currentKey: "wrong", newKey: "new-secret-key-2" }, { Cookie: freshCookie });
  assert.equal(badChange.res.status, 401);
  const changed = await postJson(env, "/api/auth/key", { currentKey: KEY, newKey: "new-secret-key-2" }, { Cookie: freshCookie });
  assert.equal(changed.res.status, 200);
  const newCookie = cookieFrom(changed.res);
  assert.equal((await call(env, "/search?q=x&providers=nope", { headers: { Authorization: `Bearer ${KEY}` } })).res.status, 401);
  assert.equal((await call(env, "/search?q=x&providers=nope", { headers: { Cookie: freshCookie } })).res.status, 401);
  assert.equal((await call(env, "/search?q=x&providers=nope", { headers: { Authorization: "Bearer new-secret-key-2" } })).res.status, 400);
  assert.equal((await call(env, "/search?q=x&providers=nope", { headers: { Cookie: newCookie } })).res.status, 400);

  // 9. Logout clears the cookie.
  const logout = await call(env, "/api/logout", { method: "POST", headers: { Cookie: newCookie } });
  assert.equal(logout.res.status, 200);
  assert.match(logout.res.headers.get("Set-Cookie"), /Max-Age=0/);
});

test("auth: env TOKEN mode shows login page and accepts the env token", async () => {
  const env = { TOKEN: "env-token-123", ENABLED_PROVIDERS: "duckduckgo" };

  const home = await call(env, "/");
  assert.match(home.text, /输入访问密钥/);
  assert.match(home.text, /环境变量/);
  assert.equal((await postJson(env, "/api/setup", { key: "whatever-123" })).res.status, 409);

  const wrong = await postJson(env, "/api/login", { key: "nope-nope-nope" });
  assert.equal(wrong.res.status, 401);
  const ok = await postJson(env, "/api/login", { key: "env-token-123" });
  assert.equal(ok.res.status, 200);
  assert.equal(ok.json.mode, "env");

  const search = await call(env, "/search?q=x&providers=nope", { headers: { Authorization: "Bearer env-token-123" } });
  assert.equal(search.res.status, 400);
});

test("auth: setup without KV binding returns 503", async () => {
  const env = {};
  const setup = await postJson(env, "/api/setup", { key: "my-secret-key-1" });
  assert.equal(setup.res.status, 503);
  assert.match(setup.json.message, /SETTINGS/);
  const page = await call(env, "/");
  assert.match(page.text, /还没有绑定/);
});
