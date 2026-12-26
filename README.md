# cf-magpie-search

**Cloudflare Workers 上的聚合搜索服务 + MCP 端点。** 把 [Yrobot/cloudflare-search](https://github.com/Yrobot/cloudflare-search) 的「免 Key 抓取引擎 + 一键部署」和 [guotree/magpie-websearch](https://github.com/guotree/magpie-websearch) 的「21 个搜索 API 供应商适配层」合到一个 Worker 里：**25 个搜索源、一个 `/search` API、一个 `/mcp` MCP 端点、一个内置 Web 管理界面**。

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/wensa999/cf-magpie-search) · [部署指南](#部署) · [API](#api) · [MCP 集成](#mcp-集成) · [GPL-3.0](LICENSE)

![Magpie CF Search 搜索首页](docs/search.webp)

**v1.1.0** · 水墨山景、手机适配、明暗主题。按 `/` 聚焦搜索，`Esc` 停止。网页先展示最先到达的结果，最后按搜索源顺序交错合并；默认 JSON 与 MCP 仍然返回完整结果。最近 6 次搜索只保存在当前标签页，可随时清空，退出登录会移除记录。

<details><summary>查看登录页</summary>

![访问密钥登录](docs/login.webp)

</details>

---

## 特性

- 🔍 **25 个搜索源聚合**：4 个抓取引擎（Bing、DuckDuckGo、Brave、Google Custom Search）+ 21 个 magpie-websearch 供应商（AnySearch、Bocha、Jina、Kagi、Keenable、Linkup、Metaso、Moonshot、Moonshot CN、Ollama、Parallel、Perplexity、Querit、SerpApi、Serper、StepFun、TinyFish、Z.ai、Z.ai Coding Plan、Zhipu、Zhipu Coding Plan）。
- 🆓 **开箱即用**：不填任何 Key 也能搜——默认启用 Bing + 4 个可匿名访问的 API（AnySearch / Keenable / Parallel / TinyFish）。
- 🧩 **MCP (Model Context Protocol)**：`POST /mcp` Streamable HTTP 无状态端点，直接接入 Claude Code、Codex、OpenClaw、OpenCode、Magpie 等 AI 工具。
- ⚡ **并行 + 轮询合并 + URL 去重**：所有源同时请求，按轮询（round-robin）交错合并结果，重复 URL 合并 `sources`，单个源失败/超时不影响整体。
- 🗂️ **Web 管理界面**：搜索、筛选并管理搜索源、追加/清除 Key、切换默认启用项、一键复制 MCP 配置。
- 🗝️ **多 Key 故障转移**：同一个搜索源可配置多个 API Key，遇到 401/402/403/429 自动换下一个；缓存按 Key 隔离。
- 🔑 **两种配置方式**：`wrangler.toml` / Dashboard 环境变量；或绑定一个 KV 命名空间 `SETTINGS`，在网页里改 Key 与开关（持久化）。
- 🔐 **首次访问设置访问密钥**：第一次打开 `/` 设置密钥（PBKDF2-SHA256 哈希存 KV），之后页面用 HttpOnly 签名 Cookie、API/MCP 用 `Authorization: Bearer <key>` / `X-API-Key` / `?token=`，未授权一律 401。
- 🛡️ **可选环境变量 Token**：`TOKEN` / `ADMIN_TOKEN` 作为应急/兼容令牌继续有效（也可完全替代 KV 密钥模式）。
- ⚡ **无运行时依赖、无需前端构建**：纯 ESM，CSS、浏览器 JS、SVG 与 WebP 由 Workers Static Assets 直接分发；动态响应 `private, no-store`。
- 🔁 **兼容 cloudflare-search**：`/search` 保留 `query / number_of_results / enabled_engines / unresponsive_engines / results[].engine` 字段，原来的调用方可以无缝切换。

## 目录结构

```
cf-magpie-search/
├─ wrangler.toml            # Worker 配置（一键部署读取）
├─ package.json
├─ public/                  # 静态资源、缓存策略 _headers、网页脚本与插画
├─ docs/                    # 界面截图
├─ src/
│  ├─ index.js              # 路由：/ /search /mcp /api/* /health
│  ├─ auth.js               # 访问密钥哈希、签名 Cookie、鉴权
│  ├─ config.js             # 25 个搜索源注册表 + 运行时配置解析
│  ├─ search.js             # 并行搜索、轮询合并、URL 去重、Markdown 输出
│  ├─ core.js               # 超时/大小限制/安全 URL/缓存等公共工具
│  ├─ engines/index.js      # Bing / DuckDuckGo / Brave / Google 抓取引擎
│  ├─ providers/            # 21 个 magpie-websearch 供应商适配器
│  ├─ mcp/server.js         # MCP 服务端（initialize/tools/list/tools/call）
│  ├─ mcp/client.js         # MCP 客户端（Parallel/TinyFish 无状态、Zhipu Coding 会话）
│  ├─ ui.js                 # 内置 Web 界面
│  └─ utils/                # HTML 实体解码、Brave JS 字面量安全解析器
└─ test/                    # 单元、契约、流式、KV 和缓存测试 + 实时冒烟脚本
```

## 搜索源一览

| ID | 名称 | 类型 | Key 环境变量 | Key | 默认启用 |
|---|---|---|---|---|---|
| `bing` | Bing | 抓取 | — | 可选 | ✅ |
| `duckduckgo` | DuckDuckGo | 抓取 | — | 可选 | ❌（CF 出口常超时） |
| `brave` | Brave | 抓取 | — | 可选 | ❌（易 429） |
| `google` | Google Custom Search | API | `GOOGLE_API_KEY` + `GOOGLE_CX` | 必填 | 配置后自动 |
| `anysearch` | AnySearch | API | `ANYSEARCH_KEY` | 可选 | ✅ |
| `keenable` | Keenable | API | `KEENABLE_KEY` | 可选 | ✅ |
| `parallel` | Parallel | API | `PARALLEL_KEY` | 可选 | ✅ |
| `tinyfish` | TinyFish | API | `TINYFISH_KEY` | 可选 | ✅ |
| `bocha` | Bocha 博查 | API | `BOCHA_KEY` | 必填 | 配置后自动 |
| `jina` | Jina | API | `JINA_KEY` | 必填 | 配置后自动 |
| `kagi` | Kagi | API | `KAGI_KEY` | 必填 | 配置后自动 |
| `linkup` | Linkup | API | `LINKUP_KEY` | 必填 | 配置后自动 |
| `metaso` | Metaso 秘塔 | API | `METASO_KEY` | 必填 | 配置后自动 |
| `moonshot` | Moonshot (国际站) | API | `MOONSHOT_KEY` | 必填 | 配置后自动 |
| `moonshot-cn` | Moonshot CN | API | `MOONSHOT_CN_KEY` | 必填 | 配置后自动 |
| `ollama` | Ollama | API | `OLLAMA_KEY` | 必填 | 配置后自动 |
| `perplexity` | Perplexity | API | `PERPLEXITY_KEY` | 必填 | 配置后自动 |
| `querit` | Querit | API | `QUERIT_KEY` | 必填 | 配置后自动 |
| `serpapi` | SerpApi | API | `SERPAPI_KEY` | 必填 | 配置后自动 |
| `serper` | Serper | API | `SERPER_KEY` | 必填 | 配置后自动 |
| `stepfun` | StepFun 阶跃 | API | `STEPFUN_KEY` | 必填 | 配置后自动 |
| `zai` | Z.ai | API | `ZAI_KEY` | 必填 | 配置后自动 |
| `zai-coding` | Z.ai Coding Plan | MCP | `ZAI_CODING_KEY` | 必填 | 配置后自动 |
| `zhipu` | Zhipu 智谱 | API | `ZHIPU_KEY` | 必填 | 配置后自动 |
| `zhipu-coding` | Zhipu Coding Plan | MCP | `ZHIPU_CODING_KEY` | 必填 | 配置后自动 |

**启用规则**：未设置 `ENABLED_PROVIDERS` 时，默认启用的源 + 所有已配置 Key 的源自动启用；`ENABLED_PROVIDERS` 显式指定后只启用列表内的源；`DISABLED_PROVIDERS` 可排除任意源。无 Key 的必填源不会启用（不会产生无意义的报错）。

> 实测（Cloudflare Workers 出口）：Bing、AnySearch、Keenable、Parallel、TinyFish 可正常返回；DuckDuckGo HTML 端点常超时，Brave 直接 429，因此两者默认关闭，可用 `ENABLED_PROVIDERS=bing,duckduckgo,brave` 自行开启。

## 部署

### 方式一：一键部署（推荐）

1. 点击顶部 **Deploy to Cloudflare Workers**，登录 Cloudflare，按提示关联仓库和 `SETTINGS` KV。
2. 首次部署后立即打开自己的 `https://cf-magpie-search.<你的子域>.workers.dev` 设置访问密钥。首位成功提交设置的人会取得管理权限。亦可在部署前通过 Cloudflare Secrets 配置 `TOKEN`。
3. 在「搜索源」中管理供应商，在「设置 / MCP」中复制客户端配置。

> 也可以在 Cloudflare Dashboard → Workers & Pages → Create → Import a repository 导入本仓库，构建命令留空，部署命令 `wrangler deploy`。

### 方式二：Wrangler CLI

```bash
git clone https://github.com/wensa999/cf-magpie-search.git
cd cf-magpie-search
npx wrangler@4.177.0 login
npm run check
npm run deploy
```

使用 Node.js 24。仓库的 `wrangler.toml` 只声明 `SETTINGS`，未绑定作者账号。首次部署由 Wrangler 按提示创建资源；若要使用已有 KV，复制为 `wrangler.prod.toml`，在 `[[kv_namespaces]]` 下指定 `id`，用 `npx wrangler@4.177.0 deploy -c wrangler.prod.toml` 部署。不要提交生产配置、Cookie 或密钥。`public/` 需与 Worker 一起部署。

### 部署后自检

```bash
curl https://cf-magpie-search.YOUR_SUBDOMAIN.workers.dev/health
# 浏览器打开 https://cf-magpie-search.YOUR_SUBDOMAIN.workers.dev/ → 首次设置访问密钥
curl -H "Authorization: Bearer <你的访问密钥>" \
  "https://cf-magpie-search.YOUR_SUBDOMAIN.workers.dev/search?q=cloudflare+workers&count=5"
```

### 访问密钥（首次访问设置）

1. 部署完成后用浏览器打开 `https://<worker>/`：
   - **未设置密钥** → 显示「首次设置访问密钥」页面，输入至少 8 位的密钥并确认。
   - 设置成功后写入 KV `SETTINGS` 的 `auth` 记录（只存 PBKDF2-SHA256 哈希 + 盐，不存明文），并种下 `cfms_session` HttpOnly/Secure/SameSite=Lax Cookie（30 天有效）。
   - **已设置密钥** → 显示登录页，输入第一次设置的密钥才能进入。
2. 之后所有入口都要密钥：
   - 浏览器：登录 Cookie（在「设置 / MCP」里可修改密钥、退出登录；KV 同步后旧 KV 密钥和旧会话失效，独立环境令牌仍有效）。
   - API / MCP：`Authorization: Bearer <key>`、`X-API-Key: <key>` 或 `?token=<key>`。
3. 忘记密钥：在 Cloudflare 控制台为自己的 Worker 设置临时 `ADMIN_TOKEN` Secret，使用它登录并在「设置 / MCP」里重设 KV 密钥。确认新密钥可用后移除临时令牌。

> **KV 最终一致性**：首次设置或修改密钥后，全球边缘节点同步 KV 最长约 60 秒；这段时间内个别节点可能仍按旧记录校验（表现为需要重试登录/旧密钥短暂仍可用），稍等即可。`/` 与 `/search` 在未初始化时返回 503/设置页，不会裸奔。

> 未绑定 `SETTINGS` KV 时无法保存访问密钥，首页会提示；此时只能用环境变量 `TOKEN` / `ADMIN_TOKEN` 模式（登录页输入该 Token）。

## 配置

### 环境变量（`wrangler.toml` 的 `[vars]` 或 Dashboard → Settings → Variables）

| 变量 | 默认 | 说明 |
|---|---|---|
| `TOKEN` | 空 | 应急/兼容令牌：API 与 MCP 可用它通过 `Authorization: Bearer <TOKEN>`、`X-API-Key` 或 `?token=`；未设置 KV 密钥时它就是登录密钥 |
| `ADMIN_TOKEN` | 同 `TOKEN` | 同上（兼容旧配置；KV 密钥模式下所有已登录请求都可管理配置） |
| `ENABLED_PROVIDERS` | 空 | 逗号分隔的源 ID，显式指定启用的源（如 `bing,bocha,jina`） |
| `DISABLED_PROVIDERS` | 空 | 逗号分隔，排除某些源 |
| `DEFAULT_TIMEOUT` | `8000` | 单个源超时（毫秒） |
| `CACHE_TTL` | `600000` | 结果内存缓存 TTL（毫秒），`0` 关闭 |
| `COUNT` | `10` | 每个源默认返回条数（1–20） |
| `MAX_RESULTS` | `50` | 聚合结果总数上限 |
| `<ID>_KEY` | 空 | 各供应商 Key，如 `BOCHA_KEY`、`JINA_KEY`、`MOONSHOT_CN_KEY`；支持多个 Key：`METASO_KEY="key1,key2"` |
| `GOOGLE_API_KEY` / `GOOGLE_CX` | 空 | Google Custom Search 凭据（两个都填才启用） |
| `KEYS_JSON` | 空 | 一次配置多个 Key（值可为字符串或数组）：`{"bocha":"...","jina":"...","metaso":["key1","key2"]}` |
| `OPTIONS_JSON` | 空 | 供应商选项：`{"bocha":{"freshness":"week"},"jina":{"content":"full"}}` |

### 在网页里配置（KV 持久化）

确认 KV 已绑定为 `SETTINGS`。打开 `https://<worker>/` → 设置访问密钥 → **搜索源** → 展开「添加 Key」、填入 Key 并勾选启用 → **保存配置**。Google 还需要 CX。切换搜索页上方的标签仅影响本次选择，不会改动持久设置。

### 同一个搜索源配置多个 Key

每个 API 搜索源可以存一组 Key（按顺序使用）。在 **搜索源** 里：

- 已配置的 Key 会显示为 `Key 1 ••••abcd`、`Key 2 ••••efgh` 芯片；
- 在输入框里粘贴第二个 Key，点 **保存配置** → **追加**到末尾，不会覆盖已有的 KV Key；
- 点芯片上的 `×` 删除单个 Key；点 **清除全部** 删除该源所有 Key；
- 搜索时按顺序尝试，遇到 `401/402/403/429`（Key 失效 / 余额不足 / 被拒 / 限流）自动换下一个 Key；其他错误直接返回。

> 保存响应来自刚写入的快照；其他请求可能受 KV 最终一致性影响，请勿连续在多个窗口同时编辑。KV 中配置的 Key 优先于环境变量，清除后会回退到环境变量。网页只能删除 KV 中的 Key。

`SETTINGS` KV 同时保存访问密钥哈希（`auth`）和搜索源配置（`config`）。供应商 Key 必须能被 Worker 取用，不是单向哈希；请限制对 KV 的访问。

### 供应商选项（`OPTIONS_JSON` 或 KV `options`，也可用 `<ID>_<OPTION>` 环境变量）

| 供应商 | 选项 |
|---|---|
| anysearch | `tag` `zone` (`cn`/`intl`) `language` `format` (`markdown`/`json`) |
| bocha | `freshness` `summary` (`true`/`false`) |
| jina | `content` (`snippet`/`full`) `contentChars` `gl` `hl` `location` |
| kagi | `lens` `recency` (`day`/`week`/`month`) `region` |
| keenable | `mode` (`pro`/`realtime`) `title` |
| linkup | `depth` (`flash`/`fast`/`standard`/`deep`) `contentChars` |
| metaso | `scope` (`webpage`/`document`/`paper`/`image`/`video`/`podcast`) `contentChars` |
| moonshot / moonshot-cn | `content` (`snippet`/`full`) `contentChars` |
| ollama | `contentChars` |
| parallel | `mode` (`turbo`/`fast`/`basic`/`advanced`) `contentChars` |
| perplexity | `searchType` (`web`/`fast`) `recency` (`hour`/`day`/`week`/`month`/`year`) `country` `language` `contentChars` |
| serpapi | `location` `gl` `hl` `googleDomain` `safe` (`active`/`off`) |
| serper | `gl` `hl` `tbs` (`qdr:h`/`d`/`w`/`m`/`y`) |
| stepfun | `category` (`programming`/`research`/`gov`/`business`) `content` (`snippet`/`full`) `contentChars` |
| tinyfish | `domainType` (`web`/`news`/`research_paper`) `location` `language` `includeDomains` `excludeDomains` |
| zhipu | `engine` (`search_std`/`search_pro`/`search_pro_sogou`/`search_pro_quark`) `recency` `domainFilter` `contentSize` (`medium`/`high`) |
| zai | `recency` `domainFilter` |
| zhipu-coding / zai-coding | `recency` `domainFilter` `contentSize` |
| 通用 | `resultLimit`、`timeout`、`baseUrl`（自定义端点，须为无凭据/查询串的 HTTP(S) URL） |

每个供应商还支持环境变量形式，例如 `BOCHA_FRESHNESS=week`、`JINA_CONTENT=full`、`PERPLEXITY_COUNTRY=US`、`SERPAPI_GL=us`。

## API

### `GET /search` 或 `POST /search`

参数（GET 用查询串，POST 支持 JSON body 或表单）：

| 参数 | 说明 |
|---|---|
| `q` / `query` | 搜索关键词（必填） |
| `providers` / `engines` | 逗号分隔的源 ID，如 `bing,bocha,jina`；默认使用全部已启用源 |
| `count` / `limit` / `num` | 每个源请求条数（1–20，默认 `COUNT`） |
| `format` | `json`（默认）/ `markdown` / `text` / `ndjson`（流式） |

```bash
# 使用环境变量 TOKEN 携带你自己的访问密钥
curl -H "Authorization: Bearer $TOKEN" "https://<worker>/search?q=cloudflare+workers&count=5&providers=bing,anysearch,keenable"

# POST JSON
curl -X POST "https://<worker>/search" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"query":"model context protocol","providers":["anysearch","parallel"],"count":5}'

# Markdown（适合直接喂给 LLM）
curl -H "Authorization: Bearer $TOKEN" "https://<worker>/search?q=cloudflare+workers&format=markdown"

# NDJSON：关闭 curl 缓冲，逐行查看
curl -N -H "Authorization: Bearer $TOKEN" "https://<worker>/search?q=hello&format=ndjson"
```

`application/x-ndjson` 每行一个 JSON 对象。多源查询最多发送一条 `{"type":"preview","results":[...]}`（最多 5 条），然后发送 `{"type":"complete",...}`（完整 JSON 结果，替换预览）。若流内出错，最后一行是 `{"type":"error","message":"..."}`；参数校验错误仍为 HTTP 400。单源查询和空结果没有预览。

响应（保持 cloudflare-search 兼容字段）：

```json
{
  "query": "cloudflare workers",
  "number_of_results": 9,
  "enabled_engines": ["bing", "anysearch", "keenable", "parallel", "tinyfish"],
  "unresponsive_engines": ["brave"],
  "results": [
    {
      "title": "Cloudflare Workers - Global Serverless Functions Platform",
      "url": "https://www.cloudflare.com/products/workers/",
      "description": "...",
      "engine": "anysearch",
      "provider": "anysearch",
      "sources": ["anysearch", "parallel"],
      "age": "2024-05-01"
    }
  ],
  "errors": [{ "provider": "brave", "message": "Brave search failed: HTTP 429" }],
  "providers": [{ "id": "bing", "ok": true, "count": 5, "ms": 420 }],
  "took_ms": 1200
}
```

合并策略：各源结果按排名轮询交错合并（避免单一源霸榜），按 URL 去重（重复时合并 `sources`），总数上限 `MAX_RESULTS`。

### 其他接口

| 路径 | 方法 | 说明 |
|---|---|---|
| `/` | GET | 未设置密钥时显示首次设置页；已设置且未登录时显示登录页；登录后进入 Web 界面 |
| `/api/setup` | POST | 首次设置访问密钥 `{key}`（仅未配置时可用，否则 409） |
| `/api/login` | POST | 用访问密钥登录 `{key}`，成功返回 `Set-Cookie` |
| `/api/logout` | POST | 清除登录 Cookie |
| `/api/auth/status` | GET | `{configured, mode, authenticated, kv}` |
| `/api/auth/key` | POST | 修改访问密钥 `{currentKey, newKey}`，成功后返回新 Cookie |
| `/health` | GET | `{ok, name, version, configured, locked}`（公开，不泄露源信息） |
| `/api/providers` | GET | 25 个源的状态（`configured` / `available` / `enabled`），不返回 Key 明文（需鉴权） |
| `/api/config` | GET / POST | 读取/写入 KV 配置（需鉴权）。`POST` 支持 `{keys, removeKeys, options, enabled}`：`keys:{"metaso":"新 key"}` 追加一个 Key，`keys:{"metaso":["k1","k2"]}` 整体替换，`keys:{"metaso":""}` 清空该源全部 Key；`removeKeys:{"metaso":0}` 按索引删一个；`enabled: null` 恢复默认。GET 返回 `keys:{"metaso":{count, hints}}` |
| `/mcp` | POST | MCP Streamable HTTP（无状态）端点（需鉴权） |
| `/robots.txt` | GET | `Disallow: /` |

## MCP 集成

端点：`https://<worker>/mcp`（POST JSON-RPC 2.0，返回 `application/json`；需要访问密钥：`Authorization: Bearer <key>` / `X-API-Key` / `?token=`）。

提供的工具：

| 工具 | 参数 | 说明 |
|---|---|---|
| `web_search` | `query`（必填）、`count`（1–20，默认 6）、`providers`（数组）、`responseFormat`（`markdown`/`text`/`json`） | 聚合搜索，返回文本 + `structuredContent` |
| `search` | 同上 | `web_search` 别名（兼容 cloudflare-search） |
| `web_search_providers` | — | 列出所有源及启用/配置状态 |

### Claude Code

```bash
claude mcp add --transport http cf-magpie-search https://<worker>/mcp \
  --header "Authorization: Bearer <TOKEN>"
```

### Claude Desktop / Codex / OpenClaw / OpenCode（JSON 配置）

```json
{
  "mcpServers": {
    "cf-magpie-search": {
      "type": "http",
      "url": "https://<worker>/mcp",
      "headers": { "Authorization": "Bearer <TOKEN>" }
    }
  }
}
```

只支持 stdio 的客户端可以用 `mcp-remote` 桥接：

```json
{
  "mcpServers": {
    "cf-magpie-search": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://<worker>/mcp", "--header", "Authorization: Bearer <TOKEN>"]
    }
  }
}
```

### 手动验证 MCP

```bash
curl -X POST "https://<worker>/mcp" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'

curl -X POST "https://<worker>/mcp" -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"web_search","arguments":{"query":"cloudflare workers","count":5}}}'
```

## 本地开发与测试

推荐 Node.js 24。测试使用内置 `node:test`；开发与部署脚本通过 npx 调用固定版本 Wrangler（需要 Node.js ≥ 22.19）。

```bash
npm run check       # 前端语法 + 全部离线测试（mock fetch、模拟 KV）
npm run dev         # wrangler dev 本地起服务
npm run live -- "bing,anysearch,keenable,parallel,tinyfish" "model context protocol"   # 实时联网冒烟
npm run deploy      # 部署到 Cloudflare
```

CI 模板见 [`ci/check.yml.example`](ci/check.yml.example)，包含语法检查、完整测试及 Wrangler 打包验证。启用时将它复制到 `.github/workflows/check.yml` 并提交；通过 PAT 推送工作流文件需要 `workflow` 权限。默认仓库没有启用 Actions。测试范围与性能对照见 [docs/TESTING.md](docs/TESTING.md)。

## 实现说明与坑

- **访问密钥只存哈希**：PBKDF2-SHA256（10 万次迭代 + 随机盐）存 KV `auth`，校验用恒定时间比较；Cookie 为 HMAC-SHA256 签名（密钥由 hash+salt 派生），KV 同步后旧 Cookie 失效。API 也接受 `Authorization: Bearer` / `X-API-Key` / `?token=`。
- **未初始化不裸奔**：KV 无 `auth` 记录且未设 `TOKEN`/`ADMIN_TOKEN` 时，`/` 只显示设置页，其他接口返回 503；设置完成后未授权请求一律 401。

- **`redirect: "error"` 兼容标志**：带凭据的供应商 API 请求拒绝跟随重定向（避免 Key 被带到别的主机）。Workers 默认不支持 `redirect: "error"`，`wrangler.toml` 已加 `compatibility_flags = ["fetch_redirect_error"]`。删掉它会导致所有 API 供应商报 `Invalid redirect value`。
- **没有 `eval`**：Brave 的 HTML 内嵌 `data: [{type:"data",...}]` 是 JS 字面量（非 JSON），Workers 禁止 `eval`，因此 `src/utils/jsliteral.js` 实现了一个只解析对象/数组/字符串/数字/布尔/null 的容错解析器。
- **无 Node 内置模块**：不使用 `node:crypto`、`node:buffer`，缓存键用 cyrb53 哈希（Key 不以明文作为 Map 键），MCP 响应解析用 `TextDecoder`/`TextEncoder`。
- **安全边界**：所有结果 URL 必须是绝对 http(s) URL 且不含内嵌凭据，过滤 `javascript:`/`data:`/控制字符；SerpApi 错误不回显上游响应体（其中可能带 Key）；`/api/providers`、`/api/config` 永不返回 Key 明文（只返回 `••••后4位` 的提示）；同一源多 Key 按顺序故障转移，缓存按 Key 隔离。
- **匿名限流**：AnySearch、Keenable、Parallel、TinyFish 匿名通道可能 429；每个源独立报错，不影响其他源。
- **超时**：`DEFAULT_TIMEOUT` 同时约束每个源（默认 8 秒）；Coding Plan 的 MCP 会话（initialize → tools/list → tools/call → DELETE）共享同一总超时。
- **缓存**：API 按端点、请求体与 Key 区分；抓取引擎按实例、查询、条数隔离。仅在单个 isolate 内复用，默认 10 分钟，空结果最多 30 秒，失败不缓存。`CACHE_TTL=0` 关闭。
- **请求开销**：登录页和 `/health` 仅读取 `auth`；携带凭据的搜索请求并行读取 `auth` 和 `config`。配置读写不重复读 KV，搜索源编辑器按需渲染。

## 致谢

- [Yrobot/cloudflare-search](https://github.com/Yrobot/cloudflare-search)（GPL-3.0）：抓取引擎（Bing / DuckDuckGo / Brave / Google）、`/search` 响应结构、Web UI 与 MCP 工具设计。
- [guotree/magpie-websearch](https://github.com/guotree/magpie-websearch)（MIT）：21 个搜索 API 供应商的协议实现、选项语义、匿名回退、结果校验与 MCP 客户端策略。

## License

整体按 [GNU GPL v3](LICENSE) (`GPL-3.0-only`) 分发。原有 MIT 声明及上游归属见 [NOTICE.md](NOTICE.md) 和 [LICENSES/](LICENSES/)。
