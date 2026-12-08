# Server Cleaner

Audit all your Discord servers in one table — see which ones you've **never spoken in** — and bulk-leave dead servers safely.

> [!WARNING]
> - **Leaving a server requires a new invite to rejoin.**
> - **Automating a user account is against [Discord's Terms of Service](https://discord.com/terms).** Use at your own risk.
> - **Only paste code you have read.** Check [`server-cleaner.js`](server-cleaner.js) yourself before running it.

---

## What it does

```
Run (dry run)  →  See console.table of all servers + your message counts  →  Pick targets  →  Set DRY_RUN = false  →  Confirm  →  Done
```

- **Dry run by default:** Prints a sortable `console.table` of every server you're in, whether you own it, how many messages you've ever sent there, and the date of your last message.
- **Never leaves servers you own:** Owned servers are automatically protected.
- **Allowlist + confirmation:** Supports a `KEEP_GUILD_IDS` allowlist and always shows a `confirm()` dialog before leaving anything.
- **Rate-limit safe:** Waits 1.2–2.2 s between leaves and handles HTTP `429` / `202` responses automatically.

## How to use

1. Open **[discord.com/app](https://discord.com/app)** in Chrome, Edge, or Firefox (or open DevTools in Discord Desktop).
2. Press **F12** (or **Ctrl + Shift + I**) → switch to the **Console** tab.
3. Copy all of [`server-cleaner.js`](server-cleaner.js), paste it, and press **Enter**.
4. Wait for the `console.table(...)` audit to finish.
5. To leave servers:
   - Option A: Copy the IDs you want to leave into `LEAVE_GUILD_IDS = ["123...", "456..."]`.
   - Option B: Set `LEAVE_ZERO_MESSAGES = true` (and put any servers you want to keep in `KEEP_GUILD_IDS`).
   - Set `DRY_RUN = false`, paste again, and click **OK** on the confirmation prompt.

To stop at any time, run:

```js
window.__serverCleanerStop = true
```

## Settings

At the top of [`server-cleaner.js`](server-cleaner.js):

| Setting | Default | Meaning |
|---|---|---|
| `DRY_RUN` | `true` | `true` = audit only. `false` = leave targeted servers. |
| `LEAVE_GUILD_IDS` | `[]` | Explicit server IDs to leave. Takes priority over `LEAVE_ZERO_MESSAGES`. |
| `LEAVE_ZERO_MESSAGES` | `false` | If `true` (and `LEAVE_GUILD_IDS` is empty), targets non-owned servers where your message count is `0`. |
| `KEEP_GUILD_IDS` | `[]` | Server IDs that will never be left. |
| `CHECK_ACTIVITY` | `true` | Checks your message count and last message date per server. Set `false` for a fast list only. |
| `DELAY_MS` | `[1200, 2200]` | Random wait in ms between leaving servers. |

## Safety

- **Talks only to Discord:** Every request goes to `discord.com/api/v9/...`.
- **Never exposes your token:** Uses Discord's internal request module when available; if the fallback is used, the `Authorization` header stays in a local variable and is never printed or saved.

## Troubleshooting

| Message | Fix |
|---|---|
| `Run this on discord.com.` | Open `discord.com/app` first. |
| `No Discord request seen in 60 s.` | Switch channels or scroll while it waits, then run again. |
| `myMessages: "unknown"` | Discord's search endpoint was unavailable or skipped for that server; leave it manually via `LEAVE_GUILD_IDS` if desired. |

## License

[MIT](LICENSE). This project is not affiliated with or endorsed by Discord Inc.
