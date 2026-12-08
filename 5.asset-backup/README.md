# Asset Backup

Download all **custom emojis**, **stickers**, and **soundboard sounds** from any Discord server you're in as a single `.zip` file — right from your browser console.

Zero external libraries, zero paywalls, and zero third-party servers.

> [!WARNING]
> - **Automating a user account is against [Discord's Terms of Service](https://discord.com/terms).** Use at your own risk.
> - **Only paste code you have read.** Check [`asset-backup.js`](asset-backup.js) yourself before running it.

---

## What it does

- **Read-only:** Fetches server asset metadata and downloads files from Discord's CDN.
- **All 3 asset types:**
  - `emojis/` — Static (`.png`) and animated (`.gif`) custom emojis at lossless quality.
  - `stickers/` — Static/APNG (`.png`), GIF (`.gif`), and Lottie (`.json`) stickers.
  - `soundboard/` — Server soundboard clips (`.mp3` / `.ogg`).
- **Includes `manifest.json`:** Lists every asset's ID, name, and original Discord CDN URL.
- **No external dependencies:** Builds the `.zip` archive directly in your browser.

## How to use

1. Open **[discord.com/app](https://discord.com/app)** in Chrome, Edge, or Firefox (or open DevTools in Discord Desktop).
2. Open any channel in the server you want to back up.
3. Press **F12** (or **Ctrl + Shift + I**) → switch to the **Console** tab.
4. Copy all of [`asset-backup.js`](asset-backup.js), paste it, and press **Enter**.
5. Wait for the download — your browser will save `<server-name>-<id>-assets.zip`.

To stop early and save what has downloaded so far, run:

```js
window.__assetBackupStop = true
```

## Settings

At the top of [`asset-backup.js`](asset-backup.js):

| Setting | Default | Meaning |
|---|---|---|
| `GUILD_ID` | `""` | Empty = currently open server. Or paste a server ID. |
| `INCLUDE_EMOJIS` | `true` | Include custom emojis. |
| `INCLUDE_STICKERS` | `true` | Include custom stickers. |
| `INCLUDE_SOUNDBOARD` | `true` | Include soundboard sounds. |
| `CONCURRENCY` | `4` | Number of parallel CDN downloads. |

## Safety

- **Talks only to Discord:** API calls go to `discord.com/api/v9/...` and asset downloads go to `cdn.discordapp.com/...`.
- **Never exposes your token:** Uses Discord's internal request module when available; if the fallback is used, the `Authorization` header stays in a local variable and is never printed or saved.

## Troubleshooting

| Message | Fix |
|---|---|
| `Run this on discord.com.` | Open `discord.com/app` first. |
| `Open a server channel first...` | Click into a server channel (not a DM), or set `GUILD_ID`. |
| `No Discord request seen in 60 s.` | Switch channels or scroll while it waits, then run again. |

## License

[MIT](LICENSE). This project is not affiliated with or endorsed by Discord Inc.
