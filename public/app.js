const $ = (id) => document.getElementById(id);
const boot = JSON.parse($('boot').textContent);
const state = {
  providers: boot.providers, selected: new Set(boot.enabled),
  token: '', adminToken: '', request: null, saving: false, dirty: false,
};
const node = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};
const icon = (name) => {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  use.setAttribute('href', '/icons.svg#' + name);
  svg.append(use);
  return svg;
};
function button(cls, text, action) {
  const el = node('button', cls, text);
  el.type = 'button';
  el.onclick = action;
  return el;
}
function link(text, href) {
  const el = node('a', '', text);
  if (/^https?:\/\//i.test(href)) el.href = href;
  el.target = '_blank';
  el.rel = 'noopener noreferrer';
  el.append(icon('up'));
  return el;
}
let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3200);
}
function headers(admin = false) {
  const token = (admin && state.adminToken) || state.token;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) };
}
async function api(path, body) {
  const res = await fetch(path, { method: body ? 'POST' : 'GET', headers: headers(true), body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || data.error || '请求失败');
  return data;
}

// Navigation: defer the 25 editing forms until they are actually needed.
const tabs = document.querySelectorAll('nav button');
function showTab(name) {
  tabs.forEach((tab) => {
    const current = tab.dataset.tab === name;
    if (current) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
    $('tab-' + tab.dataset.tab).hidden = !current;
  });
  if (name === 'providers' && !$('providerRows').childElementCount) renderProviders();
  if (name === 'settings') $('mcpSnippet').textContent = snippet(false);
  window.scrollTo(0, 0);
}
tabs.forEach((tab) => { tab.onclick = () => showTab(tab.dataset.tab); });
$('manage').onclick = () => showTab('providers');
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.request && !$('tab-search').hidden) state.request.abort();
  if (e.key !== '/' || e.ctrlKey || e.altKey || e.metaKey || e.target.matches('input, textarea, select')) return;
  e.preventDefault();
  showTab('search');
  $('q').select();
});

function label(id) { return state.providers.find(p => p.id === id)?.label || id; }
function updateCount() { $('selectedCount').textContent = `已选 ${state.selected.size} 个源`; }
function renderChips() {
  const chips = state.providers.filter(p => p.available).sort((a, b) => Number(b.enabled) - Number(a.enabled)).map(p => {
    const chip = button('chip', p.label, () => {
      if (state.selected.has(p.id)) state.selected.delete(p.id);
      else state.selected.add(p.id);
      chip.setAttribute('aria-pressed', String(state.selected.has(p.id)));
      updateCount();
    });
    chip.title = p.description;
    chip.setAttribute('aria-pressed', String(state.selected.has(p.id)));
    chip.prepend(icon('check'));
    return chip;
  });
  $('chips').replaceChildren(...chips);
  updateCount();
}
function defaults() {
  state.selected = new Set(state.providers.filter(p => p.enabled).map(p => p.id));
  renderChips();
}
$('defaultSources').onclick = defaults;
renderChips();

const topics = [
  ['chip', '科技', ['AI 智能体最新进展', '开源大模型有哪些新突破', '边缘计算的应用场景', '如何搭建个人知识库']],
  ['mountain', '旅行', ['适合徒步的山间小径', '江南古镇周末路线', '哪里可以看到极光', '海边观星的最佳季节']],
  ['book', '人文', ['宋代山水画的留白', '中国古建筑的斗拱', '古诗词里的四季', '丝绸之路上的城市']],
];
let turn = 0;
function suggestions() {
  $('suggestions').replaceChildren(...topics.map(([symbol, title, queries]) => {
    const query = queries[turn % queries.length];
    const el = button('suggestion', '', () => searchFor(query));
    const titleEl = node('strong', '', title);
    titleEl.prepend(icon(symbol));
    titleEl.append(icon('up'));
    el.append(titleEl, node('span', '', query));
    return el;
  }));
  turn++;
}
$('shuffle').onclick = suggestions;
suggestions();
// Search history is tab-scoped, never persisted to an account or sent on page load.
let recent = [];
try {
  const items = JSON.parse(sessionStorage.getItem('magpie-recent'));
  if (Array.isArray(items)) recent = items.filter(s => typeof s === 'string').slice(0, 6);
} catch {}
function renderRecent() {
  $('recent').hidden = !recent.length;
  $('history').replaceChildren(...recent.map(query => button('', query, () => searchFor(query))));
  try { sessionStorage.setItem('magpie-recent', JSON.stringify(recent)); } catch {}
}
$('clearRecent').onclick = () => { recent = []; renderRecent(); };
renderRecent();
function searchFor(query) {
  $('q').value = query;
  $('searchForm').requestSubmit();
}
function summary(title, detail, busy) {
  const row = node('div', 'summary');
  if (busy) row.append(node('i', 'spinner'));
  row.append(node('strong', '', title), node('span', '', detail));
  row.append(button('text-btn', busy ? '停止搜索' : '返回首页', () => {
    if (busy) state.request?.abort();
    else {
      $('tab-search').classList.remove('has-results');
      $('explore').hidden = false;
      $('results').replaceChildren();
      $('status').replaceChildren();
      $('q').select();
    }
  }));
  $('status').replaceChildren(row);
}
// Strip repeated Markdown headings and link markup in previews, not API data.
function snippetText(item) {
  const cleaned = item.description
    .replace(/^#{1,6}\s*[^\n]*\n+/, '')
    .replace(/^\s*(?:\*\*)?URL:(?:\*\*)?\s*https?:\/\/\S+\s*/i, '')
    .replace(/\[([^\]\n]{1,250})\]\(https?:\/\/[^\s)]{1,8192}\)/gi, '$1')
    .replace(/\*\*([^*\n]{1,300})\*\*/g, '$1').trim();
  return cleaned || item.description;
}
function renderResults(results) {
  const list = node('div', 'panel');
  for (const item of results) {
    const card = node('article', 'result');
    const origin = node('div', 'origin');
    origin.append(node('span', '', item.url));
    const badges = node('div', 'badges');
    for (const source of item.sources) badges.append(node('span', 'tag', label(source)));
    if (item.age) badges.append(node('span', '', item.age.replace(/^(\d{4}-\d\d-\d\d)T\d\d:.*/, '$1')));
    origin.append(badges);
    const title = node('h3');
    title.append(link(item.title || item.url, item.url));
    card.append(origin, title);
    if (item.description) {
      const description = node('p', '', snippetText(item));
      card.append(description);
      if (description.textContent.length > 270) {
        description.className = 'collapsed';
        const expand = button('text-btn', '展开摘要', () => {
          const collapsed = description.classList.toggle('collapsed');
          expand.textContent = collapsed ? '展开摘要' : '收起摘要';
          expand.setAttribute('aria-expanded', String(!collapsed));
        });
        expand.setAttribute('aria-expanded', 'false');
        card.append(expand);
      }
    }
    list.append(card);
  }
  if (!results.length) list.append(node('div', 'blank', '没有找到结果，请更换关键词或搜索源。'));
  $('results').replaceChildren(list);
}
function renderComplete(data) {
  const ok = data.providers.filter(p => p.ok).length;
  summary(`${data.number_of_results} 条结果`, `${data.took_ms} ms · ${ok}/${data.providers.length} 个源响应`, false);
  if (data.errors.length) {
    const errors = node('details');
    errors.append(node('summary', '', `${data.errors.length} 个搜索源未正常返回`));
    for (const e of data.errors) errors.append(node('div', '', label(e.provider) + '：' + e.message));
    $('status').append(errors);
  }
  renderResults(data.results);
}
async function readResults(res, signal) {
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(res.status === 401 ? '请重新登录' : data.message || `请求失败 (${res.status})`);
  }
  if (!res.headers.get('content-type')?.includes('ndjson')) return res.json();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split('\n');
      pending = done ? '' : lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const data = JSON.parse(line);
        if (data.type === 'error') throw new Error(data.message);
        if (data.type === 'complete') return data;
        if (data.type === 'preview') {
          summary('已找到首批结果', '正在合并其他来源…', true);
          renderResults(data.results);
        }
      }
      if (done) throw new Error('连接中断，请重试');
    }
  } finally { reader.releaseLock(); }
}
$('searchForm').onsubmit = async (event) => {
  event.preventDefault();
  const q = $('q').value.trim();
  if (!q) return $('q').focus();
  if (!state.selected.size) return toast('请至少选择一个搜索源');
  state.request?.abort();
  const controller = state.request = new AbortController();
  $('tab-search').classList.add('has-results');
  $('explore').hidden = true;
  $('results').replaceChildren();
  summary('搜索中', `正在查询 ${state.selected.size} 个源…`, true);
  $('q').blur();
  window.scrollTo(0, 0);
  try {
    const response = await fetch('/search', {
      method: 'POST', headers: headers(), signal: controller.signal,
      body: JSON.stringify({ q, count: $('count').value, providers: [...state.selected], format: 'ndjson' }),
    });
    const data = await readResults(response, controller.signal);
    controller.signal.throwIfAborted();
    renderComplete(data);
    recent = [q, ...recent.filter(item => item !== q)].slice(0, 6);
    renderRecent();
  } catch (error) {
    if (state.request === controller) summary(controller.signal.aborted ? '已停止搜索' : '搜索失败', controller.signal.aborted ? '' : error.message, false);
  } finally {
    if (state.request === controller) state.request = null;
  }
};

// Provider management. All labels and remote data go through textContent.
function keyInput(id, placeholder, label) {
  const input = node('input');
  input.type = 'password';
  input.autocomplete = 'off';
  input.dataset.key = id;
  input.placeholder = placeholder;
  input.setAttribute('aria-label', label);
  return input;
}
function keyEditor(p) {
  const details = node('details');
  const kind = p.storedKeys ? `${p.keyCount} 个 Key` : p.keyCount ? '环境变量' : '添加 Key';
  details.append(node('summary', '', kind));
  const group = node('div', 'provider-keys');
  p.keyHints.forEach((hint, index) => {
    const tag = node('span', 'tag', `Key ${index + 1} ${hint}`);
    if (p.storedKeys) {
      const remove = button('', '', () => changeKeys({ removeKeys: { [p.id]: index } }, `删除 ${p.label} 的第 ${index + 1} 个 Key？`));
      remove.setAttribute('aria-label', `删除 ${p.label} Key ${index + 1}`);
      remove.append(icon('close'));
      tag.append(remove);
    }
    group.append(tag);
  });
  group.append(keyInput(p.id, p.keyCount ? '添加新 Key' : '粘贴 API Key', p.label + ' API Key'));
  if (p.id === 'google') {
    group.append(keyInput('google_cx', p.hasCx ? '替换已配置的 CX' : 'Google CX（必填）', 'Google CX'));
  }
  if (p.keysURL) group.append(link('获取 Key', p.keysURL));
  if (p.storedKeys || p.storedCx) {
    const clear = button('text-btn', '清除全部', () => changeKeys({ keys: { [p.id]: '', ...(p.id === 'google' ? { google_cx: '' } : {}) } }, `清除 ${p.label} 保存的全部 Key？`));
    clear.dataset.clear = p.id;
    group.append(clear);
  }
  details.append(group);
  return details;
}
function renderProviders() {
  const rows = state.providers.map(p => {
    const row = node('article', 'provider');
    row.dataset.id = p.id;
    const head = node('div', 'provider-head');
    const name = node('h3', '', p.label);
    if (p.envKey) name.append(node('small', '', p.envKey));
    const info = node('div');
    info.append(name, node('p', 'muted', p.description));
    const toggle = node('input', 'toggle');
    toggle.type = 'checkbox';
    toggle.checked = p.enabled;
    toggle.dataset.enable = p.id;
    toggle.setAttribute('aria-label', '启用 ' + p.label);
    const badge = node('span', p.available ? 'tag' : 'muted', p.configured ? '已配置' : p.available ? '免 Key' : '待配置');
    head.append(info, badge, toggle);
    row.append(head);
    if (p.envKey) row.append(keyEditor(p));
    toggle.onchange = () => {
      if (toggle.checked && !p.available) row.querySelector('details').open = true;
    };
    return row;
  });
  const empty = node('p', 'blank', '没有匹配的搜索源');
  empty.id = 'noMatch';
  $('providerRows').replaceChildren(...rows, empty);
  state.dirty = false;
  filterProviders();
}
function filterProviders() {
  const query = $('filter').value.trim().toLowerCase();
  const scope = $('scope').value;
  let count = 0;
  document.querySelectorAll('.provider').forEach((row, i) => {
    const p = state.providers[i];
    const match = `${p.id} ${p.label} ${p.description} ${p.envKey}`.toLowerCase().includes(query);
    const enabled = row.querySelector('.toggle').checked;
    if (enabled) count++;
    row.hidden = !match || !(scope === 'all' || (scope === 'locked' ? !p.available : scope === 'enabled' ? enabled : p.available));
  });
  $('noMatch').hidden = Boolean(document.querySelector('.provider:not([hidden])'));
  $('sourceSummary').textContent = `已选 ${count} / ${state.providers.length}`;
}
$('filter').oninput = $('scope').onchange = filterProviders;
$('providerRows').oninput = () => { state.dirty = true; filterProviders(); };
const canDiscard = () => !state.dirty || confirm('放弃尚未保存的修改？');
async function syncProviders(payload) {
  if (state.saving) return;
  state.saving = true;
  $('saveConfig').disabled = true;
  $('providerRows').inert = true;
  try {
    const data = await api(payload ? '/api/config' : '/api/providers', payload);
    state.providers = data.providers;
    defaults();
    renderProviders();
    toast(payload ? '搜索源配置已保存' : '已刷新搜索源');
  } catch (e) { toast(e.message); }
  finally {
    state.saving = false;
    $('saveConfig').disabled = false;
    $('providerRows').inert = false;
  }
}
function changeKeys(payload, prompt) {
  if (state.dirty) return toast('请先保存当前修改，再删除 Key');
  if (confirm(prompt)) syncProviders(payload);
}
$('saveConfig').onclick = () => {
  const keys = {};
  document.querySelectorAll('[data-key]').forEach(input => {
    if (input.value.trim()) keys[input.dataset.key] = input.value.trim();
  });
  const enabled = [...document.querySelectorAll('[data-enable]:checked')].map(el => el.dataset.enable);
  const missing = state.providers.find(p => enabled.includes(p.id) && ((!p.available && !p.keyCount && !keys[p.id]) || (p.id === 'google' && !p.hasCx && !keys.google_cx)));
  if (missing) return toast('请先配置 ' + missing.label + ' 所需的凭据');
  syncProviders({ keys, enabled });
};
$('resetEnabled').onclick = () => { if (canDiscard()) syncProviders({ enabled: null }); };
$('refreshProviders').onclick = () => { if (canDiscard()) syncProviders(); };

function snippet(withToken) {
  const config = { type: 'http', url: location.origin + '/mcp', headers: { Authorization: 'Bearer ' + (withToken && state.token || '<TOKEN>') } };
  return JSON.stringify({ mcpServers: { 'cf-magpie-search': config } }, null, 2);
}
$('saveTokens').onclick = () => {
  state.token = $('tokenInput').value.trim();
  state.adminToken = $('adminTokenInput').value.trim();
  toast('仅在当前页面使用，刷新后清除');
};
$('copyMcp').onclick = async () => {
  try {
    await navigator.clipboard.writeText(snippet(true));
    toast(state.token ? '已复制含令牌的 MCP 配置' : '已复制配置，请替换 <TOKEN>');
  } catch { toast('请手动复制下方配置'); }
};
if ($('changeKeyForm')) $('changeKeyForm').onsubmit = async (e) => {
  e.preventDefault();
  const currentKey = $('currentKeyInput').value;
  const newKey = $('newKeyInput').value;
  if (newKey.length < 8) return toast('新密钥至少需要 8 个字符');
  $('changeKeyBtn').disabled = true;
  try {
    await api('/api/auth/key', { currentKey, newKey });
    $('changeKeyForm').reset();
    toast('访问密钥已更新');
  } catch (e) { toast(e.message); }
  finally { $('changeKeyBtn').disabled = false; }
};
$('logoutBtn').onclick = async () => {
  if (!canDiscard()) return;
  try {
    await api('/api/logout', {});
    try {
      sessionStorage.removeItem('magpie-recent');
      localStorage.removeItem('cfs_token');
      localStorage.removeItem('cfs_admin_token');
    } catch {}
    location.replace('/');
  } catch (e) { toast(e.message); }
};
