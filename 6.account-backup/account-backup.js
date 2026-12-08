/*!
 * Account Backup v2.0.0 — full Discord account snapshot + open DM chats & media in one .zip.
 * https://github.com/1elevenop/Discord-Tool-Hub/tree/main/6.account-backup  ·  MIT License
 *
 * Run in the browser console on discord.com (or Discord Desktop DevTools).
 * - Read-only: only fetches your account data, DM messages, and shared media.
 * - Zero external libraries: builds an organized .zip directly in your browser.
 * - Requests go ONLY to discord.com and cdn.discordapp.com.
 * - Automating a user account is against Discord's Terms of Service. Use at your own risk.
 */
(async () => {
  "use strict";

  /* ── settings ───────────────────────────────────────────── */
  const INCLUDE_DM_CHATS = true;         // fetch message history for open DMs & group DMs
  const INCLUDE_DM_MEDIA = true;         // download shared attachments into each DM's media/ folder
  const MAX_MESSAGES_PER_DM = 0;         // 0 = all history per DM; or set a cap like 1000
  const MAX_MEDIA_MB = 25;               // skip single files larger than this (0 = no limit)
  const DM_IDS = [];                     // empty = all open DMs; or specify ["123...", "456..."]
  const INCLUDE_PRIVATE_FIELDS = false;  // true = include email & phone in account.json
  const INCLUDE_CONNECTIONS = true;      // include linked accounts (Steam, GitHub, Spotify, etc.)
  const INCLUDE_OAUTH_APPS = true;       // include authorized third-party apps & scopes
  const PAGE_DELAY_MS = 600;             // wait between pages of 100 messages
  const MEDIA_CONCURRENCY = 3;           // parallel CDN attachment downloads

  /* ── helpers ────────────────────────────────────────────── */
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const log = (...a) => console.log("%c[Account-Backup]", "color:#5865F2;font-weight:bold", ...a);
  window.__accountBackupStop = false;    // type  window.__accountBackupStop = true  to stop early
  if (location.hostname !== "discord.com" && !location.hostname.endsWith(".discord.com")) {
    return log("Run this on discord.com.");
  }

  const esc = s => String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  const safeSlug = s => String(s || "item").replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "item";
  const authorName = m => m.author?.global_name || m.author?.username || "Unknown";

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
  let meRaw;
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
      meRaw = test.body;
      log("Using Discord's request module (tested OK).");
      request = viaModule;
    } else {
      log("Found a module, but it failed the test. Switching to the fallback.");
    }
  }
  if (!request) {
    log("Module not found. Switch channels or scroll now (this makes Discord send a request)...");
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
    const me = await request("/users/@me");
    if (me.status !== 200 || !me.body?.id) return log(`Could not read your profile (HTTP ${me.status}).`);
    meRaw = me.body;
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

  /* ── minimal dependency-free ZIP (STORE) builder ────────── */
  const crcTable = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function buildZip(files) {
    const enc = new TextEncoder();
    const parts = [], central = [];
    let offset = 0;
    for (const f of files) {
      const nameBytes = enc.encode(f.path);
      const data = f.data instanceof Uint8Array ? f.data : enc.encode(String(f.data));
      const crc = crc32(data);

      const lh = new ArrayBuffer(30 + nameBytes.length);
      const lv = new DataView(lh);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      new Uint8Array(lh, 30).set(nameBytes);
      parts.push(new Uint8Array(lh), data);

      const ch = new ArrayBuffer(46 + nameBytes.length);
      const cv = new DataView(ch);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      new Uint8Array(ch, 46).set(nameBytes);
      central.push(new Uint8Array(ch));

      offset += 30 + nameBytes.length + data.length;
    }

    let cdSize = 0;
    for (const c of central) cdSize += c.length;
    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);

    return new Blob([...parts, ...central, new Uint8Array(eocd)], { type: "application/zip" });
  }

  /* ── 1. collect account metadata ────────────────────────── */
  log(`Snapshotting account @${meRaw.username} (${meRaw.id}). To stop early: window.__accountBackupStop = true`);

  const profile = {
    id: meRaw.id,
    username: meRaw.username,
    global_name: meRaw.global_name || null,
    bio: meRaw.bio || "",
    locale: meRaw.locale || null,
    mfa_enabled: Boolean(meRaw.mfa_enabled),
    verified: Boolean(meRaw.verified),
    premium_type: meRaw.premium_type ?? 0,
    avatar_url: meRaw.avatar ? `https://cdn.discordapp.com/avatars/${meRaw.id}/${meRaw.avatar}.png?size=256` : null
  };
  if (INCLUDE_PRIVATE_FIELDS) {
    profile.email = meRaw.email || null;
    profile.phone = meRaw.phone || null;
  }

  const relRes = await apiGet("/users/@me/relationships");
  const relList = Array.isArray(relRes.body) ? relRes.body : [];
  const mapRel = r => ({
    id: r.id,
    username: r.user?.username || "unknown",
    global_name: r.user?.global_name || null,
    nickname: r.nickname || null
  });
  const friends = relList.filter(r => r.type === 1).map(mapRel);
  const blocked = relList.filter(r => r.type === 2).map(mapRel);
  const incomingRequests = relList.filter(r => r.type === 3).map(mapRel);
  const outgoingRequests = relList.filter(r => r.type === 4).map(mapRel);

  const guilds = [];
  let after;
  while (!window.__accountBackupStop) {
    const query = { limit: 200 };
    if (after) query.after = after;
    const gRes = await apiGet("/users/@me/guilds", query);
    if (gRes.status !== 200 || !Array.isArray(gRes.body) || gRes.body.length === 0) break;
    for (const g of gRes.body) {
      guilds.push({
        id: g.id,
        name: g.name,
        owner: Boolean(g.owner),
        icon_url: g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=128` : null
      });
    }
    after = gRes.body[gRes.body.length - 1].id;
    if (gRes.body.length < 200) break;
    await sleep(350);
  }

  const dmRes = await apiGet("/users/@me/channels");
  const dmFilter = new Set(DM_IDS.map(String));
  const dms = (Array.isArray(dmRes.body) ? dmRes.body : []).map(c => {
    const name = c.name || (c.recipients || []).map(u => u.global_name || u.username).join(", ") || c.id;
    const folder = `dms/${safeSlug(name)}_${c.id}`;
    return {
      id: c.id,
      type: c.type === 3 ? "group_dm" : "dm",
      name,
      folder,
      recipients: (c.recipients || []).map(u => ({ id: u.id, username: u.username, global_name: u.global_name || null })),
      last_message_id: c.last_message_id || null,
      messageCount: 0,
      mediaCount: 0
    };
  });

  let connections = [];
  if (INCLUDE_CONNECTIONS) {
    const cRes = await apiGet("/users/@me/connections");
    if (cRes.status === 200 && Array.isArray(cRes.body)) {
      connections = cRes.body.map(c => ({ type: c.type, name: c.name, id: c.id, verified: Boolean(c.verified) }));
    }
  }

  let oauthApps = [];
  if (INCLUDE_OAUTH_APPS) {
    const oRes = await apiGet("/oauth2/tokens");
    if (oRes.status === 200 && Array.isArray(oRes.body)) {
      oauthApps = oRes.body.map(t => ({
        id: t.application?.id || t.id,
        name: t.application?.name || "Unknown App",
        scopes: t.scopes || []
      }));
    }
  }

  /* ── 2. backup open DM chats & shared media ─────────────── */
  const zipFiles = [];
  const maxBytes = MAX_MEDIA_MB > 0 ? MAX_MEDIA_MB * 1024 * 1024 : Infinity;
  let totalMessages = 0, totalMedia = 0, skippedMedia = 0;

  function renderDmChatHtml(dm, messages, localMediaMap) {
    const rows = messages.map(m => {
      const name = esc(authorName(m));
      const ts = esc(new Date(m.timestamp).toLocaleString());
      const content = esc(m.content || "").replace(/\n/g, "<br>");
      const reply = m.referenced_message
        ? `<div class="reply">↩ Replying to <b>${esc(authorName(m.referenced_message))}</b>: ${esc((m.referenced_message.content || "[attachment/embed]").slice(0, 120))}</div>`
        : "";
      const atts = (m.attachments || []).map(a => {
        const rel = localMediaMap.get(a.id);
        const href = rel ? esc(rel) : esc(a.url);
        const isImg = /\.(png|jpe?g|gif|webp)$/i.test(a.filename || "");
        const isVid = /\.(mp4|webm|mov)$/i.test(a.filename || "");
        if (rel && isImg) return `<div class="att"><a href="${href}" target="_blank"><img src="${href}" alt="${esc(a.filename)}"></a></div>`;
        if (rel && isVid) return `<div class="att"><video controls src="${href}"></video></div>`;
        return `<div class="att"><a href="${href}" target="_blank" rel="noopener noreferrer">📎 ${esc(a.filename)}${rel ? "" : " (CDN link)"}</a></div>`;
      }).join("");
      const searchData = esc(`${authorName(m)} ${m.content || ""} ${(m.attachments || []).map(a => a.filename).join(" ")}`.toLowerCase());
      return `<div class="msg" data-s="${searchData}">${reply}<div class="meta"><span class="author">${name}</span><span class="ts">${ts}</span></div>${content ? `<div class="body">${content}</div>` : ""}${atts}</div>`;
    }).join("\n");

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(dm.name)} — DM Backup</title>
<style>
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #313338; color: #dbdee1; }
  header { position: sticky; top: 0; background: #2b2d31; padding: 12px 20px; border-bottom: 1px solid #1e1f22; display: flex; gap: 12px; align-items: center; justify-content: space-between; }
  header a { color: #00a8fc; text-decoration: none; font-size: 13px; }
  header h1 { margin: 0; font-size: 16px; color: #f2f3f5; }
  header span { font-size: 12px; color: #949ba4; }
  input { background: #1e1f22; color: #dbdee1; border: 1px solid #3f4147; border-radius: 6px; padding: 6px 10px; width: 240px; }
  main { max-width: 900px; margin: 0 auto; padding: 16px 20px; }
  .msg { padding: 8px 10px; border-radius: 6px; margin-bottom: 6px; }
  .msg:hover { background: #2e3035; }
  .meta { display: flex; gap: 8px; align-items: baseline; }
  .author { font-weight: 600; color: #f2f3f5; }
  .ts { font-size: 11px; color: #949ba4; }
  .body { margin-top: 3px; line-height: 1.4; word-break: break-word; }
  .reply { font-size: 12px; color: #949ba4; margin-bottom: 3px; padding-left: 8px; border-left: 2px solid #5865f2; }
  .att { margin-top: 6px; }
  .att a { color: #00a8fc; text-decoration: none; font-size: 13px; }
  .att img, .att video { max-width: 360px; max-height: 280px; border-radius: 6px; display: block; }
</style>
</head>
<body>
<header>
  <div><a href="../../index.html">← Back to Account</a><h1>${esc(dm.name)}</h1><span>${messages.length} messages · ${dm.mediaCount} media files</span></div>
  <input id="q" type="search" placeholder="Filter messages...">
</header>
<main>${rows}</main>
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

  if (INCLUDE_DM_CHATS) {
    const targetDms = dmFilter.size > 0 ? dms.filter(d => dmFilter.has(d.id)) : dms;
    log(`Backing up chats for ${targetDms.length} open DM(s)...`);

    for (let i = 0; i < targetDms.length && !window.__accountBackupStop; i++) {
      const dm = targetDms[i];
      const msgs = [];
      let before;
      while (!window.__accountBackupStop) {
        const query = { limit: 100 };
        if (before) query.before = before;
        const res = await apiGet(`/channels/${dm.id}/messages`, query);
        if (res.status !== 200 || !Array.isArray(res.body) || res.body.length === 0) break;
        for (const m of res.body) {
          msgs.push(m);
          if (MAX_MESSAGES_PER_DM > 0 && msgs.length >= MAX_MESSAGES_PER_DM) break;
        }
        before = res.body[res.body.length - 1].id;
        if (MAX_MESSAGES_PER_DM > 0 && msgs.length >= MAX_MESSAGES_PER_DM) break;
        if (res.body.length < 100) break;
        await sleep(PAGE_DELAY_MS);
      }

      msgs.reverse();
      dm.messageCount = msgs.length;
      totalMessages += msgs.length;

      const localMediaMap = new Map();
      if (INCLUDE_DM_MEDIA) {
        const mediaJobs = [];
        for (const m of msgs) {
          for (const a of m.attachments || []) {
            if (!a.url) continue;
            if (a.size && a.size > maxBytes) { skippedMedia++; continue; }
            const relPath = `media/${m.id}_${safeSlug(a.filename || "file")}`;
            mediaJobs.push({ id: a.id, url: a.url, relPath, zipPath: `${dm.folder}/${relPath}` });
          }
        }
        let mIdx = 0;
        const worker = async () => {
          while (mIdx < mediaJobs.length && !window.__accountBackupStop) {
            const job = mediaJobs[mIdx++];
            try {
              const r = await fetch(job.url);
              if (!r.ok) { skippedMedia++; continue; }
              const buf = new Uint8Array(await r.arrayBuffer());
              if (buf.length > maxBytes) { skippedMedia++; continue; }
              zipFiles.push({ path: job.zipPath, data: buf });
              localMediaMap.set(job.id, job.relPath);
              dm.mediaCount++;
              totalMedia++;
            } catch {
              skippedMedia++;
            }
          }
        };
        if (mediaJobs.length > 0) {
          await Promise.all(Array.from({ length: MEDIA_CONCURRENCY }, worker));
        }
      }

      zipFiles.push({ path: `${dm.folder}/messages.json`, data: JSON.stringify(msgs, null, 2) });
      zipFiles.push({ path: `${dm.folder}/chat.html`, data: renderDmChatHtml(dm, msgs, localMediaMap) });
      log(`[${i + 1}/${targetDms.length}] ${dm.name}: ${dm.messageCount} messages, ${dm.mediaCount} media files.`);
    }
  }

  /* ── 3. build root account.json & index.html ────────────── */
  const snapshot = {
    exportedAt: new Date().toISOString(),
    profile,
    counts: {
      friends: friends.length,
      blocked: blocked.length,
      incomingRequests: incomingRequests.length,
      outgoingRequests: outgoingRequests.length,
      servers: guilds.length,
      openDms: dms.length,
      totalDmMessages: totalMessages,
      totalDmMedia: totalMedia,
      skippedMedia,
      connections: connections.length,
      oauthApps: oauthApps.length
    },
    friends,
    incomingRequests,
    outgoingRequests,
    blocked,
    servers: guilds,
    openDms: dms,
    connections,
    oauthApps
  };

  function buildIndexHtml() {
    const friendRows = friends.map(f =>
      `<tr data-s="${esc(`${f.username} ${f.global_name || ""} ${f.id}`.toLowerCase())}"><td>${esc(f.global_name || f.username)}</td><td>@${esc(f.username)}</td><td><code>${esc(f.id)}</code></td></tr>`
    ).join("");
    const serverRows = guilds.map(g =>
      `<tr data-s="${esc(`${g.name} ${g.id}`.toLowerCase())}"><td>${esc(g.name)} ${g.owner ? '<span class="badge">Owner</span>' : ""}</td><td><code>${esc(g.id)}</code></td></tr>`
    ).join("");
    const dmRows = dms.map(d => {
      const link = d.messageCount > 0 ? `<a href="${esc(d.folder)}/chat.html">${esc(d.name)}</a>` : esc(d.name);
      return `<tr data-s="${esc(`${d.name} ${d.id}`.toLowerCase())}"><td>${link}</td><td>${esc(d.type)}</td><td>${d.messageCount}</td><td>${d.mediaCount}</td><td><code>${esc(d.id)}</code></td></tr>`;
    }).join("");
    const blockedRows = blocked.map(b =>
      `<tr data-s="${esc(`${b.username} ${b.global_name || ""} ${b.id}`.toLowerCase())}"><td>${esc(b.global_name || b.username)}</td><td>@${esc(b.username)}</td><td><code>${esc(b.id)}</code></td></tr>`
    ).join("");
    const connRows = connections.map(c =>
      `<tr data-s="${esc(`${c.type} ${c.name}`.toLowerCase())}"><td>${esc(c.type)}</td><td>${esc(c.name)}</td><td>${c.verified ? "Yes" : "No"}</td></tr>`
    ).join("");
    const appRows = oauthApps.map(a =>
      `<tr data-s="${esc(`${a.name} ${a.scopes.join(" ")}`.toLowerCase())}"><td>${esc(a.name)}</td><td>${esc(a.scopes.join(", "))}</td><td><code>${esc(a.id)}</code></td></tr>`
    ).join("");

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Discord Account Backup — @${esc(profile.username)}</title>
<style>
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #313338; color: #dbdee1; }
  header { position: sticky; top: 0; background: #2b2d31; padding: 14px 20px; border-bottom: 1px solid #1e1f22; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; }
  header h1 { margin: 0; font-size: 16px; color: #f2f3f5; }
  header span { font-size: 12px; color: #949ba4; }
  input { background: #1e1f22; color: #dbdee1; border: 1px solid #3f4147; border-radius: 6px; padding: 6px 10px; width: 240px; }
  main { max-width: 960px; margin: 0 auto; padding: 18px 20px 40px; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; margin-bottom: 20px; }
  .card { background: #2b2d31; padding: 12px; border-radius: 8px; }
  .card b { display: block; font-size: 20px; color: #f2f3f5; }
  .card span { font-size: 12px; color: #949ba4; }
  h2 { font-size: 15px; color: #f2f3f5; margin: 22px 0 8px; }
  table { width: 100%; border-collapse: collapse; background: #2b2d31; border-radius: 8px; overflow: hidden; }
  th, td { text-align: left; padding: 8px 12px; border-bottom: 1px solid #1e1f22; font-size: 13px; }
  th { color: #949ba4; font-weight: 600; }
  td a { color: #00a8fc; text-decoration: none; font-weight: 500; }
  code { color: #b5bac1; font-size: 12px; }
  .badge { background: #5865f2; color: #fff; font-size: 11px; padding: 1px 6px; border-radius: 4px; margin-left: 6px; }
</style>
</head>
<body>
<header>
  <div><h1>@${esc(profile.username)} (${esc(profile.id)})</h1><span>Exported ${esc(new Date(snapshot.exportedAt).toLocaleString())}</span></div>
  <input id="q" type="search" placeholder="Filter all tables...">
</header>
<main>
  <div class="stats">
    <div class="card"><b>${friends.length}</b><span>Friends</span></div>
    <div class="card"><b>${guilds.length}</b><span>Servers</span></div>
    <div class="card"><b>${dms.length}</b><span>Open DMs</span></div>
    <div class="card"><b>${totalMessages}</b><span>DM Messages</span></div>
    <div class="card"><b>${totalMedia}</b><span>Media Files</span></div>
    <div class="card"><b>${oauthApps.length}</b><span>OAuth Apps</span></div>
  </div>

  <h2>Open DMs & Group DMs (${dms.length})</h2>
  <table><thead><tr><th>Name / Chat Link</th><th>Type</th><th>Messages</th><th>Media</th><th>Channel ID</th></tr></thead><tbody>${dmRows || '<tr><td colspan="5">None</td></tr>'}</tbody></table>

  <h2>Friends (${friends.length})</h2>
  <table><thead><tr><th>Display Name</th><th>Username</th><th>ID</th></tr></thead><tbody>${friendRows || '<tr><td colspan="3">None</td></tr>'}</tbody></table>

  <h2>Servers (${guilds.length})</h2>
  <table><thead><tr><th>Name</th><th>ID</th></tr></thead><tbody>${serverRows || '<tr><td colspan="2">None</td></tr>'}</tbody></table>

  <h2>Blocked Users (${blocked.length})</h2>
  <table><thead><tr><th>Display Name</th><th>Username</th><th>ID</th></tr></thead><tbody>${blockedRows || '<tr><td colspan="3">None</td></tr>'}</tbody></table>

  <h2>Connections (${connections.length})</h2>
  <table><thead><tr><th>Platform</th><th>Account</th><th>Verified</th></tr></thead><tbody>${connRows || '<tr><td colspan="3">None</td></tr>'}</tbody></table>

  <h2>Authorized OAuth Apps (${oauthApps.length})</h2>
  <table><thead><tr><th>App</th><th>Scopes</th><th>ID</th></tr></thead><tbody>${appRows || '<tr><td colspan="3">None</td></tr>'}</tbody></table>
</main>
<script>
  const q = document.getElementById("q");
  const rows = Array.from(document.querySelectorAll("tbody tr[data-s]"));
  q.addEventListener("input", () => {
    const term = q.value.trim().toLowerCase();
    for (const tr of rows) tr.style.display = !term || tr.dataset.s.includes(term) ? "" : "none";
  });
</script>
</body>
</html>`;
  }

  zipFiles.unshift({ path: "account.json", data: JSON.stringify(snapshot, null, 2) });
  zipFiles.unshift({ path: "index.html", data: buildIndexHtml() });

  const zipBlob = buildZip(zipFiles);
  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `discord-account-${safeSlug(profile.username)}-${profile.id}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);

  log(`DONE. Saved ${a.download} (${totalMessages} DM messages, ${totalMedia} media files${skippedMedia ? `, ${skippedMedia} skipped` : ""}).`);
})();
