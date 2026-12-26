import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import worker from '../src/index.js';
import { loadRuntime, VERSION } from '../src/config.js';
import { runSearch } from '../src/search.js';

const headers = { Authorization: 'Bearer fixture-token' };
const base = { TOKEN: 'fixture-token' };
function call(path, env = base, init = {}) {
  return worker.fetch(new Request('https://search.test' + path, init), env, {});
}
function post(path, body, env = base) {
  return call(path, env, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}
function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}
const bing = (title = 'Bing', url = 'https://example.test/b') => new Response(`<li class="b_algo"><h2><a href="${url}">${title}</a></h2>`);
const any = () => Response.json({ code: 0, data: { results: [{ title: 'Any', url: 'https://example.test/a' }] } });

test('public and auth-only routes skip provider config; dynamic data never gets a public cache policy', async () => {
  const reads = [];
  const env = { ...base, SETTINGS: { async get(k) { reads.push(k); return null; } } };
  for (const [path, n] of [['/',1], ['/health',1], ['/api/auth/status',1], ['/search',1], ['/robots.txt',0]]) {
    reads.length = 0;
    const response = await call(path, env);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.deepEqual(reads, Array(n).fill('auth'));
  }
  reads.length = 0;
  await post('/api/logout', {}, env);
  assert.deepEqual(reads, []);
});

test('authenticated config read starts both KV reads before either resolves, with no reread', async () => {
  const storage = deferred();
  const reads = [];
  const env = { ...base, SETTINGS: { get(k) { reads.push(k); return storage.promise; } } };
  const response = call('/api/config', env, { headers });
  assert.deepEqual(reads.sort(), ['auth', 'config']);
  storage.resolve(null);
  assert.equal((await response).status, 200);
  assert.equal(reads.length, 2);
});

test('config writes return the saved snapshot even when the KV replica is stale', async () => {
  let stored;
  let count = 0;
  const env = { ...base, SETTINGS: {
    async get(key) { if (key === 'config') count++; return null; },
    async put(key, data) { stored = JSON.parse(data); },
  } };
  const response = await post('/api/config', { keys: { google: 'fixture-google-key', google_cx: 'fixture-cx' }, enabled: ['google'] }, env);
  const data = await response.json();
  assert.equal(count, 1);
  assert.deepEqual(data.enabled, ['google']);
  assert.equal(stored.keys.google_cx, 'fixture-cx');
  assert.ok(!JSON.stringify(data).includes('fixture-'));
  assert.deepEqual((await (await post('/api/config', { enabled: [] }, env)).json()).enabled, []);
});

test('KV failures cannot reopen setup or wipe provider settings', async () => {
  let writes = 0;
  const settings = { async get() { throw new Error('offline'); }, async put() { writes++; } };
  assert.equal((await post('/api/setup', { key: 'test-key-only' }, { SETTINGS: settings })).status, 503);
  settings.get = async k => k === 'auth' ? null : 'not JSON';
  assert.equal((await post('/api/config', { enabled: ['bing'] }, { ...base, SETTINGS: settings })).status, 503);
  assert.equal(writes, 0);
});

test('env login grants a signed browser session and rotation invalidates it', async () => {
  const res = await post('/api/login', { key: base.TOKEN });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  assert.ok(!cookie.includes(base.TOKEN));
  const init = { headers: { Cookie: cookie } };
  assert.equal((await call('/api/providers', base, init)).status, 200);
  assert.equal((await call('/api/providers', { TOKEN: 'changed' }, init)).status, 401);
  assert.equal((await call('/api/providers', base, { headers: { Cookie: 'cfms_session=%' } })).status, 401);
});

test('a browser query token is removed from the location before rendering the app', async () => {
  const response = await call('/?token=' + base.TOKEN);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/');
  assert.ok(response.headers.get('set-cookie').includes('HttpOnly'));
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
});

test('NDJSON first preview does not wait for the slowest source, and final ordering is stable', { timeout: 3000 }, async t => {
  const slow = deferred();
  t.after(() => slow.resolve());
  t.mock.method(globalThis, 'fetch', async input => {
    if (String(input).includes('bing.com')) { await slow.promise; return bing(); }
    return any();
  });
  const response = await post('/search', { q: 'sample', providers: ['bing','anysearch'], format: 'ndjson' }, { ...base, CACHE_TTL: '0' });
  assert.match(response.headers.get('content-type'), /x-ndjson/);
  const stream = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const preview = JSON.parse((await stream.read()).value);
  assert.equal(preview.type, 'preview');
  assert.equal(preview.results[0].title, 'Any');
  slow.resolve();
  const final = JSON.parse((await stream.read()).value);
  assert.equal(final.type, 'complete');
  assert.deepEqual(final.results.map(r => r.title), ['Bing','Any']);
  assert.equal((await stream.read()).done, true);
});

test('NDJSON validates first, handles one engine or all failures and preserves the ordinary JSON contract', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  const response = await post('/search', { q: '  ', format: 'ndjson' });
  assert.equal(response.status, 400);
  const params = { q: 'nothing', providers: ['bing'] };
  const data = await (await post('/search', { ...params, format: 'ndjson' })).json();
  assert.equal(data.type, 'complete');
  assert.equal(data.errors.length, 1);
  const json = await (await post('/search', params)).json();
  assert.equal(json.type, undefined);
  assert.deepEqual(json.results, []);
});

test('cancelling a streaming response aborts outstanding upstream work', { timeout: 3000 }, async t => {
  const cancelled = deferred();
  t.mock.method(globalThis, 'fetch', (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => { cancelled.resolve(); reject(signal.reason); }, { once: true });
  }));
  const response = await post('/search', { q: 'cancel', providers: ['bing'], format: 'ndjson' });
  await response.body.cancel();
  await cancelled.promise;
});

test('engine cache honours TTL=0, normalizes spaces and isolates count and Google CX', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async input => {
    if (String(input).includes('bing.com')) return bing();
    return Response.json({ items: [{ link: 'https://example.test/google', title: new URL(input).searchParams.get('cx') }] });
  });
  const rt = await loadRuntime({ ENABLED_PROVIDERS: 'bing' });
  await runSearch(rt, { query: ' cache   test ', count: 5 });
  await runSearch(rt, { query: 'cache test', count: 5 });
  await runSearch(rt, { query: 'cache test', count: 10 });
  assert.equal(fetch.mock.callCount(), 2);
  rt.cacheTTL = 0;
  for (let n = 0; n < 2; n++) await runSearch(rt, { query: 'cache test', count: 5 });
  assert.equal(fetch.mock.callCount(), 4);
  for (const cx of ['testA','testA','testB']) {
    const google = await loadRuntime({ GOOGLE_API_KEY: 'test', GOOGLE_CX: cx, ENABLED_PROVIDERS: 'google' });
    assert.equal((await runSearch(google, { query: 'cache test' })).results[0].title, cx);
  }
  assert.equal(fetch.mock.callCount(), 6);
});

test('errors and invalid provider options do not poison cache or break unrelated engines', async t => {
  let count = 0;
  t.mock.method(globalThis, 'fetch', async () => ++count === 1 ? new Response('', { status: 429 }) : bing());
  const rt = await loadRuntime({ ENABLED_PROVIDERS: 'bing,anysearch', OPTIONS_JSON: JSON.stringify({ anysearch: { zone: 'invalid' } }) });
  assert.equal((await runSearch(rt, { query: 'retry' })).errors.length, 2);
  const result = await runSearch(rt, { query: 'retry' });
  assert.equal(result.number_of_results, 1);
  assert.equal(result.errors[0].provider, 'anysearch');
});

test('deduplication retains every source of a capped result', async t => {
  t.mock.method(globalThis, 'fetch', async u => String(u).includes('bing.com') ? bing('First','https://example.test/a/#top') : any());
  const rt = await loadRuntime({ ENABLED_PROVIDERS: 'bing,anysearch', CACHE_TTL: '0', MAX_RESULTS: '1' });
  const result = await runSearch(rt, { query: 'cap' });
  assert.equal(result.results.length, 1);
  assert.deepEqual(result.results[0].sources, ['bing','anysearch']);
});

test('all UI assets ship locally, guest HTML is small and signed bootstrap is masked', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json',import.meta.url)));
  assert.equal(pkg.version, VERSION);
  const guest = await (await call('/')).text();
  assert.ok(Buffer.byteLength(guest) < 4000);
  assert.ok(!guest.includes('id="boot"'));
  const home = await call('/', { ...base, BOCHA_KEY: 'private-fixture-key' }, { headers });
  assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const app = await home.text();
  assert.ok(!app.includes('private-fixture-key'));
  assert.ok(!app.includes(base.TOKEN));
  for (const name of ['app.js','shell.js','style.css','icons.svg','mark.svg','horizon.webp','pass.webp','narrow.webp']) {
    const bytes = await readFile(new URL('../public/' + name, import.meta.url));
    assert.ok(bytes.length > 10 && bytes.length < 110000, name);
    assert.ok((guest + app).includes('/' + name), name);
  }
});
