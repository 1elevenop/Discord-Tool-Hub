/*!
 * Chat Export v1.0.0 — export any Discord DM or channel to HTML, Markdown, or JSON.
 * https://github.com/1elevenop/Discord-Tool-Hub/tree/main/3.chat-export  ·  MIT License
 *
 * Run in the browser console on discord.com (or Discord Desktop DevTools).
 * - Read-only: only fetches messages, never modifies or deletes anything.
 * - Requests go ONLY to discord.com. If the fallback is used, your auth header is
 *   kept in page memory only: never printed, stored, or sent anywhere else.
 * - Automating a user account is against Discord's Terms of Service. Use at your own risk.
 */
(async () => {
  "use strict";

  /* ── settings ───────────────────────────────────────────── */
  const FORMAT = "html";           // "html", "md", or "json"
  const CHANNEL_ID = "";           // empty = use the DM or channel open in this tab
  const MAX_MESSAGES = 0;          // 0 = export all history; or set a limit like 1000
  const PAGE_DELAY_MS = 600;       // wait between pages of 100 messages
  const INCLUDE_SYSTEM = true;     // include calls, pins, joins, etc.

  /* ── helpers ────────────────────────────────────────────── */
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const log = (...a) => console.log("%c[Chat-Export]", "color:#5865F2;font-weight:bold", ...a);
  window.__chatExportStop = false; // type  window.__chatExportStop = true  to stop early
  if (location.hostname !== "discord.com" && !location.hostname.endsWith(".discord.com")) {
    return log("Run this on discord.com.");
  }

  /* ── way 1: Discord's own request module ────────────────── */
  function findRestModule() {
    if (typeof webpackChunkdiscord_app === "undefined") return null;
    let req;
    try {
      webpackChunkdiscord_app.push([[Symbol()], {}, r => {
        if (Object.keys(r?.c || {}).length > Object.keys(req?.c || {}).length) req = r;
      }]);
      webpackChunkdiscord_app.pop();
    } catch { return null; }
    const isRest = p => p && (typeof p === "object" || typeof p === "function")
      && typeof p.get === "function" && typeof p.post === "function"
      && typeof p.del === "function" && !p._dispatcher;
    for (const m of Object.values(req?.c || {})) {
      try {
        const e = m?.exports;
        if (!e) continue;
        if (isRest(e)) return e;
        if (typeof e !== "object") continue;
        for (const k of Object.keys(e)) {
          try {
            const p = e[k];
            if (isRest(p)) return p;
            if (p && typeof p === "object" && isRest(p.default)) return p.default;
          } catch { }
        }
      } catch { }
    }
    return null;
  }

  /* ── way 2: copy the auth header Discord attaches to its own requests ── */
  function captureAuthHeader(timeoutMs = 60000) {
    return new Promise(resolve => {
      const origSet = XMLHttpRequest.prototype.setRequestHeader;
      const origFetch = window.fetch;
      let done = false;
      const finish = v => {
        if (done) return; done = true;
        XMLHttpRequest.prototype.setRequestHeader = origSet;
        window.fetch = origFetch;
        clearTimeout(timer);
        resolve(v);
      };
      XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
        if (String(name).toLowerCase() === "authorization" && value) finish(value);
        return origSet.apply(this, arguments);
      };
      window.fetch = function (input, init) {
        try {
          const v = (init?.headers && new Headers(init.headers).get("authorization"))
            || (input instanceof Request && input.headers.get("authorization"));
          if (v) finish(v);
        } catch { }
        return origFetch.apply(this, arguments);
      };
      const timer = setTimeout(() => finish(null), timeoutMs);
    });
  }

  /* ── one request layer for both ways ────────────────────── */
  let request;
  const Rest = findRestModule();
  if (Rest) {
    const viaModule = async (path, query) => {
      try {
        const r = await Rest.get({ url: path, query });
        return { status: r?.status ?? 200, body: r?.body };
      } catch (e) {
        return { status: e?.status ?? 0, body: e?.body };
      }
    };
    const test = await viaModule("/users/@me");
    if (test.status === 200 && test.body?.id) {
      log("Using Discord's request module (tested OK).");
      request = viaModule;
    } else {
      log("Found a module, but it failed the test. Switching to the fallback.");
    }
  }
  if (!request) {
    log("Module not found. Scroll or switch channels now (this makes Discord send a request)...");
    const auth = await captureAuthHeader();
    if (!auth) return log("No Discord request seen in 60 s. Interact with the page and run again.");
    log("Got it. Using direct requests to discord.com.");
    request = async (path, query) => {
      const qs = query ? "?" + new URLSearchParams(query) : "";
      try {
        const r = await fetch(`/api/v9${path}${qs}`, { headers: { Authorization: auth } });
        let body = null;
        try { body = await r.json(); } catch { }
        return { status: r.status, body };
      } catch {
        return { status: 0, body: null };
      }
    };
  }

  async function apiGet(path, query) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await request(path, query);
      if (res.status === 429) {
        const wait = Math.ceil(((res.body?.retry_after ?? 2) + 0.5) * 1000);
        log(`Rate limited. Waiting ${(wait / 1000).toFixed(1)} s...`);
        await sleep(wait);
        continue;
      }
      if (res.status >= 500) {
        await sleep(1500 * (attempt + 1));
        continue;
      }
      return res;
    }
    return { status: 0, body: null };
  }

  /* ── resolve channel ────────────────────────────────────── */
  const urlMatch = location.pathname.match(/^\/channels\/(?:@me|\d+)\/(\d+)/);
  const channelId = CHANNEL_ID.trim() || urlMatch?.[1];
  if (!channelId) {
    return log("Open a DM or channel first (or set CHANNEL_ID at the top of the script).");
  }

  const chRes = await apiGet(`/channels/${channelId}`);
  if (chRes.status !== 200 || !chRes.body) {
    return log(`Could not read channel ${channelId} (HTTP ${chRes.status}).`);
  }
  const ch = chRes.body;
  const channelTitle = ch.name
    ? `#${ch.name}`
    : (ch.recipients?.map(u => u.global_name || u.username).join(", ") || `channel-${channelId}`);
  const safeFileBase = channelTitle.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || channelId;

  log(`Exporting "${channelTitle}" (${channelId}) as ${FORMAT.toUpperCase()}. To stop early: window.__chatExportStop = true`);

  /* ── fetch messages newest -> oldest, then reverse ──────── */
  const collected = [];
  let before;
  while (!window.__chatExportStop) {
    const query = { limit: 100 };
    if (before) query.before = before;
    const res = await apiGet(`/channels/${channelId}/messages`, query);
    if (res.status !== 200 || !Array.isArray(res.body)) {
      log(`Stopped fetching (HTTP ${res.status}). Exporting ${collected.length} messages collected so far.`);
      break;
    }
    if (res.body.length === 0) break;

    for (const msg of res.body) {
      if (INCLUDE_SYSTEM || msg.type === 0 || msg.type === 19) {
        collected.push(msg);
        if (MAX_MESSAGES > 0 && collected.length >= MAX_MESSAGES) break;
      }
    }
    before = res.body[res.body.length - 1].id;
    log(`Fetched ${collected.length} messages...`);

    if (MAX_MESSAGES > 0 && collected.length >= MAX_MESSAGES) break;
    if (res.body.length < 100) break;
    await sleep(PAGE_DELAY_MS);
  }

  if (collected.length === 0) {
    return log("No messages found to export.");
  }

  collected.reverse(); // chronological order (oldest -> newest)

  /* ── formatters ─────────────────────────────────────────── */
  const esc = s => String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

  const authorName = m => m.author?.global_name || m.author?.username || "Unknown";

  function buildJson() {
    return JSON.stringify({
      channel: { id: channelId, name: channelTitle, type: ch.type },
      exportedAt: new Date().toISOString(),
      messageCount: collected.length,
      messages: collected
    }, null, 2);
  }

  function buildMarkdown() {
    const lines = [
      `# ${channelTitle}`,
      ``,
      `- **Channel ID:** \`${channelId}\``,
      `- **Exported:** ${new Date().toISOString()}`,
      `- **Messages:** ${collected.length}`,
      ``,
      `---`,
      ``
    ];
    for (const m of collected) {
      const ts = new Date(m.timestamp).toLocaleString();
      lines.push(`### ${authorName(m)} — *${ts}*`);
      if (m.referenced_message) {
        const refAuthor = authorName(m.referenced_message);
        const refText = (m.referenced_message.content || "[attachment/embed]").replace(/\n/g, " ").slice(0, 120);
        lines.push(`> Replying to **${refAuthor}**: ${refText}`);
      }
      if (m.content) lines.push(m.content);
      for (const a of m.attachments || []) {
        lines.push(`- Attachment: [${a.filename}](${a.url})`);
      }
      for (const e of m.embeds || []) {
        const title = e.title || e.url || "Embed";
        lines.push(`- Embed: ${title}${e.description ? ` — ${e.description.replace(/\n/g, " ").slice(0, 160)}` : ""}`);
      }
      lines.push("");
    }
    return lines.join("\n");
  }

  function buildHtml() {
    const rows = collected.map(m => {
      const name = esc(authorName(m));
      const ts = esc(new Date(m.timestamp).toLocaleString());
      const content = esc(m.content || "").replace(/\n/g, "<br>");
      const reply = m.referenced_message
        ? `<div class="reply">↩ Replying to <b>${esc(authorName(m.referenced_message))}</b>: ${esc((m.referenced_message.content || "[attachment/embed]").slice(0, 120))}</div>`
        : "";
      const atts = (m.attachments || []).map(a =>
        `<div class="att"><a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">📎 ${esc(a.filename)}</a></div>`
      ).join("");
      const embeds = (m.embeds || []).map(e =>
        `<div class="embed">${e.title ? `<div class="et">${esc(e.title)}</div>` : ""}${e.description ? `<div>${esc(e.description)}</div>` : ""}</div>`
      ).join("");
      const searchData = esc(`${authorName(m)} ${m.content || ""} ${(m.attachments || []).map(a => a.filename).join(" ")}`.toLowerCase());
      return `<div class="msg" data-s="${searchData}">${reply}<div class="meta"><span class="author">${name}</span><span class="ts">${ts}</span></div>${content ? `<div class="body">${content}</div>` : ""}${atts}${embeds}</div>`;
    }).join("\n");

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(channelTitle)} — Discord Export</title>
<style>
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #313338; color: #dbdee1; }
  header { position: sticky; top: 0; background: #2b2d31; padding: 12px 20px; border-bottom: 1px solid #1e1f22; display: flex; gap: 12px; align-items: center; justify-content: space-between; }
  header h1 { margin: 0; font-size: 16px; color: #f2f3f5; }
  header span { font-size: 12px; color: #949ba4; }
  input { background: #1e1f22; color: #dbdee1; border: 1px solid #3f4147; border-radius: 6px; padding: 6px 10px; width: 260px; }
  main { max-width: 900px; margin: 0 auto; padding: 16px 20px; }
  .msg { padding: 8px 10px; border-radius: 6px; margin-bottom: 6px; }
  .msg:hover { background: #2e3035; }
  .meta { display: flex; gap: 8px; align-items: baseline; }
  .author { font-weight: 600; color: #f2f3f5; }
  .ts { font-size: 11px; color: #949ba4; }
  .body { margin-top: 3px; line-height: 1.4; word-break: break-word; }
  .reply { font-size: 12px; color: #949ba4; margin-bottom: 3px; padding-left: 8px; border-left: 2px solid #5865f2; }
  .att a { color: #00a8fc; text-decoration: none; font-size: 13px; }
  .embed { margin-top: 4px; padding: 8px 10px; background: #2b2d31; border-left: 3px solid #5865f2; border-radius: 4px; font-size: 13px; }
  .et { font-weight: 600; margin-bottom: 2px; }
</style>
</head>
<body>
<header>
  <div><h1>${esc(channelTitle)}</h1><span>${collected.length} messages · exported ${esc(new Date().toLocaleString())}</span></div>
  <input id="q" type="search" placeholder="Filter messages or authors...">
</header>
<main id="list">${rows}</main>
<script>
  const q = document.getElementById("q");
  const msgs = Array.from(document.querySelectorAll(".msg"));
  q.addEventListener("input", () => {
    const term = q.value.trim().toLowerCase();
    for (const el of msgs) el.style.display = !term || el.dataset.s.includes(term) ? "" : "none";
  });
</script>
</body>
</html>`;
  }

  /* ── download file ──────────────────────────────────────── */
  const fmt = FORMAT.toLowerCase();
  let ext = "html", mime = "text/html;charset=utf-8", output;
  if (fmt === "json") {
    ext = "json"; mime = "application/json;charset=utf-8"; output = buildJson();
  } else if (fmt === "md" || fmt === "markdown") {
    ext = "md"; mime = "text/markdown;charset=utf-8"; output = buildMarkdown();
  } else {
    output = buildHtml();
  }

  const blob = new Blob([output], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeFileBase}-${channelId}.${ext}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);

  log(`DONE. Exported ${collected.length} messages to ${a.download}.`);
})();
