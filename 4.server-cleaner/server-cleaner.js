/*!
 * Server Cleaner v1.0.0 — audit your Discord servers and bulk-leave dead ones safely.
 * https://github.com/1elevenop/Discord-Tool-Hub/tree/main/4.server-cleaner  ·  MIT License
 *
 * Run in the browser console on discord.com (or Discord Desktop DevTools).
 * - Starts in DRY RUN mode: audits servers and prints a table, leaves nothing.
 * - Never leaves servers you own. Always asks for confirmation before leaving.
 * - Requests go ONLY to discord.com. If the fallback is used, your auth header is
 *   kept in page memory only: never printed, stored, or sent anywhere else.
 * - Automating a user account is against Discord's Terms of Service. Use at your own risk.
 */
(async () => {
  "use strict";

  /* ── settings ───────────────────────────────────────────── */
  const DRY_RUN = true;                    // true = audit only. Set to false to leave selected servers.
  const LEAVE_GUILD_IDS = [];              // explicit list of server IDs to leave: ["123...", "456..."]
  const LEAVE_ZERO_MESSAGES = false;       // if true (and LEAVE_GUILD_IDS is empty), leave servers where you have 0 messages
  const KEEP_GUILD_IDS = [];               // server IDs to NEVER leave (protected allowlist)
  const CHECK_ACTIVITY = true;             // query your message count & last message date per server
  const DELAY_MS = [1200, 2200];           // random wait between leaving servers

  /* ── helpers ────────────────────────────────────────────── */
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const rnd = ([a, b]) => a + Math.floor(Math.random() * (b - a + 1));
  const log = (...a) => console.log("%c[Server-Cleaner]", "color:#5865F2;font-weight:bold", ...a);
  window.__serverCleanerStop = false;      // type  window.__serverCleanerStop = true  to stop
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
  let myUserId;
  const Rest = findRestModule();
  if (Rest) {
    const viaModule = async (method, path, query) => {
      try {
        const r = await Rest[method === "DELETE" ? "del" : "get"]({ url: path, query });
        return { status: r?.status ?? 200, body: r?.body };
      } catch (e) {
        return { status: e?.status ?? 0, body: e?.body };
      }
    };
    const test = await viaModule("GET", "/users/@me");
    if (test.status === 200 && test.body?.id) {
      myUserId = test.body.id;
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
    request = async (method, path, query) => {
      const qs = query ? "?" + new URLSearchParams(query) : "";
      try {
        const r = await fetch(`/api/v9${path}${qs}`, { method, headers: { Authorization: auth } });
        let body = null;
        try { body = await r.json(); } catch { }
        return { status: r.status, body };
      } catch {
        return { status: 0, body: null };
      }
    };
    const me = await request("GET", "/users/@me");
    if (me.status !== 200 || !me.body?.id) return log(`Could not verify your account (HTTP ${me.status}).`);
    myUserId = me.body.id;
  }

  async function api(method, path, query) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await request(method, path, query);
      if (res.status === 429) {
        const wait = Math.ceil(((res.body?.retry_after ?? 2) + 0.5) * 1000);
        log(`Rate limited. Waiting ${(wait / 1000).toFixed(1)} s...`);
        await sleep(wait);
        continue;
      }
      if (res.status === 202) {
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

  /* ── fetch all joined guilds ────────────────────────────── */
  const guilds = [];
  let after;
  while (!window.__serverCleanerStop) {
    const query = { limit: 200 };
    if (after) query.after = after;
    const res = await api("GET", "/users/@me/guilds", query);
    if (res.status !== 200 || !Array.isArray(res.body)) {
      return log(`Could not load servers (HTTP ${res.status}).`);
    }
    if (res.body.length === 0) break;
    guilds.push(...res.body);
    after = res.body[res.body.length - 1].id;
    if (res.body.length < 200) break;
    await sleep(400);
  }

  log(`Found ${guilds.length} servers.${CHECK_ACTIVITY ? " Checking your activity in each (to stop: window.__serverCleanerStop = true)..." : ""}`);

  const keepSet = new Set(KEEP_GUILD_IDS.map(String));
  const explicitLeaveSet = new Set(LEAVE_GUILD_IDS.map(String));
  const report = [];

  for (let i = 0; i < guilds.length && !window.__serverCleanerStop; i++) {
    const g = guilds[i];
    let myMessages = null;
    let lastSent = "—";

    if (CHECK_ACTIVITY && !g.owner) {
      const s = await api("GET", `/guilds/${g.id}/messages/search`, { author_id: myUserId });
      if (s.status === 200 && s.body) {
        myMessages = s.body.total_results ?? 0;
        const firstMsg = s.body.messages?.[0]?.[0];
        if (firstMsg?.timestamp) lastSent = firstMsg.timestamp.slice(0, 10);
      }
      await sleep(500);
    }

    const protectedReason = g.owner ? "owner" : (keepSet.has(g.id) ? "keep-list" : "");
    const selected = !protectedReason && (
      explicitLeaveSet.size > 0
        ? explicitLeaveSet.has(g.id)
        : (LEAVE_ZERO_MESSAGES && myMessages === 0)
    );

    report.push({
      id: g.id,
      name: g.name,
      owner: g.owner,
      myMessages: myMessages ?? (g.owner ? "skipped" : "unknown"),
      lastSent,
      action: protectedReason ? `keep (${protectedReason})` : (selected ? "LEAVE" : "keep")
    });
  }

  console.table(report);

  const targets = report.filter(r => r.action === "LEAVE");
  const zeroCount = report.filter(r => r.myMessages === 0 && !r.owner).length;
  log(`Summary: ${report.length} servers total. ${zeroCount} non-owned servers with 0 messages from you. ${targets.length} targeted to leave.`);

  if (DRY_RUN) {
    return log("DRY RUN complete — no servers were left. To leave servers, set DRY_RUN = false and either list IDs in LEAVE_GUILD_IDS or set LEAVE_ZERO_MESSAGES = true.");
  }

  if (targets.length === 0) {
    return log("No servers matched your leave criteria. Nothing to do.");
  }

  const preview = targets.slice(0, 10).map(t => `• ${t.name} (${t.id})`).join("\n")
    + (targets.length > 10 ? `\n...and ${targets.length - 10} more` : "");
  if (!confirm(`Leave ${targets.length} Discord server(s)?\n\n${preview}\n\nYou will need a new invite to rejoin.`)) {
    return log("Cancelled by user. No servers were left.");
  }

  let left = 0, failed = 0;
  for (let i = 0; i < targets.length; i++) {
    if (window.__serverCleanerStop) {
      log(`Stopped by user after leaving ${left} server(s).`);
      break;
    }
    const t = targets[i];
    const res = await api("DELETE", `/users/@me/guilds/${t.id}`);
    if (res.status === 204 || res.status === 200) {
      left++;
      log(`Left [${left}/${targets.length}]: ${t.name} (${t.id})`);
    } else {
      failed++;
      log(`Failed to leave ${t.name} (${t.id}) — HTTP ${res.status}`);
    }
    if (i < targets.length - 1) await sleep(rnd(DELAY_MS));
  }

  log(`DONE. Left: ${left}. Failed: ${failed}.`);
})();
