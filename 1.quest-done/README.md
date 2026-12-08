# Complete Quest by 1elevenop

Automate completing your Discord quests (Video, Game, Stream, Activity, and Achievement) in the background with zero visual clutter.

A clean, console-only script that connects directly to Discord's internal Webpack and Flux stores. No heavy overlays, no CSS injection, and no audio chimes.

> [!WARNING]
> - **Automating a user account is against [Discord's Terms of Service](https://discord.com/terms).** Use at your own risk.
> - **Desktop vs. Web Client:** Game and Stream spoofing strictly require the **Discord Desktop App** (or Vencord / PTB / Canary with DevTools enabled). The web browser version (`discord.com/app`) can only run Video and Activity quests because browsers cannot track desktop processes.
> - **Achievement Quests & OAuth Disclosure:** To complete achievement-based quests, the script must perform an OAuth authorization flow for that quest's application. The third-party app backend receives a real authorization code. The script presents a 60-second default-deny confirmation dialog and immediately revokes the grant after completion.

---

## Network & Transport Architecture

The script operates under strict privacy and safety guidelines, but users should understand exactly which endpoints and IPC mechanisms are accessed:

- **Discord REST API (`https://discord.com/api/v9`):** Fetches quest statuses, reports video progress, and handles enrollments/reward claims.
- **Discord Activities Proxy (`https://*.discordsays.com`):** Used strictly for achievement-based quests to submit progress to the activity's backend.
- **Local Relay Probe (`http://127.0.0.1:43210`):** Probes for an optional standalone local relay (Orion Relay) to circumvent Discord Desktop's renderer CSP when communicating with `discordsays.com`.
- **Desktop IPC Helpers:** If running on Vencord or Discord Desktop, it can route achievement requests through `window.VencordNative` or `window.DiscordNative` IPC channels.
- **No Remote Telemetry:** The script never contacts third-party tracking servers, analytics services, or external CDNs.

---

## What It Does

| Quest Type | How It Runs | Client Requirement |
|---|---|---|
| **Watch Video** | Sends native timestamp progress to Discord's player endpoint every 7-9.5s with realistic jitter. Enforces 25-minute task timeouts and network failure limits. | Web or Desktop |
| **Play Game** | Injects a simulated process into Discord's internal `RunningGameStore` with realistic Win32 PID and executable metadata. Discord drives the heartbeats itself. | Discord Desktop |
| **Stream to Friends** | Patches `ApplicationStreamingStore` and injects simulated voice/DM stream keys. | Discord Desktop |
| **Play Activity** | Emits heartbeat ticks into your active voice channel. | Web or Desktop |
| **Achievement** | Heartbeat spoofing with an OAuth2 activity bypass fallback. Includes a 60-second default-deny consent gate and automatic token revocation. | Web or Desktop |

---

## How to Use

1. Open Discord (the **Desktop App** or **Vencord** for game/stream quests; or **discord.com/app** in your browser for video quests).
2. Open the Developer Tools Console:
   - In browser: press **F12** or **Ctrl + Shift + I** -> switch to the **Console** tab.
   - In Discord Desktop / Vencord: press **Ctrl + Shift + I** (ensure Developer Mode / DevTools is enabled in Discord settings).
3. Copy all of [`complete-quest.js`](complete-quest.js), paste it into the console, and press **Enter**.
4. Watch progress updates in the console.

To stop the script at any time, run:

```javascript
window.__questStop = true
```

*Note: All sleep timers and delay loops are interruptible and will exit within 250ms of setting the stop flag.*

---

## Settings

At the top of [`complete-quest.js`](complete-quest.js):

| Setting | Default | Description |
|---|---|---|
| `AUTO_ENROLL` | `true` | Automatically enrolls in unfinished quests before executing. |
| `AUTO_CLAIM` | `true` | Automatically claims rewards upon completion (if Discord doesn't challenge with a captcha). |
| `HIDE_ACTIVITY` | `false` | Automatically hides your "Playing..." Discord status while running, and restores it on exit. |
| `RANDOM_DELAY` | `false` | Injects a random 1-30 minute idle gap between quest cycles (anti-detection). |
| `PLAY_SESSION_TAIL_MIN` | `2` | Keeps the fake game process running for an extra 40%-100% of this time after completion so the session does not finish at the exact millisecond of the requirement. |
| `SPECIFIC_QUEST_IDS` | `[]` | Empty `[]` completes all available quests. Or specify: `["12345"]`. |

---

## Safety, Validation & Guardrails

- **Strict Task Verification (`questBlocker`):** Inspects task configurations prior to execution. Safely rejects console-only quests (`PLAY_ON_XBOX`, `PLAY_ON_PLAYSTATION`), missing application IDs, unautomatable retail-game tasks (`ACHIEVEMENT_IN_GAME`), and invalid targets without falling back to fake desktop games.
- **Fail-Safe Timeouts:** Enforces a hard 25-minute timeout per task (`SYS.MAX_TIME`) and consecutive failure limits (`SYS.MAX_TASK_FAILURES`).
- **Account Protection Checks:** Reads Discord's internal `questEnrollmentBlockedUntil` and `questAccessSuspendedUntil`. If Discord flags your account or suspends quest access, the script immediately aborts.
- **Outcome Tracking:** Tracks completed quest outcomes in memory so unrefreshed store caches do not cause completed quests to be re-run in subsequent cycles.
- **Session Tail Lingering:** When a game quest completes, the simulated game process remains actively registered in the store for the duration of the configured tail window before unhooking.
