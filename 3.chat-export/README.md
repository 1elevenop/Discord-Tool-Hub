# Chat Export

Export any Discord DM, Group DM, or server channel into a clean, searchable **HTML**, **Markdown**, or **JSON** file — right from your browser console.

No external servers, no binary downloads, and no token copying.

> [!WARNING]
> - **Automating a user account is against [Discord's Terms of Service](https://discord.com/terms).** Use at your own risk.
> - **Only paste code you have read.** Check [`chat-export.js`](chat-export.js) yourself before running it.

---

## What it does

- **Read-only:** Fetches message history and downloads a local file. It never modifies or deletes anything.
- **3 formats:**
  - `html` *(default)* — Dark-themed offline viewer with an instant search box, timestamps, reply previews, attachments, and embeds.
  - `md` — Clean Markdown transcript.
  - `json` — Raw Discord message objects with channel metadata.
- **Any channel or DM:** Works on the DM/channel currently open in your tab, or any `CHANNEL_ID` you specify.
- **Rate-limit safe:** Pauses between pages and automatically waits on HTTP `429` responses.

## How to use

1. Open **[discord.com/app](https://discord.com/app)** in Chrome, Edge, or Firefox (or open DevTools in Discord Desktop).
2. Open the DM or server channel you want to export.
3. Press **F12** (or **Ctrl + Shift + I**) → switch to the **Console** tab.
4. Copy all of [`chat-export.js`](chat-export.js), paste it, and press **Enter**.
   - If the browser blocks pasting, type `allow pasting`, press Enter, and paste again.
5. Wait for the download prompt — your browser will save `<channel-name>-<id>.html`.

To stop early and export whatever has been fetched so far, run:

```js
window.__chatExportStop = true
```

## Settings

At the top of [`chat-export.js`](chat-export.js):

| Setting | Default | Meaning |
|---|---|---|
| `FORMAT` | `"html"` | `"html"`, `"md"`, or `"json"`. |
| `CHANNEL_ID` | `""` | Empty = currently open DM/channel. Or paste a specific channel ID. |
| `MAX_MESSAGES` | `0` | `0` = export full history. Set a number (e.g. `1000`) to cap it. |
| `PAGE_DELAY_MS` | `600` | Wait in ms between pages of 100 messages. |
| `INCLUDE_SYSTEM` | `true` | Include system messages (calls, pins, joins). `false` = normal messages and replies only. |

## Safety

- **Talks only to Discord:** Every request goes to `discord.com/api/v9/...`.
- **Never exposes your token:** Uses Discord's internal request module when available; if the fallback is used, the `Authorization` header stays in a local variable and is never printed or saved.
- **XSS-safe HTML:** Message content, filenames, and embed fields are HTML-escaped in the exported viewer.

## Troubleshooting

| Message | Fix |
|---|---|
| `Run this on discord.com.` | Open `discord.com/app` first. |
| `Open a DM or channel first...` | Navigate into a DM or server channel, or set `CHANNEL_ID`. |
| `No Discord request seen in 60 s.` | Scroll or switch channels while it waits, then run again. |
| `Could not read channel ... (HTTP 403)` | You don't have permission to view that channel. |

## License

[MIT](LICENSE). This project is not affiliated with or endorsed by Discord Inc.
