# Account Backup

Take an instant, read-only backup of your entire Discord account — **profile, friends, servers, connections, OAuth apps, plus all open DM chats and shared media** — neatly organized into a single `.zip` archive.

No waiting days for Discord's official data package, and no third-party servers.

> [!WARNING]
> - **Automating a user account is against [Discord's Terms of Service](https://discord.com/terms).** Use at your own risk.
> - **Only paste code you have read.** Check [`account-backup.js`](account-backup.js) yourself before running it.

---

## Archive Structure

```text
discord-account-<username>-<id>.zip
├── index.html                    # Offline dashboard (links to every DM chat)
├── account.json                  # Full account metadata (profile, friends, servers, etc.)
└── dms/
    └── <dm-name>_<channel-id>/
        ├── chat.html             # Searchable offline chat viewer with local media previews
        ├── messages.json         # Raw message history for this DM
        └── media/                # Shared images, videos, and files from this DM
            └── <msg-id>_<filename>
```

## What it backs up

- **Profile & Relationships:** Username, display name, bio, friends, incoming/outgoing requests, and blocked users (with IDs).
- **Servers:** Every joined server's name, ID, and owner status.
- **Open DM Chats & Media:** Full message history (`chat.html` + `messages.json`) and shared attachments (`media/`) for every open DM and Group DM.
- **Connections & OAuth Apps:** Linked external accounts (Steam, GitHub, Spotify, etc.) and authorized third-party apps with their scopes.

## How to use

1. Open **[discord.com/app](https://discord.com/app)** in Chrome, Edge, or Firefox (or open DevTools in Discord Desktop).
2. Press **F12** (or **Ctrl + Shift + I**) → switch to the **Console** tab.
3. Copy all of [`account-backup.js`](account-backup.js), paste it, and press **Enter**.
   - If the browser blocks pasting, type `allow pasting`, press Enter, and paste again.
4. Wait for the download — unzip `discord-account-<username>-<id>.zip` and open `index.html` in your browser.

To stop early and still save everything collected so far into the `.zip`, run:

```js
window.__accountBackupStop = true
```

## Settings

At the top of [`account-backup.js`](account-backup.js):

| Setting | Default | Meaning |
|---|---|---|
| `INCLUDE_DM_CHATS` | `true` | Back up message history for open DMs & Group DMs. |
| `INCLUDE_DM_MEDIA` | `true` | Download shared attachments into each DM's `media/` folder. |
| `MAX_MESSAGES_PER_DM` | `0` | `0` = all messages per DM. Or set a cap like `1000`. |
| `MAX_MEDIA_MB` | `25` | Skip single attachments larger than this (MB) to keep browser memory safe (`0` = no limit). |
| `DM_IDS` | `[]` | Empty = all open DMs. Or specify `["123...", "456..."]`. |
| `INCLUDE_PRIVATE_FIELDS` | `false` | `true` includes your email and phone number in `account.json`. |
| `INCLUDE_CONNECTIONS` | `true` | Include linked external accounts. |
| `INCLUDE_OAUTH_APPS` | `true` | Include authorized third-party OAuth apps and scopes. |
| `PAGE_DELAY_MS` | `600` | Wait in ms between pages of 100 messages. |
| `MEDIA_CONCURRENCY` | `3` | Parallel CDN attachment downloads. |

## Safety

- **Talks only to Discord:** API calls go to `discord.com/api/v9/...` and media downloads go to `cdn.discordapp.com/...`.
- **Zero external libraries:** The `.zip` archive is built directly in your browser.
- **Never exposes your token:** Uses Discord's internal request module when available; if the fallback is used, the `Authorization` header stays in a local variable and is never printed or saved.
- **XSS-safe HTML:** All usernames, messages, and filenames are HTML-escaped.

## Troubleshooting

| Message | Fix |
|---|---|
| `Run this on discord.com.` | Open `discord.com/app` first. |
| `No Discord request seen in 60 s.` | Switch channels or scroll while it waits, then run again. |
| Large archive / slow download | Set `MAX_MEDIA_MB = 10` or `INCLUDE_DM_MEDIA = false`, or filter with `DM_IDS`. |

## License

[MIT](LICENSE). This project is not affiliated with or endorsed by Discord Inc.
