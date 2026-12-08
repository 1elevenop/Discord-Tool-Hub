/*!
 * Asset Backup v1.0.0 — download all emojis, stickers, and soundboard sounds from a Discord server as a .zip.
 * https://github.com/1elevenop/Discord-Tool-Hub/tree/main/5.asset-backup  ·  MIT License
 *
 * Run in the browser console on discord.com (or Discord Desktop DevTools).
 * - Read-only: only fetches server metadata and CDN files, never modifies anything.
 * - Zero external libraries: builds the .zip directly in your browser.
 * - Requests go ONLY to discord.com and cdn.discordapp.com.
 * - Automating a user account is against Discord's Terms of Service. Use at your own risk.
 */
(async () => {
  "use strict";

  /* ── settings ───────────────────────────────────────────── */
  const GUILD_ID = "";             // empty = use the server currently open in this tab
  const INCLUDE_EMOJIS = true;
  const INCLUDE_STICKERS = true;
  const INCLUDE_SOUNDBOARD = true;
  const CONCURRENCY = 4;           // parallel CDN downloads

  /* ── helpers ────────────────────────────────────────────── */
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const log = (...a) => console.log("%c[Asset-Backup]", "color:#5865F2;font-weight:bold", ...a);
  window.__assetBackupStop = false; // type  window.__assetBackupStop = true  to stop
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
  }

  async function apiGet(path) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await request(path);
      if (res.status === 429) {
        const wait = Math.ceil(((res.body?.retry_after ?? 2) + 0.5) * 1000);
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
      lv.setUint16(6, 0x0800, true); // UTF-8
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

  /* ── resolve server & asset list ────────────────────────── */
  const urlMatch = location.pathname.match(/^\/channels\/(\d+)/);
  const guildId = GUILD_ID.trim() || urlMatch?.[1];
  if (!guildId) {
    return log("Open a server channel first (or set GUILD_ID at the top of the script).");
  }

  const gRes = await apiGet(`/guilds/${guildId}`);
  if (gRes.status !== 200 || !gRes.body) {
    return log(`Could not load server ${guildId} (HTTP ${gRes.status}).`);
  }
  const guild = gRes.body;
  const safeName = s => String(s || "item").replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "item";
  const guildSlug = safeName(guild.name);

  const jobs = [];
  const manifest = { guild: { id: guild.id, name: guild.name }, exportedAt: new Date().toISOString(), emojis: [], stickers: [], soundboard: [] };

  if (INCLUDE_EMOJIS) {
    for (const e of guild.emojis || []) {
      const ext = e.animated ? "gif" : "png";
      const url = `https://cdn.discordapp.com/emojis/${e.id}.${ext}?size=128&quality=lossless`;
      const path = `emojis/${safeName(e.name)}_${e.id}.${ext}`;
      manifest.emojis.push({ id: e.id, name: e.name, animated: Boolean(e.animated), url, path });
      jobs.push({ url, path });
    }
  }

  if (INCLUDE_STICKERS) {
    for (const s of guild.stickers || []) {
      const ext = s.format_type === 3 ? "json" : (s.format_type === 4 ? "gif" : "png");
      const url = `https://cdn.discordapp.com/stickers/${s.id}.${ext}`;
      const path = `stickers/${safeName(s.name)}_${s.id}.${ext}`;
      manifest.stickers.push({ id: s.id, name: s.name, format_type: s.format_type, url, path });
      jobs.push({ url, path });
    }
  }

  if (INCLUDE_SOUNDBOARD) {
    const sbRes = await apiGet(`/guilds/${guildId}/soundboard-sounds`);
    const sounds = Array.isArray(sbRes.body) ? sbRes.body : (sbRes.body?.items || []);
    for (const sb of sounds) {
      const id = sb.sound_id || sb.id;
      if (!id) continue;
      const url = `https://cdn.discordapp.com/soundboard-sounds/${id}`;
      const path = `soundboard/${safeName(sb.name)}_${id}.mp3`;
      manifest.soundboard.push({ id, name: sb.name, url, path });
      jobs.push({ url, path, detectAudioExt: true });
    }
  }

  log(`Server "${guild.name}": ${manifest.emojis.length} emojis, ${manifest.stickers.length} stickers, ${manifest.soundboard.length} soundboard sounds.`);
  if (jobs.length === 0) return log("No assets found to download.");

  /* ── download CDN files with bounded concurrency ────────── */
  const files = [{ path: "manifest.json", data: JSON.stringify(manifest, null, 2) }];
  let idx = 0, ok = 0, failed = 0;

  async function worker() {
    while (idx < jobs.length && !window.__assetBackupStop) {
      const job = jobs[idx++];
      try {
        const r = await fetch(job.url);
        if (!r.ok) { failed++; continue; }
        let outPath = job.path;
        if (job.detectAudioExt) {
          const ct = r.headers.get("content-type") || "";
          if (ct.includes("ogg")) outPath = outPath.replace(/\.mp3$/, ".ogg");
        }
        const buf = new Uint8Array(await r.arrayBuffer());
        files.push({ path: outPath, data: buf });
        ok++;
        if (ok % 25 === 0) log(`Downloaded ${ok}/${jobs.length} assets...`);
      } catch {
        failed++;
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const zipBlob = buildZip(files);
  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${guildSlug}-${guildId}-assets.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);

  log(`DONE. Saved ${ok} assets (+ manifest.json) to ${a.download}. Failed: ${failed}.`);
})();
