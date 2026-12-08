# Discord Tool Hub

Small, readable tools for Discord users and developers. Each tool lives in its own folder with its own README and license.

## Tools

| Tool | What it does | How you run it |
|---|---|---|
| [DM Wipe](0.dm-wipe/) | Deletes **your own** messages in one DM or group DM, however old they are. Counts first and asks before it deletes. | Paste into the browser console on discord.com |
| [Complete Quest](1.quest-done/) | Automatically completes Discord quests (Video, Game, Stream, Activity, and Achievement) in the background with anti-detection delays and auto-claim. | Paste into the console on Discord Desktop or discord.com |
| [Chat Export](3.chat-export/) | Exports any DM, group DM, or server channel to searchable HTML, Markdown, or JSON. Read-only. | Paste into the console on discord.com or Discord Desktop |
| [Server Cleaner](4.server-cleaner/) | Audits all your servers with message counts and lets you bulk-leave dead ones safely (dry run first). | Paste into the console on discord.com or Discord Desktop |
| [Asset Backup](5.asset-backup/) | Downloads all custom emojis, stickers, and soundboard sounds from a server as a `.zip`. | Paste into the console on discord.com or Discord Desktop |
| [Account Backup](6.account-backup/) | Exports your profile, friends, servers, open DM chats, shared media, connections, and OAuth apps into an organized `.zip`. | Paste into the console on discord.com or Discord Desktop |

## Ground rules for every tool

- **Short and readable.** If you're asked to paste a tool into a console, you should be able to read all of it first.
- **Safe by default.** Anything that deletes or changes data starts with a dry run and asks before it acts.
- **Talks only to Discord.** No other servers, no analytics, no updates downloaded from the internet.
- **Never exposes your token.** It is never printed, saved, or sent anywhere except discord.com.
- **Honest about risk.** Automating a user account is against [Discord's Terms of Service](https://discord.com/terms). Any tool that does this says so at the top of its README.

## Adding a tool

1. Create a folder named after the tool, for example `my-tool/`.
2. Put the code, a `README.md` (what it does, how to use it, safety notes, troubleshooting) and a `LICENSE` inside it.
3. Add a row to the table above.

This project is not affiliated with or endorsed by Discord Inc.
