/*!
 * Discord Quest Completer - Pure Console Edition (v4.11.5 Engine)
 * by 1elevenop
 * https://github.com/1elevenop/Discord-Tool-Hub
 *
 * Network & Transport Disclosure:
 * - Direct requests go to https://discord.com/api/v9
 * - Achievement quest bypass sends requests to https://*.discordsays.com
 * - Probes http://127.0.0.1:43210 (optional local Orion Relay) to bypass desktop CSP
 * - Uses window.VencordNative or window.DiscordNative IPC helpers if available
 * - On achievement quests, third-party activity backends receive a real OAuth auth code
 *
 * To stop at any time in console:
 *   window.__questStop = true
 */
(async () => {
  "use strict";

  /* -- User Settings ------------------------------------------------ */
  const CONFIG = {
    AUTO_ENROLL: true,            // Auto-enroll in quests before running
    AUTO_CLAIM: true,             // Auto-claim rewards if no captcha is required
    HIDE_ACTIVITY: false,         // Hide "Playing ..." status while running (restored on exit)
    RANDOM_DELAY: false,          // Wait 1-30 min random idle gap between cycles (anti-detection)
    PLAY_SESSION_TAIL_MIN: 2,     // Extra minutes to keep fake game running (avoids exact-time profiling)
    SPECIFIC_QUEST_IDS: []        // Empty [] = all available. Or specify: ["id1", "id2"]
  };

  /* -- Internal System Constants ------------------------------------ */
  const SYS = Object.freeze({
    MAX_TIME: 25 * 60 * 1000,     // 25 min hard timeout per task
    HEARTBEAT_GRACE: 90 * 1000,   // Abort if Discord sends no heartbeat in 90s
    MAX_TASK_FAILURES: 5,         // Max consecutive network errors
    MAX_RETRIES: 3,               // 429/5xx transient error retries
    IS_DESKTOP: typeof window.DiscordNative !== "undefined"
  });

  const CONST = Object.freeze({
    BLACKLIST_ID: "1412491570820812933",
    EVT: {
      HEARTBEAT: "QUESTS_SEND_HEARTBEAT_SUCCESS",
      HEARTBEAT_FAIL: "QUESTS_SEND_HEARTBEAT_FAILURE",
      GAME: "RUNNING_GAMES_CHANGE",
      RPC: "LOCAL_ACTIVITY_UPDATE"
    }
  });

  const CONSOLE_ONLY_KEYS = new Set(["PLAY_ON_XBOX", "PLAY_ON_PLAYSTATION"]);
  const UNAUTOMATABLE_KEYS = new Map([
    ["ACHIEVEMENT_IN_GAME", "Requires the game linked to your account and an achievement earned inside the game itself, which cannot be automated via Discord client."]
  ]);

  if (window.__questActive) {
    return console.warn("%c[Quest]%c Already running in this tab. Type window.__questStop = true to stop.", "color:#5865F2;font-weight:bold", "color:#faa61a");
  }
  window.__questActive = true;
  window.__questStop = false;

  /* -- Interruptible Sleep & Console Logger ------------------------- */
  // Checks window.__questStop every 250ms so long sleeps (e.g. 1-30m) abort immediately
  const sleep = (ms, step = 250) => new Promise(resolve => {
    let waited = 0;
    const timer = setInterval(() => {
      waited += step;
      if (waited >= ms || window.__questStop) {
        clearInterval(timer);
        resolve();
      }
    }, step);
  });

  const rnd = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

  const log = (msg, type = "info") => {
    const colors = { info: "#5865F2", success: "#3BA55C", warn: "#faa61a", err: "#f04747", debug: "#949ba4" };
    console.log(`%c[Quest]%c ${msg}`, "color:#5865F2;font-weight:bold;", `color:${colors[type] || colors.info};font-weight:500;`);
  };

  const RUNTIME = {
    cleanups: new Set(),
    outcomes: new Map(),
    skipped: new Set()
  };

  let Mods = {};

  const recordOutcome = (outcomes, id, outcome) => {
    if (outcomes.get(id) === "completed") return;
    outcomes.set(id, outcome);
  };

  const summarizeRun = outcomes => {
    let finished = 0, blocked = 0, failed = 0;
    for (const outcome of outcomes.values()) {
      if (outcome === "completed") finished++;
      else if (outcome === "blocked") blocked++;
      else failed++;
    }
    if (!blocked && !failed) return { finished, blocked, failed, line: "All available quests are completed!" };
    const parts = [];
    if (finished) parts.push(`${finished} quest(s) finished`);
    if (blocked) parts.push(`${blocked} skipped because this client cannot drive them`);
    if (failed) parts.push(`${failed} failed`);
    return { finished, blocked, failed, line: `Nothing left to run. ${parts.join(", ")}.` };
  };

  /* -- OAuth Consent Gate (Conservative, Default-Deny, 60s Timeout) - */
  const Consent = {
    _granted: new Set(),
    TIMEOUT_MS: 60000,
    SCOPES: ["identify", "applications.commands", "applications.entitlements"],

    ask(appId, appName) {
      if (this._granted.has(appId)) return Promise.resolve(true);

      return new Promise(resolve => {
        const overlay = document.createElement("div");
        overlay.id = "quest-consent-modal";
        overlay.style.cssText = "position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.7);font-family:sans-serif;";
        
        const modal = document.createElement("div");
        modal.style.cssText = "width:420px;max-width:90vw;background:#2b2d31;color:#dbdee1;border:1px solid #3f4147;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,0.5);overflow:hidden;font-size:13px;line-height:1.5;";
        
        const header = document.createElement("div");
        header.style.cssText = "padding:12px 16px;background:#1e1f22;border-bottom:1px solid #3f4147;font-weight:700;color:#f2f3f5;";
        header.textContent = "Authorize External Application?";
        
        const content = document.createElement("div");
        content.style.cssText = "padding:16px;";
        
        const desc = document.createElement("div");
        desc.textContent = "To complete this achievement quest, an OAuth authorization must be performed on your account:";
        
        const appLine = document.createElement("div");
        appLine.style.cssText = "font-weight:700;color:#5865F2;margin:8px 0;";
        appLine.textContent = appName ? `${appName} (${appId})` : `Application ID: ${appId}`;
        
        const scopesTitle = document.createElement("div");
        scopesTitle.style.cssText = "color:#949ba4;margin-top:6px;";
        scopesTitle.textContent = "Scopes requested:";
        
        const scopesList = document.createElement("ul");
        scopesList.style.cssText = "margin:4px 0 10px;padding-left:20px;color:#949ba4;";
        this.SCOPES.forEach(s => {
          const li = document.createElement("li");
          li.textContent = s;
          scopesList.appendChild(li);
        });
        
        const warning = document.createElement("div");
        warning.style.cssText = "color:#faa61a;background:rgba(250,166,26,0.1);border-left:3px solid #faa61a;padding:8px 10px;margin-top:8px;border-radius:4px;";
        warning.textContent = "SECURITY NOTICE: The application's external backend receives a real authorization code. The grant is revoked immediately after the quest is marked complete, but third-party servers will have seen the authorization.";
        
        const rememberLabel = document.createElement("label");
        rememberLabel.style.cssText = "display:flex;align-items:center;gap:8px;margin-top:12px;color:#949ba4;font-size:12px;cursor:pointer;";
        const rememberCb = document.createElement("input");
        rememberCb.type = "checkbox";
        rememberLabel.appendChild(rememberCb);
        rememberLabel.appendChild(document.createTextNode("Don't ask again for this app during this session"));
        
        const footer = document.createElement("div");
        footer.style.cssText = "display:flex;gap:10px;padding:12px 16px;border-top:1px solid #3f4147;background:#1e1f22;";
        
        const btnCancel = document.createElement("button");
        btnCancel.style.cssText = "flex:1;padding:8px;border-radius:4px;border:none;background:#4e5058;color:#fff;font-weight:600;cursor:pointer;";
        btnCancel.textContent = "Cancel (Default Deny)";
        
        const btnAuth = document.createElement("button");
        btnAuth.style.cssText = "flex:1;padding:8px;border-radius:4px;border:none;background:#248046;color:#fff;font-weight:600;cursor:pointer;";
        btnAuth.textContent = "Authorize";
        
        footer.appendChild(btnCancel);
        footer.appendChild(btnAuth);
        
        content.appendChild(desc);
        content.appendChild(appLine);
        content.appendChild(scopesTitle);
        content.appendChild(scopesList);
        content.appendChild(warning);
        content.appendChild(rememberLabel);
        
        modal.appendChild(header);
        modal.appendChild(content);
        modal.appendChild(footer);
        overlay.appendChild(modal);
        document.body.appendChild(overlay);

        let done = false;
        const finish = val => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          document.removeEventListener("keydown", onKey);
          if (val && rememberCb.checked) this._granted.add(appId);
          overlay.remove();
          resolve(val);
        };

        const onKey = e => { if (e.key === "Escape") finish(false); };
        btnCancel.onclick = () => finish(false);
        btnAuth.onclick = () => finish(true);
        overlay.onmousedown = e => { if (e.target === overlay) finish(false); };
        document.addEventListener("keydown", onKey);

        // 60-second default-deny timeout
        const timer = setTimeout(() => {
          log(`Consent timed out after 60s for app ${appId}. Defaulting to DENY.`, "warn");
          finish(false);
        }, this.TIMEOUT_MS);
      });
    }
  };

  /* -- Store Helpers & Task Validation ------------------------------ */
  const notExpired = q => {
    try {
      if (typeof Mods.QuestStore?.isQuestExpired === "function") return Mods.QuestStore.isQuestExpired(q.id) !== true;
    } catch (_) { }
    const e = new Date(q.config?.expiresAt ?? NaN).getTime();
    return Number.isNaN(e) || e > Date.now();
  };

  const sealedFor = questId => {
    try { return Mods.QuestStore?.getQuest?.(questId)?.trafficMetadataSealed ?? null; }
    catch (_) { return null; }
  };

  const futureDate = raw => {
    try {
      if (!raw) return null;
      const d = raw instanceof Date ? raw : new Date(raw);
      return Number.isNaN(d.getTime()) || d.getTime() <= Date.now() ? null : d;
    } catch (_) { return null; }
  };

  const enrollmentBlockedUntil = () => futureDate(Mods.QuestStore?.questEnrollmentBlockedUntil);
  const questAccessSuspendedUntil = () => {
    const s = Mods.QuestStore;
    if (!s) return null;
    const explicit = futureDate(s.questAccessSuspendedUntil);
    if (explicit) return explicit;
    return s.isQuestAccessSuspended === true ? new Date(0) : null;
  };

  const taskKeys = tasks => (tasks instanceof Map ? [...tasks.keys()] : Object.keys(tasks ?? {}));
  const taskAt = (tasks, key) => (tasks instanceof Map ? tasks.get(key) : tasks?.[key]);

  const selectTaskConfig = config => {
    const cur = config?.taskConfigV2;
    if (taskKeys(cur?.tasks).length > 0) return cur;
    const legacy = config?.taskConfig;
    if (taskKeys(legacy?.tasks).length > 0) return legacy;
    return cur ?? legacy ?? null;
  };

  /* -- Dedicated Task Blocker (Strict Verification) ----------------- */
  const questBlocker = ({ name, hasTaskConfig, keys, typeData, isDesktop }) => {
    if (!hasTaskConfig) return `"${name}" has no usable task config, so there is nothing to drive.`;

    if (!typeData) {
      if (!keys.length) return `"${name}" lists no tasks at all, so there is nothing to drive.`;
      if (keys.every(k => CONSOLE_ONLY_KEYS.has(k))) return `"${name}" is console-only (${keys.join(", ")}), so no desktop client can run it.`;

      const named = keys.find(k => UNAUTOMATABLE_KEYS.has(k));
      if (named) {
        return keys.length === 1
          ? `"${name}" offers only ${named}. ${UNAUTOMATABLE_KEYS.get(named)}`
          : `"${name}" offers ${keys.join(", ")}, and none run here. ${named}: ${UNAUTOMATABLE_KEYS.get(named)}`;
      }

      return `"${name}" uses an unsupported task type (${keys.join(", ")}).`;
    }

    const { type, target, appId } = typeData;
    if (!isDesktop && (type === "GAME" || type === "STREAM")) return `"${name}" needs the desktop app for its ${type} task.`;
    if (target <= 0) return `"${name}" has an invalid target (${target}).`;
    if ((type === "GAME" || type === "STREAM") && !appId) return `"${name}" has no application id in its config, so the game cannot be spoofed.`;

    return null;
  };

  const buildStreamKey = () => {
    try {
      const ownerId = Mods.UserStore?.getCurrentUser?.()?.id;
      if (!ownerId) return null;
      const dm = Mods.ChanStore?.getSortedPrivateChannels()?.[0]?.id;
      if (dm) return `call:${dm}:${ownerId}`;
      for (const g of Object.values(Mods.GuildChanStore?.getAllGuilds() ?? {})) {
        const vc = g?.VOCAL?.[0]?.channel;
        const guildId = vc?.guild_id ?? g?.id;
        if (vc?.id && guildId) return `guild:${guildId}:${vc.id}:${ownerId}`;
      }
      return null;
    } catch (_) { return null; }
  };

  const describeHeartbeatError = payload => {
    const e = payload?.error ?? payload;
    const parts = [];
    const status = e?.status ?? e?.httpStatus;
    if (status) parts.push(`HTTP ${status}`);
    const code = e?.body?.code ?? e?.code;
    if (code != null && code !== status) parts.push(`code ${code}`);
    const message = e?.body?.message ?? e?.message;
    if (message) parts.push(String(message));
    if (!parts.length) {
      try { parts.push(JSON.stringify(e).slice(0, 160)); } catch (_) { parts.push(String(e)); }
    }
    return parts.join(", ") || "no detail";
  };

  /* -- Rate Limiting & Queue ---------------------------------------- */
  const ErrorHandler = {
    RETRYABLE: new Set([429, 500, 502, 503, 504, 408]),
    CLIENT_ERRORS: new Set([400, 403, 404, 409, 410]),
    classify(e) {
      const status = e?.status ?? e?.statusCode;
      return {
        isRetryable: this.RETRYABLE.has(status),
        isClientError: this.CLIENT_ERRORS.has(status),
        status,
        message: e?.message ?? e?.body?.message ?? `HTTP ${status ?? "UNKNOWN"}`
      };
    }
  };

  const Traffic = {
    queue: [], processing: false,
    async enqueue(url, body) {
      if (window.__questStop) return Promise.reject(new Error("Stopped"));
      return new Promise((resolve, reject) => {
        this.queue.push({ url, body, resolve, reject, attempts: 0 });
        this.process();
      });
    },
    async process() {
      if (this.processing || this.queue.length === 0) return;
      this.processing = true;

      while (this.queue.length > 0) {
        if (window.__questStop) {
          this.queue.forEach(r => r.reject(new Error("Stopped")));
          this.queue = [];
          this.processing = false;
          return;
        }

        const req = this.queue.shift();
        try {
          const res = await Mods.API.post({ url: req.url, body: req.body });
          req.resolve(res);
        } catch (e) {
          const err = ErrorHandler.classify(e);
          if (err.isRetryable && req.attempts < SYS.MAX_RETRIES) {
            req.attempts++;
            const delay = (e.body?.retry_after ?? Math.pow(2, req.attempts)) * 1000;
            const isGlobal = e.body?.global === true;
            log(`Rate limited (HTTP ${err.status}). Backoff for ${(delay / 1000).toFixed(1)}s...`, "warn");
            const jitter = rnd(200, 800);
            if (isGlobal) {
              this.queue.unshift(req);
              await sleep(delay + jitter);
            } else {
              setTimeout(() => {
                if (!window.__questStop) { this.queue.push(req); this.process(); }
                else req.reject(new Error("Stopped"));
              }, delay + jitter);
            }
          } else {
            req.reject(e);
          }
        }
        await sleep(rnd(1200, 1800));
      }
      this.processing = false;
    }
  };

  /* -- Store Patching (Desktop Process Spoofing) -------------------- */
  const Patcher = {
    games: [], real: {}, active: false, savedShowCurrentGame: null, _unhide: null,
    PATCHED: ["getRunningGames", "getGameForPID", "getVisibleGame", "getVisibleRunningGames", "getRunningDiscordApplicationIds", "getCandidateGames"],

    init(Store) {
      if (!Store) return;
      this.real = {};
      for (const name of this.PATCHED) {
        if (typeof Store[name] === "function") this.real[name] = Store[name];
      }
    },

    toggle(on) {
      const S = Mods.RunStore;
      if (!S) return;
      if (on && !this.active) {
        S.getRunningGames = () => [...this.real.getRunningGames.call(S), ...this.games];
        S.getGameForPID = pid => this.games.find(g => g.pid === pid) || this.real.getGameForPID.call(S, pid);
        if (this.real.getVisibleGame) S.getVisibleGame = () => this.games[0] ?? this.real.getVisibleGame.call(S);
        if (this.real.getVisibleRunningGames) S.getVisibleRunningGames = () => [...this.real.getVisibleRunningGames.call(S), ...this.games];
        if (this.real.getCandidateGames) S.getCandidateGames = () => [...this.real.getCandidateGames.call(S), ...this.games];
        if (this.real.getRunningDiscordApplicationIds) {
          S.getRunningDiscordApplicationIds = () => {
            const ids = this.real.getRunningDiscordApplicationIds.call(S);
            const ours = this.games.map(g => String(g.id));
            return ids instanceof Set ? new Set([...ids, ...ours]) : [...(ids ?? []), ...ours];
          };
        }
        this.active = true;
      } else if (!on && this.active) {
        for (const [name, fn] of Object.entries(this.real)) S[name] = fn;
        this.active = false;
      }
    },

    syncPresenceSuppression() {
      const setting = Mods.ShowCurrentGame;
      const shouldSuppress = CONFIG.HIDE_ACTIVITY && this.games.length > 0;
      if (!setting) return;

      if (shouldSuppress && this.savedShowCurrentGame === null) {
        try {
          this.savedShowCurrentGame = setting.getSetting() !== false;
          if (this.savedShowCurrentGame) {
            Promise.resolve(setting.updateSetting(false)).catch(() => {});
            this._unhide = () => { try { setting.updateSetting(true); } catch (_) { } };
            window.addEventListener("pagehide", this._unhide);
          }
        } catch (_) { this.savedShowCurrentGame = null; }
      } else if (!shouldSuppress && this.savedShowCurrentGame !== null) {
        const restore = this.savedShowCurrentGame;
        this.savedShowCurrentGame = null;
        if (this._unhide) { window.removeEventListener("pagehide", this._unhide); this._unhide = null; }
        if (restore) try { setting.updateSetting(true); } catch (_) { }
      }
    },

    add(g) {
      if (this.games.some(x => x.pid === g.pid)) return;
      this.games.push(g);
      this.toggle(true);
      this.syncPresenceSuppression();
      this.dispatch([g], []);
      this.rpc(g);
    },

    remove(g) {
      const before = this.games.length;
      this.games = this.games.filter(x => x.pid !== g.pid);
      if (this.games.length === before) return;
      this.dispatch([], [g]);
      this.syncPresenceSuppression();
      if (!this.games.length) {
        this.toggle(false);
        this.rpc(null);
      } else {
        this.rpc(this.games[0]);
      }
    },

    dispatch(added, removed) {
      Mods.Dispatcher?.dispatch({ type: CONST.EVT.GAME, added, removed, games: Mods.RunStore?.getRunningGames() });
    },

    rpc(g) {
      if (CONFIG.HIDE_ACTIVITY && g) return;
      try {
        Mods.Dispatcher?.dispatch({
          type: CONST.EVT.RPC,
          socketId: null,
          pid: g ? g.pid : 9999,
          activity: g ? { application_id: g.id, name: g.name, type: 0, timestamps: { start: g.start } } : null
        });
      } catch (_) { }
    },

    clean() {
      this.games = [];
      this.toggle(false);
      this.syncPresenceSuppression();
      this.rpc(null);
    }
  };

  /* -- Task Handlers ------------------------------------------------ */
  const Tasks = {
    _streamReal: undefined, _streamSpoofs: 0,
    _relayUrl: "http://127.0.0.1:43210",

    detectType(cfg, applicationId) {
      const keys = taskKeys(cfg.tasks);
      const typeMap = [
        { match: k => k === "ACHIEVEMENT_IN_ACTIVITY", type: "ACHIEVEMENT" },
        { match: k => k === "PLAY_ACTIVITY", type: "ACTIVITY" },
        { match: k => k.includes("VIDEO"), type: "WATCH_VIDEO", prefer: ["WATCH_VIDEO"] },
        { match: k => k.startsWith("PLAY"), type: "GAME", prefer: ["PLAY_ON_DESKTOP"] },
        { match: k => k.startsWith("STREAM"), type: "STREAM", prefer: ["STREAM_ON_DESKTOP"] },
        { match: k => k.includes("ACTIVITY"), type: "ACTIVITY" }
      ];

      for (const { match, type, prefer } of typeMap) {
        const keyName = (prefer && keys.find(k => prefer.includes(k))) || keys.find(k => match(k) && !CONSOLE_ONLY_KEYS.has(k));
        if (keyName) {
          const taskObj = taskAt(cfg.tasks, keyName);
          return {
            type, keyName,
            target: taskObj?.target ?? 0,
            appId: taskObj?.applications?.[0]?.id ?? applicationId ?? null
          };
        }
      }
      // Never blindly fallback unknown task types to GAME
      return null;
    },

    failTask(q, t, reason) {
      log(`[Task] Aborted "${t.name}": ${reason}`, "err");
      RUNTIME.skipped.add(q.id);
      recordOutcome(RUNTIME.outcomes, q.id, "failed");
    },

    pickExecutable(executables, cleanName) {
      const fallback = `${cleanName.replace(/\s+/g, "")}.exe`;
      const win32 = (Array.isArray(executables) ? executables : []).filter(x => x?.os === "win32" && x.name).map(x => x.name.replace(/\\/g, "/"));
      if (!win32.length) return { exeName: fallback, relPath: `${cleanName}/${fallback}` };
      const chosen = win32[0].split("/").filter(Boolean);
      const exeName = chosen[chosen.length - 1];
      return { exeName, relPath: `${cleanName}/${exeName}` };
    },

    async fetchGameData(appId, appName) {
      const cleanName = appName.replace(/[^a-zA-Z0-9 ]/g, "").trim();
      try {
        const res = await Mods.API.get({ url: `/applications/public?application_ids=${appId}` });
        const app = res?.body?.[0];
        const { exeName, relPath } = this.pickExecutable(app?.executables, cleanName);
        return { name: app?.name || appName, exeName, cmdLine: `C:\\Program Files\\${relPath.replace(/\//g, "\\")}`, exePath: `c:/program files/${relPath.toLowerCase()}`, id: appId };
      } catch (_) {
        const fallback = `${cleanName.replace(/\s+/g, "")}.exe`;
        return { name: appName, exeName: fallback, cmdLine: `C:\\Program Files\\${cleanName}\\${fallback}`, exePath: `c:/program files/${cleanName.toLowerCase()}/${fallback}`, id: appId };
      }
    },

    async claimReward(questId, name) {
      log(`Claiming reward for "${name}"...`, "info");
      try {
        const r = await Mods.API.post({
          url: `/quests/${questId}/claim-reward`,
          body: { platform: 0, location: 11, is_targeted: false, metadata_sealed: null, traffic_metadata_sealed: sealedFor(questId) }
        });
        if (r?.body?.claimed_at) log(`Reward for "${name}" claimed successfully!`, "success");
        else log(`Reward for "${name}" requires manual claim on the Discord Quests page.`, "warn");
      } catch (e) {
        log(`Could not auto-claim "${name}" (Captcha or validation required). Claim manually in Discord.`, "warn");
      }
    },

    async finish(q, t) {
      recordOutcome(RUNTIME.outcomes, q.id, "completed");
      log(`Quest COMPLETED: "${t.name}"!`, "success");
      if (CONFIG.AUTO_CLAIM) {
        await sleep(rnd(2000, 4000));
        await this.claimReward(q.id, t.name);
      }
    },

    async _bypassPost(url, headers, jsonBody) {
      // 1) Local relay (tools/orion-relay)
      try {
        const probe = await fetch(`${this._relayUrl}/health`, { method: "GET" });
        if (probe.ok) {
          const r = await fetch(`${this._relayUrl}/proxy`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Orion-Relay": "1" },
            body: JSON.stringify({ url, headers, body: jsonBody })
          });
          if (r.ok) return await r.json();
        }
      } catch (_) { }

      // 2) Vencord native IPC helper
      try {
        const helper = window.VencordNative?.pluginHelpers?.OrionQuests;
        if (helper) {
          const u = new URL(url);
          const appId = u.hostname.split(".")[0];
          const questId = headers["X-Discord-Quest-ID"];
          const referrer = headers["Referer"];
          if (u.pathname.endsWith("/acf/authorize")) {
            const { code } = JSON.parse(jsonBody);
            const r = await helper.discordsaysAuthorize({ appId, questId, authCode: code, referrer });
            if (r.ok) return { ok: true, status: r.status, body: r.body };
          }
          if (u.pathname.endsWith("/acf/quest/progress")) {
            const { progress } = JSON.parse(jsonBody);
            const token = headers["X-Auth-Token"];
            const r = await helper.discordsaysProgress({ appId, questId, token, target: progress, referrer });
            if (r.ok) return { ok: true, status: r.status, body: r.body };
          }
        }
      } catch (_) { }

      // 3) DiscordNative IPC HTTP
      const dn = window.DiscordNative;
      if (dn?.http?.makeRequest) {
        try {
          const r = await dn.http.makeRequest({ method: "POST", url, headers, body: jsonBody });
          if (r?.status >= 200 && r?.status < 300) return { ok: true, status: r.status, body: r.body ?? "" };
        } catch (_) { }
      }

      // 4) Direct fetch (works if web or relaxed CSP)
      const res = await fetch(url, { method: "POST", headers, body: jsonBody, redirect: "error" });
      const body = await res.text();
      if (!res.ok) throw { status: res.status, body };
      return { ok: true, status: res.status, body };
    },

    // == WATCH_VIDEO Handler ==========================================
    async VIDEO(q, t, s) {
      let cur = s?.progress?.[t.keyName]?.value ?? 0;
      let failCount = 0;
      const startTime = Date.now();
      log(`Starting VIDEO quest "${t.name}" (${cur}/${t.target}s)...`, "info");

      while (cur < t.target && !window.__questStop) {
        if (Date.now() - startTime > SYS.MAX_TIME) {
          return Tasks.failTask(q, t, "Timeout exceeded (25m)");
        }

        const delayMs = rnd(7000, 9500);
        await sleep(delayMs);
        cur += (delayMs / 1000);
        const payloadTs = Number(Math.min(t.target, cur).toFixed(6));

        try {
          const r = await Traffic.enqueue(`/quests/${q.id}/video-progress`, { timestamp: payloadTs });
          failCount = 0;
          const serverVal = r?.body?.progress?.[t.keyName]?.value ?? r?.body?.progress?.WATCH_VIDEO?.value;
          if (serverVal > cur) cur = Math.min(t.target, serverVal);
          const pct = Math.floor((cur / t.target) * 100);
          log(`"${t.name}" Progress: ${Math.floor(cur)}/${t.target}s (${pct}%)`, "info");
          if (r?.body?.completed_at) break;
        } catch (e) {
          failCount++;
          const err = ErrorHandler.classify(e);
          if (err.isClientError) {
            return Tasks.failTask(q, t, `Client Error ${err.status}`);
          }
          if (failCount >= SYS.MAX_TASK_FAILURES) {
            return Tasks.failTask(q, t, `Too many network failures (${failCount})`);
          }
          log(`Video progress error for "${t.name}" (${failCount}/${SYS.MAX_TASK_FAILURES}): ${err.message}`, "warn");
        }
      }
      if (!window.__questStop && cur >= t.target) await Tasks.finish(q, t);
    },

    // == GAME & STREAM Handlers ========================================
    GAME(q, t, s) { return Tasks.generic(q, t, "GAME", "PLAY_ON_DESKTOP", s); },
    STREAM(q, t, s) { return Tasks.generic(q, t, "STREAM", "STREAM_ON_DESKTOP", s); },

    async generic(q, t, type, fallbackKey, s) {
      if (window.__questStop) return;
      if (!SYS.IS_DESKTOP) {
        log(`Quest "${t.name}" requires the Discord Desktop App for its ${type} task. Skipping in browser.`, "warn");
        RUNTIME.skipped.add(q.id);
        recordOutcome(RUNTIME.outcomes, q.id, "blocked");
        return;
      }

      const key = t.keyName || fallbackKey;
      const gameData = await this.fetchGameData(t.appId, t.name);
      if (window.__questStop) return;

      return new Promise(resolve => {
        const pid = rnd(2500, 12500) * 4;
        const game = {
          id: gameData.id, name: gameData.name, pid, pidPath: [pid],
          processName: gameData.name, start: Date.now(),
          exeName: gameData.exeName, exePath: gameData.exePath, cmdLine: gameData.cmdLine,
          executables: [{ os: "win32", name: gameData.exeName, is_launcher: false }]
        };

        let cleanupHook;
        let cleaned = false;
        let spoofReleased = false;
        let safetyTimer;
        let watchdogTimer;
        let beats = 0;
        let failedBeats = 0;
        let consecutiveFailures = 0;

        if (type === "STREAM") {
          if (Mods.StreamStore) {
            if (Tasks._streamSpoofs === 0) Tasks._streamReal = Mods.StreamStore.getStreamerActiveStreamMetadata;
            Tasks._streamSpoofs++;
            Mods.StreamStore.getStreamerActiveStreamMetadata = () => ({ id: gameData.id, pid, sourceName: gameData.name });
          }
          cleanupHook = () => {
            if (Mods.StreamStore && Tasks._streamSpoofs > 0 && --Tasks._streamSpoofs === 0) {
              Mods.StreamStore.getStreamerActiveStreamMetadata = Tasks._streamReal;
            }
          };
        } else {
          Patcher.add(game);
          cleanupHook = () => Patcher.remove(game);
        }

        log(`Started ${type} spoof for "${t.name}" (Target: ${t.target}s)...`, "info");

        // Separated control flow: stop watching events first, linger process, then release spoof
        const stopWatching = () => {
          if (cleaned) return;
          cleaned = true;
          clearTimeout(safetyTimer);
          clearTimeout(watchdogTimer);
          try { Mods.Dispatcher?.unsubscribe(CONST.EVT.HEARTBEAT, onHeartbeat); } catch (_) { }
          try { Mods.Dispatcher?.unsubscribe(CONST.EVT.HEARTBEAT_FAIL, onFail); } catch (_) { }
        };

        const releaseSpoof = () => {
          if (spoofReleased) return;
          spoofReleased = true;
          try { cleanupHook(); } catch (_) { }
          RUNTIME.cleanups.delete(abort); // remove task closure from cleanups
        };

        const finish = () => { stopWatching(); releaseSpoof(); };

        const abort = () => { finish(); resolve(); };
        RUNTIME.cleanups.add(abort);

        // MAX_TIME safety timer enforcement
        safetyTimer = setTimeout(() => {
          if (!window.__questStop) Tasks.failTask(q, t, "Timeout exceeded (25m)");
          finish();
          resolve();
        }, SYS.MAX_TIME);

        const armWatchdog = () => {
          clearTimeout(watchdogTimer);
          watchdogTimer = setTimeout(() => {
            if (cleaned || window.__questStop) return;
            log(`No heartbeat received from Discord for 90s on "${t.name}". Giving up.`, "warn");
            Tasks.failTask(q, t, "No heartbeat from Discord (90s)");
            finish();
            resolve();
          }, SYS.HEARTBEAT_GRACE);
        };
        armWatchdog();

        // Extra process tail: process remains active in Patcher during linger
        const linger = async () => {
          const maxMinutes = Number(CONFIG.PLAY_SESSION_TAIL_MIN ?? 0);
          if (!Number.isFinite(maxMinutes) || maxMinutes <= 0) return;
          const maxMs = Math.round(maxMinutes * 60 * 1000);
          const tailMs = rnd(Math.round(maxMs * 0.4), maxMs);
          log(`Lingering ${type} process "${gameData.name}" for ${Math.round(tailMs / 1000)}s to avoid exact-time detection...`, "debug");
          await sleep(tailMs);
        };

        const onHeartbeat = async d => {
          if (window.__questStop || d?.questId !== q.id) return;
          beats++;
          consecutiveFailures = 0;
          armWatchdog();

          const prog = d?.userStatus?.progress?.[key]?.value ?? d?.userStatus?.streamProgressSeconds ?? 0;
          const pct = Math.floor((prog / t.target) * 100);
          log(`"${t.name}" Heartbeat: ${prog}/${t.target}s (${pct}%)`, "info");

          if (prog >= t.target) {
            stopWatching();
            Promise.resolve(Tasks.finish(q, t))
              .then(linger)
              .finally(() => { releaseSpoof(); resolve(); });
          }
        };

        const onFail = d => {
          if (d?.questId !== q.id) return;
          failedBeats++;
          consecutiveFailures++;
          const lastFailure = describeHeartbeatError(d);

          if (consecutiveFailures >= SYS.MAX_TASK_FAILURES) {
            log(`Heartbeat failed ${consecutiveFailures} times consecutively: ${lastFailure}. Giving up.`, "err");
            Tasks.failTask(q, t, `Discord could not report progress (${lastFailure})`);
            finish();
            resolve();
            return;
          }

          log(`Heartbeat failure for "${t.name}" (${consecutiveFailures}/${SYS.MAX_TASK_FAILURES}): ${lastFailure}`, "warn");
          if (beats > 0) armWatchdog();
        };

        Mods.Dispatcher?.subscribe(CONST.EVT.HEARTBEAT, onHeartbeat);
        Mods.Dispatcher?.subscribe(CONST.EVT.HEARTBEAT_FAIL, onFail);
      });
    },

    // == ACTIVITY Handler ==============================================
    async ACTIVITY(q, t) {
      const key = buildStreamKey();
      if (!key) return Tasks.failTask(q, t, "No active voice channel found");

      const beat = { stream_key: key, application_id: String(t.appId || ""), terminal: false };
      let cur = 0;
      let failCount = 0;
      let stalledBeats = 0;
      const startTime = Date.now();
      log(`Starting ACTIVITY "${t.name}"...`, "info");

      while (cur < t.target && !window.__questStop) {
        if (Date.now() - startTime > SYS.MAX_TIME) {
          return Tasks.failTask(q, t, "Timeout exceeded (25m)");
        }

        try {
          const r = await Traffic.enqueue(`/quests/${q.id}/heartbeat`, beat);
          const reported = r?.body?.progress?.[t.keyName]?.value ?? r?.body?.progress?.PLAY_ACTIVITY?.value;
          
          if (typeof reported === "number") {
            cur = reported;
            stalledBeats = 0;
          } else if (++stalledBeats >= SYS.MAX_TASK_FAILURES) {
            return Tasks.failTask(q, t, "Discord credited no progress");
          }

          failCount = 0;
          const pct = Math.floor((cur / t.target) * 100);
          log(`"${t.name}" Progress: ${cur}/${t.target}s (${pct}%)`, "info");

          if (cur >= t.target) {
            try { await Traffic.enqueue(`/quests/${q.id}/heartbeat`, { ...beat, terminal: true }); } catch (_) { }
            break;
          }
        } catch (e) {
          failCount++;
          const err = ErrorHandler.classify(e);
          if (err.isClientError) {
            return Tasks.failTask(q, t, `Client Error ${err.status}`);
          }
          if (failCount >= SYS.MAX_TASK_FAILURES) {
            return Tasks.failTask(q, t, `Too many network failures (${failCount})`);
          }
          log(`Activity heartbeat error (${failCount}/${SYS.MAX_TASK_FAILURES}): ${err.message}`, "warn");
        }
        await sleep(rnd(19000, 22000));
      }
      if (!window.__questStop && cur >= t.target) await Tasks.finish(q, t);
    },

    // == ACHIEVEMENT Handler ===========================================
    async ACHIEVEMENT(q, t) {
      log(`Attempting ACHIEVEMENT bypass for "${t.name}"...`, "info");
      const appId = t.appId || q.config?.application?.id;
      if (!appId) return Tasks.failTask(q, t, "No application ID found");

      let preGrantIds = new Set();
      try {
        const before = await Mods.API.get({ url: "/oauth2/tokens" });
        preGrantIds = new Set((before?.body || []).filter(tk => tk.application?.id === appId).map(tk => tk.id));
      } catch (_) { }

      let appName = null;
      try {
        const a = await Mods.API.get({ url: `/applications/public?application_ids=${appId}` });
        appName = a?.body?.[0]?.name ?? null;
      } catch (_) { }

      const consented = await Consent.ask(appId, appName || t.name);
      if (!consented) {
        return Tasks.failTask(q, t, "User declined OAuth authorization");
      }

      try {
        const authRes = await Mods.API.post({
          url: "/oauth2/authorize",
          query: { response_type: "code", client_id: appId, scope: "identify applications.commands applications.entitlements" },
          body: { permissions: "0", authorize: true, integration_type: 1, location_context: { guild_id: "10000", channel_id: "10000", channel_type: 10000 } }
        });
        const authCode = new URL(authRes?.body?.location).searchParams.get("code");
        const ticketRes = await Mods.API.post({ url: `/applications/${appId}/proxy-tickets`, body: {} });
        const proxyTicket = ticketRes?.body?.ticket;
        const referrer = `https://${appId}.discordsays.com/?instance_id=example-cl-instance&platform=desktop&discord_proxy_ticket=${encodeURIComponent(proxyTicket)}`;

        const dsAuth = await Tasks._bypassPost(
          `https://${appId}.discordsays.com/.proxy/acf/authorize`,
          { "Content-Type": "application/json", "X-Auth-Token": "", "X-Discord-Quest-ID": q.id, "Referer": referrer },
          JSON.stringify({ code: authCode })
        );
        const dsToken = JSON.parse(dsAuth.body)?.token;

        await Tasks._bypassPost(
          `https://${appId}.discordsays.com/.proxy/acf/quest/progress`,
          { "Content-Type": "application/json", "X-Auth-Token": dsToken, "X-Discord-Quest-ID": q.id, "Referer": referrer },
          JSON.stringify({ progress: t.target })
        );

        await Tasks.finish(q, t);
      } catch (err) {
        log(`Achievement bypass failed (CSP or network error on discordsays.com).`, "warn");
        Tasks.failTask(q, t, "discordsays.com bypass failed");
      } finally {
        try {
          const after = await Mods.API.get({ url: "/oauth2/tokens" });
          const ours = (after?.body || []).filter(tk => tk.application?.id === appId && !preGrantIds.has(tk.id));
          for (const g of ours) await Mods.API.del({ url: `/oauth2/tokens/${g.id}` });
        } catch (_) { }
      }
    }
  };

  /* -- Robust Webpack Store Extraction ------------------------------ */
  function findShowCurrentGameSetting(moduleCache) {
    if (!moduleCache) return undefined;
    let actions, delay, BoolValue;
    for (const m of Object.values(moduleCache)) {
      try {
        const exp = m?.exports;
        if (!exp || typeof exp !== "object") continue;
        for (const key of Object.keys(exp)) {
          const p = exp[key];
          if (!p) continue;
          if (!BoolValue && typeof p.create === "function" && String(p.typeName ?? "").includes("Bool")) BoolValue = p;
          if (!actions && typeof p.updateAsync === "function" && (p.ProtoClass?.typeName?.endsWith(".PreloadedUserSettings") || p.type === 1)) {
            actions = p;
            delay = exp.UserSettingsDelay?.INFREQUENT_USER_ACTION ?? 0;
          }
        }
        if (actions && BoolValue) break;
      } catch (_) { }
    }
    if (!actions) return undefined;
    return {
      getSetting: () => actions.getCurrentValue?.()?.status?.showCurrentGame?.value,
      updateSetting: value => actions.updateAsync("status", settings => {
        if (settings.showCurrentGame && typeof settings.showCurrentGame.value === "boolean") settings.showCurrentGame.value = value;
        else if (BoolValue) settings.showCurrentGame = BoolValue.create({ value });
      }, delay)
    };
  }

  function loadModules() {
    try {
      if (typeof window.Vencord !== "undefined" && window.Vencord.Webpack) {
        const W = window.Vencord.Webpack;
        Mods = {
          QuestStore: W.findStore("QuestStore") || W.findStore("QuestsStore"),
          RunStore: W.findStore("RunningGameStore"),
          StreamStore: W.findStore("ApplicationStreamingStore"),
          ChanStore: W.findStore("ChannelStore"),
          GuildChanStore: W.findStore("GuildChannelStore"),
          UserStore: W.findStore("UserStore"),
          Dispatcher: W.Common?.FluxDispatcher || W.findByProps("dispatch", "subscribe"),
          API: W.Common?.RestAPI || W.findByProps("get", "post", "del"),
          ShowCurrentGame: findShowCurrentGameSetting(W.cache || W.wreq?.c)
        };
      } else {
        if (typeof webpackChunkdiscord_app === "undefined") throw new Error("Webpack chunk not found. Make sure you run this inside Discord.");
        let req;
        webpackChunkdiscord_app.push([[Symbol()], {}, r => {
          const cur = Object.keys(req?.c || {}).length;
          const incoming = Object.keys(r?.c || {}).length;
          if (incoming > cur) req = r;
        }]);
        webpackChunkdiscord_app.pop();

        if (!req?.c) throw new Error("Discord module registry not found.");
        const modules = Object.values(req.c);

        function findStore(name) {
          for (const m of modules) {
            try {
              const exp = m?.exports;
              if (!exp || typeof exp !== "object") continue;
              for (const k of Object.keys(exp)) {
                const prop = exp[k];
                if (prop && typeof prop === "object" && prop.__proto__?.constructor?.displayName === name) return prop;
              }
            } catch (_) { }
          }
        }

        function findDispatcher() {
          for (const m of modules) {
            try {
              const exp = m?.exports;
              if (!exp || typeof exp !== "object") continue;
              for (const k of Object.keys(exp)) {
                const prop = exp[k];
                if (prop && prop._subscriptions && typeof prop.subscribe === "function" && typeof prop.dispatch === "function") return prop;
              }
            } catch (_) { }
          }
        }

        function findAPI() {
          for (const m of modules) {
            try {
              const exp = m?.exports;
              if (!exp || typeof exp !== "object") continue;
              for (const k of Object.keys(exp)) {
                const prop = exp[k];
                if (prop && typeof prop.get === "function" && typeof prop.post === "function" && typeof prop.del === "function" && !prop._dispatcher) return prop;
              }
            } catch (_) { }
          }
        }

        Mods = {
          QuestStore: findStore("QuestStore"),
          RunStore: findStore("RunningGameStore"),
          StreamStore: findStore("ApplicationStreamingStore"),
          ChanStore: findStore("ChannelStore"),
          GuildChanStore: findStore("GuildChannelStore"),
          UserStore: findStore("UserStore"),
          Dispatcher: findDispatcher(),
          API: findAPI(),
          ShowCurrentGame: findShowCurrentGameSetting(req.c)
        };
      }

      if (!Mods.QuestStore || !Mods.API || !Mods.Dispatcher || !Mods.RunStore) {
        throw new Error("Missing required Discord Webpack stores.");
      }
      Patcher.init(Mods.RunStore);
      return true;
    } catch (e) {
      log(`Module initialization failed: ${e.message}`, "err");
      return false;
    }
  }

  /* -- Concurrent Task Runner --------------------------------------- */
  async function runConcurrent(tasks, limit) {
    const executing = new Set();
    for (const task of tasks) {
      if (window.__questStop) break;
      const p = task().finally(() => executing.delete(p));
      executing.add(p);
      await sleep(rnd(1500, 3000));
      if (executing.size >= limit) await Promise.race(executing);
    }
    return Promise.allSettled(executing);
  }

  function shutdown() {
    log("Shutting down and cleaning up...", "warn");
    window.__questActive = false;
    window.__questStop = true;
    for (const fn of RUNTIME.cleanups) { try { fn(); } catch (_) { } }
    RUNTIME.cleanups.clear();
    Patcher.clean();
    log("Shutdown complete. All stores and presence restored.", "info");
  }

  /* -- Main Execution Loop ------------------------------------------ */
  async function main() {
    log("Initializing Pure Discord Quest Completer...", "info");
    if (!loadModules()) return shutdown();

    const getQuests = () => {
      const q = Mods.QuestStore.quests;
      return q instanceof Map ? [...q.values()] : Object.values(q || {});
    };

    let allQuests = getQuests();
    if (!allQuests.length) {
      log("Waiting for Discord to populate quest list...", "info");
      for (let i = 0; i < 30 && !allQuests.length && !window.__questStop; i++) {
        await sleep(500);
        allQuests = getQuests();
      }
    }

    let cycle = 1;
    while (!window.__questStop) {
      if (questAccessSuspendedUntil()) {
        log("Quest access is suspended on this account by Discord. Stopping.", "err");
        break;
      }
      if (enrollmentBlockedUntil()) {
        log("Quest enrollment is currently blocked on this account by Discord. Stopping.", "err");
        break;
      }

      allQuests = getQuests();
      // Exclude already completed quests even if Discord's store cache hasn't refreshed completedAt
      const active = allQuests.filter(q =>
        RUNTIME.outcomes.get(q.id) !== "completed" &&
        !q.userStatus?.completedAt &&
        notExpired(q) &&
        q.id !== CONST.BLACKLIST_ID &&
        !RUNTIME.skipped.has(q.id) &&
        (CONFIG.SPECIFIC_QUEST_IDS.length === 0 || CONFIG.SPECIFIC_QUEST_IDS.includes(q.id))
      );

      if (!active.length) {
        const summary = summarizeRun(RUNTIME.outcomes);
        log(`[System] ${summary.line}`, summary.blocked || summary.failed ? "warn" : "success");
        break;
      }

      log(`[Cycle #${cycle}] Found ${active.length} active quest(s).`, "info");

      const queues = { video: [], game: [] };
      const scheduledInfo = [];

      for (const q of active) {
        const cfg = selectTaskConfig(q.config);
        const questName = q.config?.messages?.questName ?? q.id;
        const hasTaskConfig = !!cfg?.tasks && typeof cfg.tasks === "object";
        const keys = hasTaskConfig ? taskKeys(cfg.tasks) : [];
        const typeData = hasTaskConfig ? Tasks.detectType(cfg, q.config?.application?.id) : null;

        const blocker = questBlocker({
          name: questName,
          hasTaskConfig,
          keys,
          typeData,
          isDesktop: SYS.IS_DESKTOP
        });

        if (blocker) {
          log(`[Quest] ${blocker} Skipping for the rest of this run.`, "warn");
          RUNTIME.skipped.add(q.id);
          recordOutcome(RUNTIME.outcomes, q.id, "blocked");
          continue;
        }

        const tInfo = { id: q.id, appId: typeData.appId, name: questName, target: typeData.target, type: typeData.type, keyName: typeData.keyName };

        const taskFunc = async () => {
          if (!q.userStatus?.enrolledAt && CONFIG.AUTO_ENROLL) {
            log(`Enrolling in "${tInfo.name}"...`, "info");
            try {
              await Traffic.enqueue(`/quests/${q.id}/enroll`, {
                location: 11, is_targeted: false, metadata_sealed: null,
                traffic_metadata_sealed: sealedFor(q.id)
              });
              await sleep(rnd(800, 1500));
            } catch (e) {
              log(`Failed to enroll in "${tInfo.name}". Skipping.`, "warn");
              RUNTIME.skipped.add(q.id);
              recordOutcome(RUNTIME.outcomes, q.id, "failed");
              return;
            }
          }

          if (tInfo.type === "WATCH_VIDEO") return Tasks.VIDEO(q, tInfo, q.userStatus);
          if (tInfo.type === "ACHIEVEMENT") return Tasks.ACHIEVEMENT(q, tInfo);
          if (tInfo.type === "STREAM") return Tasks.STREAM(q, tInfo, q.userStatus);
          if (tInfo.type === "ACTIVITY") return Tasks.ACTIVITY(q, tInfo);
          return Tasks.GAME(q, tInfo, q.userStatus);
        };

        if (tInfo.type === "WATCH_VIDEO") queues.video.push(taskFunc);
        else queues.game.push(taskFunc);
        scheduledInfo.push({ appId: tInfo.appId, name: tInfo.name, type: tInfo.type });
      }

      const total = queues.video.length + queues.game.length;
      if (total > 0) {
        log(`Running batch: ${queues.video.length} videos (concurrency 2), ${queues.game.length} games/activities (concurrency 1)...`, "info");
        const sharedGames = new Map();
        for (const s of scheduledInfo) {
          if (s.type !== "GAME") continue;
          const key = String(s.appId ?? "");
          if (!key || key === "0") continue;
          const g = sharedGames.get(key);
          if (g) g.count++; else sharedGames.set(key, { name: s.name, count: 1 });
        }
        for (const { name, count } of sharedGames.values()) {
          if (count < 2) continue;
          log(`[Cycle] ${count} "${name}" quests are the same game, so Discord credits all ${count} while it runs once and they finish together.`, "info");
        }
        const pGames = runConcurrent(queues.game, 1);
        const pVideos = runConcurrent(queues.video, 2);
        await Promise.all([pGames, pVideos]);
      } else {
        break;
      }

      if (window.__questStop) break;

      if (CONFIG.RANDOM_DELAY) {
        const gap = rnd(60000, 1800000); // 1 to 30 mins
        log(`Cycle #${cycle} done. Anti-detection idle for ${(gap / 60000).toFixed(1)} min before next check (interruptible via window.__questStop = true)...`, "info");
        await sleep(gap);
      } else {
        await sleep(3000);
      }
      cycle++;
    }

    shutdown();
  }

  main().catch(err => {
    log(`Fatal error: ${err?.message ?? err}`, "err");
    shutdown();
  });
})();
