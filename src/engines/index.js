// Scraping engines ported from Yrobot/cloudflare-search (Google Custom Search,
// Brave, DuckDuckGo HTML, Bing HTML). Every parser is regex/literal based so it
// runs inside the Workers runtime (no eval, no DOM).

import { requestJSON, safeResultUrl, SearchTimeoutError, signalFor, truncateText } from "../core.js";
import { decodeEntities, stripTags } from "../utils/html.js";
import { parseJSLiteral } from "../utils/jsliteral.js";

const BROWSER_HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
  "accept-language": "zh-CN,zh;q=0.9,en;q=0.8,zh-TW;q=0.7",
  "sec-ch-ua": '"Chromium";v="124", "Google Chrome";v="124", "Not_A Brand";v="99"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"Windows"',
  "sec-fetch-dest": "document",
  "sec-fetch-mode": "navigate",
  "sec-fetch-site": "none",
  "sec-fetch-user": "?1",
  "upgrade-insecure-requests": "1",
};

async function fetchText(url, { headers = {}, timeout, signal, label }) {
  const combined = signalFor(signal, timeout);
  let response;
  try {
    response = await fetch(url, { headers: { ...BROWSER_HEADERS, ...headers }, signal: combined, redirect: "follow" });
  } catch (error) {
    if (signal?.aborted) throw new Error(`${label} search cancelled`);
    if (error?.name === "TimeoutError" || combined?.reason?.name === "TimeoutError") {
      throw new SearchTimeoutError(label, timeout);
    }
    throw new Error(`${label} request failed: ${error?.message ?? error}`);
  }
  if (!response.ok) {
    try {
      response.body?.cancel?.().catch(() => {});
    } catch {}
    throw new Error(`${label} search failed: HTTP ${response.status}`);
  }
  return response.text();
}

function decodeDuckDuckGoUrl(href) {
  const raw = String(href ?? "").trim();
  if (!raw) return "";
  try {
    const normalized = raw.startsWith("//") ? "https:" + raw : raw;
    const url = new URL(normalized, "https://duckduckgo.com");
    const uddg = url.searchParams.get("uddg");
    if (uddg) return uddg;
    return url.href;
  } catch {
    return raw;
  }
}

export function parseDuckDuckGoHtml(html) {
  const results = [];
  const anchorRe = /<a\b[^>]*class="[^"]*result__a[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  const anchors = [];
  let match;
  while ((match = anchorRe.exec(html)) !== null) {
    anchors.push({ start: match.index, end: anchorRe.lastIndex, inner: match[1], tag: match[0] });
  }
  for (let i = 0; i < anchors.length; i++) {
    const anchor = anchors[i];
    const hrefMatch = anchor.tag.match(/\bhref="([^"]+)"/i) ?? anchor.tag.match(/\bhref='([^']+)'/i);
    if (!hrefMatch) continue;
    const url = safeResultUrl(decodeDuckDuckGoUrl(hrefMatch[1]));
    if (!url) continue;
    const title = stripTags(anchor.inner);
    if (!title) continue;
    const nextStart = i + 1 < anchors.length ? anchors[i + 1].start : html.length;
    const segment = html.slice(anchor.end, Math.min(nextStart, anchor.end + 6000));
    const snippetMatch = segment.match(/<a\b[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
    const description = snippetMatch ? stripTags(snippetMatch[1]) : "";
    results.push({ title, url, description });
  }
  return results;
}

async function searchDuckDuckGo(ctx, { query, count, signal }) {
  const params = new URLSearchParams({ q: query, kl: "wt-wt" });
  const html = await fetchText(`https://html.duckduckgo.com/html/?${params}`, {
    headers: { Referer: "https://duckduckgo.com/" },
    timeout: ctx.timeout,
    signal,
    label: "DuckDuckGo",
  });
  return parseDuckDuckGoHtml(html).slice(0, count);
}

function extractBingRealUrl(bingUrl) {
  const raw = decodeEntities(bingUrl);
  if (!raw.includes("bing.com/ck/a?")) return raw;
  try {
    const url = new URL(raw);
    const u = url.searchParams.get("u");
    if (u && u.startsWith("a1")) {
      const base64 = u.slice(2).replace(/-/g, "+").replace(/_/g, "/");
      const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
      const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    }
    return raw;
  } catch {
    return raw;
  }
}

export function parseBingHtml(html) {
  const results = [];
  const blocks = html.split(/<li class="b_algo"/i).slice(1);
  for (const rawBlock of blocks) {
    const block = rawBlock.slice(0, 20000);
    const heading = block.match(/<h2[^>]*>[\s\S]*?<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!heading) continue;
    const url = safeResultUrl(extractBingRealUrl(heading[1]));
    if (!url) continue;
    const title = stripTags(heading[2]);
    if (!title) continue;
    const caption = block.match(/<div class="b_caption"[^>]*>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i);
    const anyP = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const description = stripTags((caption ?? anyP)?.[1] ?? "");
    results.push({ title, url, description });
  }
  return results;
}

async function searchBing(ctx, { query, count, signal }) {
  const params = new URLSearchParams({ q: query, form: "QBLH" });
  const html = await fetchText(`https://www.bing.com/search?${params}`, {
    timeout: ctx.timeout,
    signal,
    label: "Bing",
  });
  return parseBingHtml(html).slice(0, count);
}

function normalizeBraveRows(rows) {
  if (!Array.isArray(rows)) return [];
  const out = [];
  for (const item of rows) {
    if (!item || typeof item !== "object") continue;
    const url = safeResultUrl(item.url ?? item.link ?? item.href);
    if (!url) continue;
    const title = item.title ?? item.name ?? "";
    const description = item.description ?? item.content ?? item.snippet ?? "";
    out.push({
      title: stripTags(String(title)) || url,
      url,
      description: truncateText(stripTags(String(description)), 2000),
    });
  }
  return out;
}

export function parseBraveHtml(html) {
  // 1) Preferred: the embedded `data: [{type:"data", ...}]` JS literal.
  const lines = String(html).split("\n");
  for (const line of lines) {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith('data: [{type:"data"')) continue;
    const pure = trimmed.trim();
    const payload = pure.slice("data: ".length, pure.endsWith(",") ? -1 : undefined);
    try {
      const parsed = parseJSLiteral(payload);
      if (!Array.isArray(parsed)) continue;
      for (const entry of parsed) {
        const rows = entry?.data?.body?.response?.web?.results;
        if (Array.isArray(rows)) {
          const normalized = normalizeBraveRows(rows);
          if (normalized.length > 0) return normalized;
        }
      }
    } catch {
      // fall through to HTML parsing
    }
  }
  // 2) Fallback: parse snippet blocks from rendered HTML.
  const out = [];
  const snippetRe = /<div[^>]*class="[^"]*snippet[^"]*"[^>]*data-type="web"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi;
  let match;
  while ((match = snippetRe.exec(String(html))) !== null) {
    const block = match[1];
    const link = block.match(/<a[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const url = safeResultUrl(decodeEntities(link[1]));
    if (!url) continue;
    const title = stripTags(link[2]);
    if (!title) continue;
    const desc = block.match(/<div[^>]*class="[^"]*snippet-description[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    out.push({ title, url, description: desc ? stripTags(desc[1]) : "" });
  }
  return out;
}

async function searchBrave(ctx, { query, count, signal }) {
  const params = new URLSearchParams({ q: query, spellcheck: "0", source: "web", summary: "0" });
  const html = await fetchText(`https://search.brave.com/search?${params}`, {
    headers: { Referer: "https://search.brave.com/" },
    timeout: ctx.timeout,
    signal,
    label: "Brave",
  });
  const results = parseBraveHtml(html);
  if (results.length === 0) throw new Error("Brave search returned no parseable results (possibly rate limited)");
  return results.slice(0, count);
}

async function searchGoogle(ctx, { query, count, signal }) {
  if (!ctx.key || !ctx.key2) throw new Error("Google needs GOOGLE_API_KEY and GOOGLE_CX");
  const url = new URL("https://www.googleapis.com/customsearch/v1");
  url.searchParams.set("key", ctx.key);
  url.searchParams.set("cx", ctx.key2);
  url.searchParams.set("q", query);
  url.searchParams.set("num", String(Math.max(1, Math.min(count, 10))));
  const json = await requestJSON(
    url.href,
    { headers: { Accept: "application/json" }, redirect: "error" },
    { label: "Google", timeout: ctx.timeout, signal, sensitive: true },
  );
  if (!Array.isArray(json?.items)) return [];
  return json.items
    .map((item) => {
      const url = safeResultUrl(item.link);
      if (!url) return undefined;
      return {
        title: item.title || url,
        url,
        description: typeof item.snippet === "string" ? item.snippet : "",
      };
    })
    .filter(Boolean)
    .slice(0, count);
}

export const ENGINES = {
  duckduckgo: searchDuckDuckGo,
  brave: searchBrave,
  bing: searchBing,
  google: searchGoogle,
};
