// Only the signed-in HTML contains runtime data. Styles, artwork and browser
// code are public immutable-by-version assets, served without invoking JS.
import { describeRuntime, VERSION } from "./config.js";

const asset = (path) => `/${path}?v=${VERSION}`;
const icon = (name) => `<svg aria-hidden="true" class="icon"><use href="/icons.svg#${name}"></use></svg>`;
const github = "https://github.com/wensa999/cf-magpie-search";

function layout(title, main, boot = null) {
  const app = Boolean(boot);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="robots" content="noindex,nofollow">
  <title>${title} · Magpie CF Search</title>
  <link rel="icon" href="/mark.svg" type="image/svg+xml">
  ${app ? `<link rel="preload" as="image" href="/horizon.webp" media="(min-width: 661px)">
  <link rel="preload" as="image" href="/narrow.webp" media="(max-width: 660px)">` : `<link rel="preload" as="image" href="/pass.webp">`}
  <link rel="stylesheet" href="${asset("style.css")}">
  <script defer src="${asset("shell.js")}"></script>
  ${app ? `<script defer src="${asset("app.js")}"></script>` : ""}
</head>
<body class="${app ? "app" : "gate"}">
  <header class="top">
    <a class="brand" href="/" aria-label="Magpie CF Search 首页"><img src="/mark.svg" width="36" height="36" alt="">Magpie <span>CF Search</span></a>
    ${app ? `<nav aria-label="主导航">
      <button data-tab="search" aria-current="page">${icon("search")}搜索</button>
      <button data-tab="providers">${icon("layers")}搜索源</button>
      <button data-tab="settings">${icon("settings")}设置 / MCP</button>
    </nav>` : ""}
    <div class="tools">
      <a class="icon-btn" href="${github}" target="_blank" rel="noopener noreferrer" title="GitHub 源码" aria-label="GitHub 源码">${icon("github")}</a>
      <button class="icon-btn" id="theme" aria-label="切换明暗主题" title="切换明暗主题">${icon("moon")}${icon("sun")}</button>
    </div>
  </header>
  ${main}
  <footer><span>${icon("cloud")}Cloudflare Workers</span><span>Magpie CF Search <b>v${VERSION}</b></span></footer>
  ${app ? `<script type="application/json" id="boot">${JSON.stringify(boot).replace(/</g, "\\u003c")}</script>` : ""}
</body>
</html>`;
}

function secretField(id, label, placeholder, autocomplete = "off", disabled = false) {
  return `<div class="field"><label for="${id}">${label}</label>
    <div class="secret">${icon("key")}<input id="${id}" type="password" placeholder="${placeholder}" autocomplete="${autocomplete}" ${disabled ? "disabled" : ""} required>
    <button type="button" class="icon-btn" data-reveal="${id}" aria-label="显示${label}" title="显示或隐藏密钥">${icon("eye")}</button></div></div>`;
}

function gate(setup, kv, mode) {
  const disabled = setup && !kv;
  return layout(setup ? "首次设置访问密钥" : "输入访问密钥", `<main class="entry">
    <div class="folio">
      <aside class="illustration" aria-hidden="true"><span>山海可寻</span><i class="seal">鹊</i></aside>
      <div class="entry-body">
        <div class="kicker"><i></i> MAGPIE SEARCH</div>
        <h1>${setup ? "设置访问密钥" : "欢迎回来"}</h1>
        <p>${setup ? "首次访问，请设置一个至少 8 位的密钥。" : "输入访问密钥，进入聚合搜索。"}</p>
        <form id="${setup ? "setup" : "login"}Form" method="post" action="/api/${setup ? "setup" : "login"}">
          ${secretField("key", "访问密钥", setup ? "至少 8 个字符" : "请输入访问密钥", setup ? "new-password" : "current-password", disabled)}
          ${setup ? secretField("key2", "确认密钥", "再次输入访问密钥", "new-password", disabled) : ""}
          <button class="primary" type="submit" ${disabled ? "disabled" : ""}>${setup ? "设置并进入" : "进入搜索"} ${icon("arrow")}</button>
          <div class="error" id="msg" role="alert"></div>
        </form>
        <div class="note">${icon("shield")}<span>${disabled ? "当前还没有绑定 SETTINGS，请先配置 Cloudflare KV。" : setup ? "密钥以哈希形式保存在 KV 中。请妥善保管，用于网页、API 和 MCP 访问。" : mode === "env" ? "使用环境变量 TOKEN 或 ADMIN_TOKEN 登录。" : "登录后，本浏览器 30 天内免输密钥。"}</span></div>
        <noscript>请开启 JavaScript 后使用搜索。</noscript>
      </div>
    </div>
  </main>`);
}

export function renderSetupPage({ kv = true } = {}) { return gate(true, kv); }
export function renderLoginPage({ mode = "kv" } = {}) { return gate(false, true, mode); }

function searchPane(boot) {
  return `<section id="tab-search">
    <div class="landscape" aria-hidden="true"></div>
    <div class="search-wrap">
      <div class="headline">
        <h1>聚合搜索<i class="seal" aria-hidden="true">鹊</i></h1>
        <p>多源检索，自动去重</p>
      </div>
      <div class="search-card">
        <form id="searchForm" role="search" method="post" action="/search">
          <div class="query">${icon("search")}<input id="q" name="q" type="search" aria-label="搜索关键词" placeholder="输入关键词，搜索全网…" autocomplete="off" required enterkeyhint="search"><kbd>/</kbd></div>
          <label class="limit"><select id="count" aria-label="每个搜索源的结果数">${[...new Set([5, 10, 15, 20, boot.count])].sort((a,b) => a-b).map(n => `<option value="${n}" ${n === boot.count ? "selected" : ""}>${n} 条 / 源</option>`).join("")}</select>${icon("down")}</label>
          <button type="submit" class="primary" id="searchBtn">搜索 ${icon("arrow")}</button>
        </form>
        <div class="source-bar"><span id="selectedCount"></span><div id="chips" aria-label="选择本次搜索源"></div>
          <button class="text-btn" id="defaultSources" title="恢复默认搜索源">默认</button>
        </div>
      </div>
      <div id="status" role="status"></div>
      <div id="results"></div>
      <div id="explore">
        <div class="section-label"><h2>${icon("compass")}探索灵感</h2><button id="shuffle" class="text-btn">${icon("reload")}换一组</button></div>
        <div id="suggestions"></div>
        <div id="recent" hidden>
          <div class="section-label"><h2>${icon("history")}最近搜索</h2><button id="clearRecent" class="text-btn">清空</button></div>
          <div id="history"></div>
        </div>
      </div>
    </div>
  </section>`;
}

function providerPane(boot) {
  return `<section class="workspace" id="tab-providers" hidden>
    <div class="bar"><h1>搜索源</h1><button id="refreshProviders" class="outline">${icon("reload")}刷新</button></div>
    <p class="muted">共 ${boot.providers.length} 个搜索源。${boot.kv ? "配置保存在 Cloudflare KV。" : "未绑定 KV，修改只在当前实例内生效。"}多个 Key 按顺序切换。</p>
    <div class="bar filterbar">
      <div class="query">${icon("search")}<input type="search" id="filter" placeholder="筛选搜索源" aria-label="筛选搜索源"></div>
      <select id="scope" aria-label="按状态筛选"><option value="all">全部状态</option><option value="enabled">已启用</option><option value="available">可用</option><option value="locked">待配置</option></select>
    </div>
    <div class="panel" id="providerRows"></div>
    <div class="bar savebar"><span class="muted" id="sourceSummary"></span><button class="outline" id="resetEnabled">恢复默认</button><button class="primary" id="saveConfig">保存配置</button></div>
  </section>`;
}

function settingsPane(boot) {
  return `<section class="workspace" id="tab-settings" hidden>
    <h1>设置 / MCP</h1>
    <div class="panel settings-panel">
      <div class="bar"><h2>${icon("shield")}访问密钥</h2><button class="outline" id="logoutBtn">退出登录</button></div>
      <p class="muted">${boot.mode === "env" ? "使用环境变量登录。" : "更换访问密钥后，其他浏览器需要重新登录。"}${boot.kv ? "" : "更换密钥需要先绑定 SETTINGS。"}</p>
      ${boot.kv ? `<form class="bar" id="changeKeyForm" method="post">
        ${secretField("currentKeyInput", "当前密钥", "输入当前访问密钥", "current-password")}
        ${secretField("newKeyInput", "新密钥", "至少 8 个字符", "new-password")}
        <button class="primary" id="changeKeyBtn">修改密钥</button>
      </form>` : ""}
    </div>
    <div class="panel settings-panel">
      <div class="bar"><h2>${icon("layers")}MCP 接入</h2><button class="outline" id="copyMcp">${icon("copy")}复制配置</button></div>
      <p class="muted">将以下配置添加到支持 Streamable HTTP 的客户端，用你的访问密钥替换 &lt;TOKEN&gt;。</p>
      <pre id="mcpSnippet"></pre>
      <details><summary>调试用 API 令牌</summary>
        <p class="muted">默认使用登录会话。可临时填写令牌用于请求与复制 MCP 配置，刷新页面后清除。</p>
        <div class="bar">
          ${secretField("tokenInput", "API Token", "可选")}
          ${secretField("adminTokenInput", "Admin Token", "可选")}
          <button class="outline" id="saveTokens">应用令牌</button>
        </div>
      </details>
    </div>
    <div class="panel settings-panel"><h2>${icon("key")}搜索源与 API Key</h2><p class="muted">在搜索源页面管理默认启用项和每个源的 Key。</p><button class="outline" id="manage">管理搜索源 ${icon("arrow")}</button></div>
  </section>`;
}

export function renderHome(runtime, { authMode = "kv" } = {}) {
  const boot = {
    mode: authMode, kv: Boolean(runtime.env?.SETTINGS?.get), count: runtime.count,
    providers: describeRuntime(runtime), enabled: runtime.enabled,
  };
  return layout("聚合搜索", `<main>${searchPane(boot)}${providerPane(boot)}${settingsPane(boot)}</main>
    <div id="toast" role="status" hidden></div>`, boot);
}
