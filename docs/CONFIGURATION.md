<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Configuration and reference

Every command, every setting in `config.json`, the web panel, Telegram messages, backups and Docker. For a first install follow [SETUP.md](SETUP.md); this page is the reference you come back to.

## Commands

| Command | What it does |
| --- | --- |
| `login [ACCOUNT] [--guard-file FILE]` | One-time sign-in, saves a login token. With `--guard-file` the Steam Guard code is made from the file (see below) |
| `login-qr` | Sign in by scanning a QR code with the Steam mobile app (see [QR login](#qr-login)). Nothing is typed |
| `doctor [--offline]` | Checks the setup and prints OK / WARN / FAIL per item. Exit code 1 when something failed. `--offline` skips the network checks |
| `run [--dry-run]` | Idle all saved accounts. `--dry-run` connects, shows the plan and exits |
| `farm-check ACCOUNT [--save-html FILE]` | Reads the card drops of one account and prints a summary (app IDs only). Plays nothing. `--save-html` stores the raw first badge page, mode `600`, so you can check it |
| `web-token [--new]` | Prints the access token of the web panel; `--new` replaces it |
| `backup [--out FILE]` | One encrypted file with the logins, settings and Rep4Rep data (see [Backup and restore](#backup-and-restore)) |
| `restore FILE [--yes]` | Puts a backup back. Without `--yes` it only lists what it would do |
| `notify-failure` | Sends the "service stopped" Telegram message (used by the systemd `OnFailure` unit) |
| `notify-test` | Sends one test message to your Telegram bot (see [Telegram messages](#telegram-messages)) |
| `notify-backup` | Makes one encrypted backup, sends it to your Telegram bot and deletes it from this machine (see [Backup file in Telegram](#backup-file-in-telegram-optional)) |
| `backup-verify FILE` | Asks for the backup password and checks that the file opens and is not damaged, then lists what is inside. Writes nothing, restores nothing (run it as `node bin/vsa-idle.js backup-verify FILE` on a server without the `vsa-idle` command) |
| `web-password [--remove]` | Sets (or removes) a user name and password for the web panel instead of the token |
| `status` | Saved accounts, days left on each login token, rotation state |
| `logout ACCOUNT` | Deletes the saved token of that account |
| `purge --yes` | Deletes `tokens.json`, `state.json`, the web token, the panel password hash and the cached game pictures |

Login tokens last a long time but not forever. `status` shows how many days are left.

## Configuration (optional)

Create `config.json` in the data directory (see [config.example.json](../config.example.json)):

```json
{
  "persona": "invisible",
  "accounts": null,
  "idle": { "mode": "all", "selectedApps": [], "batchSize": 32, "rotateHours": 6, "excludeApps": [] },
  "farm": { "enabled": false, "simultaneous": 32, "recheckMinutes": 15 },
  "web": { "enabled": false, "host": "127.0.0.1", "port": 8787, "allowedHosts": [], "artwork": true, "secureCookie": false, "rotateToken": true },
  "ui": { "language": "en", "timeZone": null },
  "accountSettings": {},
  "modules": []
}
```

| Key | Meaning |
| --- | --- |
| `persona` | How you appear on Steam, like the status menu in the Steam client: `invisible` (default), `online`, `away` or `offline`. Changeable in the panel while running |
| `accounts` | `null` = every saved account, or a list of login names |
| `idle.mode` | `all` = rotate the whole library (default), `selected` = rotate only `idle.selectedApps` |
| `idle.selectedApps` | app IDs to rotate when `mode` is `selected` (at least one), played in the order you list them |
| `idle.batchSize` | games played at once, 1 to 32 (Steam's limit) |
| `idle.rotateHours` | hours per batch, 0.5 to 168 |
| `idle.excludeApps` | app IDs that must never be idled or farmed |
| `farm.enabled` | `true` turns card farming on (default `false`) |
| `farm.simultaneous` | games played at once while farming, 1 to 32 |
| `farm.recheckMinutes` | how often the drops are read again, 5 to 360 |
| `web.enabled` | `true` starts the web panel (default `false`) |
| `web.host` / `web.port` | where the panel listens, default `127.0.0.1:8787`. Keep the loopback address unless you know why not |
| `web.rotateToken` | `true` (default) makes a new access token at every start; `false` keeps the token until `web-token --new`. Ignored when a panel user name and password are set |
| `web.artwork` | `true` (default) shows game pictures in the panel, `false` keeps letter tiles and makes no image requests |
| `web.allowedHosts` | extra host names the panel answers to (only needed behind a reverse proxy) |
| `web.secureCookie` | `false` (default). Set `true` only if you always open the panel through `https://` (a TLS proxy or `tailscale serve`): the session cookie then gets the `Secure` flag and a browser will not send it over plain http. Leave it off if you also use an SSH tunnel to `http://127.0.0.1:…`, because Safari does not accept `Secure` cookies there |
| `ui.language` | panel language: `en` (default), `pl`, `de`, `ru`, `es`, `fr`. Changeable in the panel (Settings) |
| `ui.timeZone` | time zone name such as `Europe/Warsaw`, or `null` until you choose one (the panel asks). Changeable in the panel |
| `accountSettings` | per login name, any of `persona`, `farmEnabled`, `rotateHours`, `batchSize`, `mode`, `selectedApps` (own games, same meaning as in `idle`); a missing key means the global value. Changeable in the panel (Games: pick an account; Settings, Accounts) |
| `modules` | folders of panel add-ons, see [Modules](MODULES.md) |

Two environment variables exist for containers: `VSA_IDLE_WEB=1` turns the panel on and `VSA_IDLE_WEB_HOST=0.0.0.0` sets the address it listens on (see [Docker](#docker)). `VSA_IDLE_DIR` moves the data directory.

A broken config stops the program with a clear message instead of guessing.

## Games and rotation

- **Whole library** (`"mode": "all"`): every game you own is rotated, minus `idle.excludeApps`.
- **Chosen games** (`"mode": "selected"`): only the app IDs in `idle.selectedApps` are rotated, in the order you list them. IDs the account does not own are skipped.
- **Rotation time** (`idle.rotateHours`, 0.5 to 168): how long one batch plays before the next one starts. With `batchSize` 1 the games play one at a time; with 32 up to 32 play together. If there are fewer games than the batch size, they all play together and nothing rotates.

In the [web panel](#web-panel) the Games page edits the same keys: pick the mode, tick games from a library (a search box and "Select shown" help with big libraries), pick a time preset or type your own, set the batch size and save. A line under the form tells you what you will get, for example "19 games in 5 batches of up to 4, each plays 6 h, a full cycle takes 30 h". The change is written to `config.json`, applies at once and restarts the rotation from the first batch. These settings are shared by all accounts. Only these keys (`mode`, `selectedApps`, `batchSize`, `rotateHours`, `excludeApps`) can be changed on this page; farming has its own page (below), the status switch is on the Overview page, and `accounts` and `web` can only be edited in `config.json`.

While card farming has games with drops left, farming takes priority; the rotation runs when there is nothing left to farm.

## Card farming

With `"farm": { "enabled": true }` (or the switch on the panel's **Farming** page, which takes effect at once and writes the same `config.json` keys) the daemon reads your profile's badge page (`steamcommunity.com`) and plays the games that still have card drops left, most played first, up to `farm.simultaneous` at once. It reads the page again every `farm.recheckMinutes`, so finished games drop out. When no drops are left it plays the normal rotation, and it looks again at the next rotation.

How it gets the page: after login, `steam-user` hands over web session cookies. They are kept **in memory only**, are sent only to `steamcommunity.com`, are never logged and never written to disk. When Steam stops accepting them, the daemon asks for new ones.

Two things to know before you rely on it:

1. The badge page layout (a block per game, a `/gamecards/<appid>` link, the texts "N card drops remaining" and "X hrs on record"). The parser follows the layout of a real badge page, but Steam can change that page. Run `vsa-idle farm-check ACCOUNT` to see what it reads. If it reports no game rows or obviously wrong counts, run it again with `--save-html page.html` and compare the file with what the parser expects (`src/badges.js`).
2. The playing rule: every game with drops left is played at the same time (up to the limit). If your cards drop more slowly than expected, lower `farm.simultaneous`.

Cards are not sold or crafted. They stay in your inventory.

The Farming page shows, per account, the games that still have drops (most recorded hours first), how many drops each has, whether it is being played right now or waits in the queue, and when the badge page was last read. Its numbers come from the same badge page, so they are only as reliable as the parser (see the first point above).

## Many accounts at once (`login-all`)

If the R4R bot already keeps `steam-passwords.json` and `steam-2fa.json` on this machine, one command signs in every account that is not signed in yet:

```
vsa-idle login-all --passwords-file ~/.config/r4r/steam-passwords.json --guard-file ~/.config/r4r/steam-2fa.json
```

Options: `--only LOGIN,LOGIN` (just these), `--delay SECONDS` (pause between logins, 30 by default, 5 to 600), `--force` (sign in again even if a login is saved). Each password and Guard secret is read, used for one login and dropped; only the login token is saved, nothing is printed except masked names. Accounts without an authenticator secret in the file, or with e-mail Steam Guard, are skipped (use `login` for those). If Steam asks for a pause (rate limit), the command stops; wait about 30 minutes and run it again, the accounts that are already signed in are skipped. Each login gives up after 90 s without an answer from Steam and the command goes on with the next account (the clock stops while a Guard code is being read). It runs in the terminal only. The web panel never asks for a password or a code.

## Steam Guard from a file

`vsa-idle login ACCOUNT --guard-file FILE` reads the `shared_secret` of that account from a JSON file, makes the current code for the login and forgets the secret again. The file must have the format used by the R4R bot's Steam Guard tool (`~/.config/r4r/steam-2fa.json`):

```json
{ "account": { "shared_secret": "<base64>", "identity_secret": "...", "revocation_code": "..." } }
```

Only `shared_secret` is read. vsa-idle never copies, logs or stores it, and the file is not changed. The password is still typed by you (hidden input). If Steam asks for an e-mail code instead of an authenticator code, you are asked to type it. If the code is rejected the login stops with a hint about the computer's clock instead of retrying. The code algorithm is checked in the tests against the separate `steam-totp` package, which is not a dependency of this project. This was not tried against a live account by the author yet.

## Game pictures

With the panel on, games are shown with their store header picture. **Your browser never fetches them.** The vsa-idle process downloads each picture once from Steam's public image servers (`shared.fastly.steamstatic.com`, with `cdn.cloudflare.steamstatic.com` as a second address), keeps it in `artwork/` in the data directory and serves it to the panel from the panel's own address. The request is a plain `GET` for `.../apps/<app id>/header.jpg`: no cookies, no login, no account name, no referrer. The image server therefore sees your IP address and the app IDs of the games shown in the panel, which Steam already knows about your account. Only JPEG files up to 400 KB are accepted and redirects are not followed. If a picture cannot be found, the game keeps its letter tile.

**Account pictures** work the same way: the account's profile picture hash (public data that Steam sends to the program for the account itself) is used for a plain `GET` of `https://avatars.<fastly|akamai|cloudflare>.steamstatic.com/<hash>_medium.jpg`, cached in `artwork/`, and shown as a round picture next to the account name; without it the account gets a coloured circle with its first letter. The image server sees your IP address and the picture hashes of your accounts. Only JPEG files up to 100 KB are accepted. `"web": { "artwork": false }` turns both off.

Set `"web": { "artwork": false }` to turn this off completely. `vsa-idle purge --yes` deletes the cached pictures. The image addresses were written from memory and **have not been checked against the live servers yet**.

## Your own tab icon

The panel shows a built-in icon (a ring with a dot) in the browser tab. To use your own picture, put a file named `icon.png`, `icon.jpg`, `icon.webp` or `icon.ico` (up to 512 KB, square works best) in the data folder, next to `config.json`, and reload the page. The same picture is shown, round, in the sidebar, on the sign-in page and in the top bar. For a round tab icon too, use a PNG with transparent corners. Only real image files are accepted. If a zip of this program came with a ready icon in a folder called `extras`, copy it into the data folder: on Linux `cp extras/icon.png ~/.config/vsa-idle/icon.png`, in Windows PowerShell `Copy-Item extras\icon.png $env:APPDATA\vsa-idle\icon.png` (run `vsa-idle doctor` to see your data folder; with `VSA_IDLE_DIR` set it is that folder). The `extras` folder is ignored by git. The file stays on your machine; it is not part of the repository, so do not add pictures you do not own to a public fork.

## Language, time zone and clock

The first time you open the panel after signing in, it asks for a **time zone** (the browser's zone is suggested; there is no default on purpose) and a language. The choice is saved in `config.json` (`ui`) and applies to everyone who opens this panel; change it later under **Settings**. The Overview shows the current time in that zone before the greeting: night until 05:00, morning until 12:00, afternoon until 18:00, evening after that. Languages: English (main), Polski, Deutsch, Русский, Español, Français. Everything on the page is translated, including modules that bring their own texts (the R4R page does). Messages that come from the program itself (errors from the server, log lines, the terminal) stay in English. The translations were written without a native-speaker review; corrections are welcome (`src/web/public/i18n.js`, English sentence = key).

## Statistics

The **Statistics** page shows game hours per day for 7, 14, 30 or 90 days (the Period box; up to 90 days are kept) and totals per account. The tabs **This machine** (free disk space of the data folder, free memory without cache, uptime, load, and the automatic backup status; read locally, nothing is sent) and **Free on Steam** are separate tabs of their own. "Game hours" add up the hours of every game that was played: two games for one hour are 2 game hours. Once a minute, while an account is online, the program adds that minute to a counter in `stats.json` (private directory, mode `600`, last 90 days kept). Only counters are stored, under the masked login the program uses internally (`va***d`); the panel shows the public Steam profile name instead. Nothing is sent anywhere. A day is a calendar day in the time zone you chose (UTC before that). It only counts while the panel is enabled, and not from before this version.

## QR login

```
vsa-idle login-qr
```

shows a QR code in the terminal. In the Steam mobile app open Steam Guard, choose "Sign in with QR code" and scan it, then approve. No password and no Steam Guard code is typed anywhere, and only the resulting login token is saved (like `login`). The code expires after about three minutes. It uses `steam-session` (same author as `steam-user`) and `qrcode-terminal` to draw the code.

### From the web panel (Add account)

With the web panel on, the **Add account** page does the same QR sign-in in the browser: **Show QR code**, scan it in the Steam app, approve. The server asks Steam for the code and sends the page only the picture (as squares), the progress and a masked name; the login token and the full login name never reach the page. The new account starts idling at once, without a restart. If the account was already running, only its login is renewed. If `accounts` in `config.json` is a list that does not contain the new account, it runs now but will not start after a restart (the page says so). One sign-in at a time, about three minutes to approve, **Cancel** stops it. The page still never asks for a password or a Steam Guard code: accounts that are not in the Steam app on your phone are signed in from a terminal (`login`, `login-all`). With the panel on, `vsa-idle run` also starts with no saved logins, so a first account can be added from the page.

Status: the QR flow is covered by tests with a fake Steam session; it has not had a long live run yet.

## Backup and restore

`vsa-idle backup` writes one file (`vsa-backup-YYYYMMDD-HHMM.vsabak`, or the name after `--out`) with everything you would miss after losing the server: the login tokens, `config.json`, rotation state, statistics, goal counters and the panel password hash of vsa-idle, the Rep4Rep bot's `~/.config/r4r` folder (passwords, Guard secrets, panel switches), and the bot's `config.json` and `steamprofiles.db`. It asks twice for a password (at least 8 characters, hidden). The file is encrypted with it (scrypt key, AES-256-GCM); without the password it cannot be read, and a wrong password or a changed file is refused. The file is never overwritten and is created with mode `600`. Nothing is sent anywhere. Keep it away from the server it came from.

`vsa-idle restore FILE` lists what the backup holds and changes nothing. Stop the service first (`sudo systemctl stop vsa-idle r4r-bot.timer`), then run `vsa-idle restore FILE --yes`. A file that already exists is kept next to the new one as `<name>.before-restore`. The backup can only write the known file names inside the known folders; a crafted file cannot write elsewhere. Start the service again afterwards.

The panel web token (`web-token`) is not part of the backup; it is made again on the new machine.

### Automatic backup

Off by default. `"backup": { "auto": true, "password": "at least 8 characters", "everyDays": 1, "keepDays": 7, "dir": null }` in `config.json` makes the program write the same encrypted file by itself, every `everyDays` days (default 1), into `dir` (default: the `backups` folder next to your data). Each backup goes into its own folder named after the day, `VSA Core - 28.11.2026/` (the date in the panel time zone, `dd.mm.yyyy`), and backups **older than `keepDays` (default 7) are deleted automatically** by the age in their file name; the newest one is never deleted, even when the service was stopped for a long time. An optional `"keep": 10` also caps the number of files. Only files named `vsa-backup-YYYYMMDD-HHMM.vsabak` (time in UTC) are ever deleted, and a day folder only when it is empty. Because nobody can type a password at 3 a.m., it is read from `config.json`: the file is protected against losing or copying **the backup file alone**, not against someone who can also read `config.json` (mode `600`). The panel's Statistics page shows the last backup and the next one; a failed backup is logged once and, with Telegram on (`system`), reported once. Copy the files off the server from time to time: a backup on the same disk does not survive losing the disk.

## Goal hours and active hours

- **Active hours:** idle only between two times, for example `22:00` to `07:00` (the window may cross midnight). Panel: Settings, "Active hours" for everyone, and "Active from / until" per account. In `config.json`: `"idle": { "activeHours": { "from": "22:00", "to": "07:00" } }` or per account in `accountSettings`. The clock is the panel time zone (UTC until you choose one). Outside the window the account stays signed in and is shown as "Outside active hours"; the check runs once a minute. An account you paused by hand is never resumed by the schedule, but a manual resume outside the window is paused again within a minute.
- **Goal hours:** `"accountSettings": { "login": { "goals": { "730": 500 } } }`, or in the panel Settings, "Goal hours per game" (`730: 500, 440: 100`). When the account has played that game for that many hours, the game is no longer idled on that account (and not farmed for cards either) and, with Telegram on, you get a message. **Hours are counted by this program from the minutes it played the game** (one minute per minute the account was online with the game in its playing list), starting when the goal was set; Steam's own playtime cannot be read, so hours played before are not included. Counters are kept in `goals.json`. - **Hour limit for a whole account:** `"accountSettings": { "login": { "stopAfterHours": 100 } }`, or in the panel Settings, "Stop the account after (hours)" (and on the Overview: select accounts, type the hours, "Stop accounts after these hours"). After that many hours of idling (counted by this program, only while the account is online and playing) the account stops playing but stays signed in, shown as "Hour limit reached", and Telegram tells you (`goals`). Raise or remove the limit to continue; a manual Resume is undone within a minute while the limit is reached. Removing the limit resets its counter. On the Overview, "Stop the games above after these hours" sets a goal for the app IDs in the box on every selected account (existing goals are kept).
- A game only counts while it is being played: with many games and rotation, use "selected" games (Games page or the "Only Counter-Strike" button on the Overview) so the game is always in the batch. Raising a goal re-opens it.

## Panel: search, selection and bulk actions

The Overview has a search box, a filter (all, playing, paused, need attention) and an order (as started, name, problems first, login expiring soonest). Tick accounts (or "Select shown") to get a bar with: Pause, Resume, "Only Counter-Strike" (app 730), "Whole library", and "Only these games" (type app IDs). The game buttons write per-account settings, the same as the Games page. Each account also shows how many days its login token is still valid, and has a **Remove** button (two clicks) that stops the account and deletes its saved login from this machine.

## Notes and groups

Settings, per account: **Group** (up to 24 characters) and **Note** (up to 200). They are shown on the account's card on the Overview, and the search box on the Overview also searches them (type a group name to see only that group; then "Select shown" and use the bulk bar). Stored in `accountSettings` in `config.json`; they change nothing about idling.

## Free offers on Steam

Off by default. `"freeGames": { "enabled": true, "country": "pl" }` makes the program read the public "specials" list of the Steam store (`store.steampowered.com/api/featuredcategories`, one anonymous request about every 6 hours, no cookies, no account data) and list the games that are **100% off** on the Statistics page. With Telegram on (`notify.telegram.freeGames`), every new one is sent as its **own message** with the store link (at most 5 per check, never the same game twice). 100% off can mean "free to keep" or "free for a while": the program cannot tell, check the store page. It never claims or buys anything. `vsa-idle free-games` prints the list once, which also shows whether the page can still be read: **this was not checked against the live store by the author**, so if Steam answers in another shape, the panel says "unexpected answer" instead of an empty list.

## Telegram messages

Optional and **off by default**. When on, the program sends plain text to **your own** Telegram bot: an alert when something needs you, and a short daily summary. Nothing is sent unless `notify.telegram.enabled` is `true`.

What a message can contain: account names (the public Steam profile name, or the masked login `ab***d` when `profileNames` is `false`), counts, hours, and for the Rep4Rep report the reason words of comments that were not posted (for example `contains "http://"`). Never a login token, a password, a Steam ID, a full login name, a game list or the text of a comment. The only host contacted is `api.telegram.org`. New messages in 0.20.0: "Automatic backup failed", "Disk almost full" (below 10% or 1 GB free, once a day; both with `system`), one message per new free game (`freeGames`), and "Rep4Rep: no comments" when the bot posted nothing for `rep4repStaleHours` (default 48, `0` = off; at most once a day). The bot token is stored in `config.json` (file mode `600`); `config.json` has no other secrets.

#### Backup file in Telegram (optional)

`"sendBackup": true` inside `notify.telegram` (default `false`; needs `backup.password`, which is the passphrase of the file) makes the program send **one encrypted backup a day** to your own conversation with the bot, at `backupAt` (default `"22:00"`, in the panel's time zone). Each time the backup is made, sent and **deleted from the machine right after** (also when the sending failed, so no copy stays on the server; a failure is retried after 30 minutes, three times a day at most, then one message tells you). With `sendBackup` on, the local `backup.auto` schedule is not used. The message carries the file and, as a hidden "spoiler" text, the passphrase (`"backupWithPassphrase": false` leaves it out). That is convenient, but it also means that anyone who can read your chat has both the file and its passphrase, so the encryption then protects only against someone who sees the file alone (for example a leaked copy). The file is **not a ZIP**: it opens only with `vsa-idle restore FILE` on a machine with vsa-core. It holds your login tokens and the Rep4Rep data.

The panel's **This machine** page has the button **Send backup to Telegram now**, and `vsa-idle notify-backup` does the same from the terminal (both work with Telegram on and `backup.password` set, whatever `sendBackup` says). Telegram bots accept files up to 50 MB (the program stops at 45 MB). Only a file called `vsa-backup-*.vsabak` is ever sent. The daily summary defaults to `22:00` too. If the last backup that reached Telegram is 2 or more days old (and `system` messages are on), you get one warning a day: "No backup for N days". Nothing is warned before the first backup was ever sent. Leftovers of hand edits (`*.bak`, `*.before-*`, `*.old`, `*.tmp`, `*~`) in the Rep4Rep folder are never put in a backup.

Set up:

1. In Telegram open **@BotFather**, send `/newbot`, choose a name, and copy the token it gives you (`123456789:AA...`).
2. Open your new bot and press **Start** (a bot can only write to you after you did).
3. Find your numeric chat ID, for example by sending any message to the bot and opening `https://api.telegram.org/bot<TOKEN>/getUpdates` in your browser. Look for `"chat":{"id":123456789`. Do not share that address, it contains your token.
4. Add to `config.json`:

```json
"notify": {
  "telegram": {
    "enabled": true,
    "botToken": "123456789:AA...",
    "chatId": "123456789",
    "panelUrl": "https://your-panel-address/",
    "problems": true,
    "startup": true,
    "farmDone": true,
    "rep4rep": true,
    "profileNames": true,
    "dailySummary": "22:00",
    "offlineMinutes": 30,
    "tokenExpiry": true,
    "goals": true
  }
}
```

5. Run `vsa-idle notify-test`. A test message should arrive. Then restart the service.

The messages (English or Polish, following the panel language; formatted with bold names and symbols):

| Message | When |
| --- | --- |
| Problem alert | An account is signed out (Steam no longer accepts the saved login), or has been disconnected for `offlineMinutes`. One message per problem, and one when it is back |
| All cards farmed | An account that was farming has no card drops left (with how many there were and how long it took). Not sent when farming is switched off or the drops could not be read |
| Rep4Rep report | After a Rep4Rep bot run in which something happened: comments posted per account (and today's count against the daily limit), comments **not** posted by the comment filter with the reason words, refused submissions, lost sessions, an aborted run. A quiet run sends nothing. The same problem is not repeated for 6 hours |
| Login expires soon | A login token has 14, 7, 3 or 1 day(s) left (one message for all accounts that crossed a threshold; sign in again with the QR code before it runs out). Setting `tokenExpiry` |
| Goal reached | A game reached its goal hours on an account (see [Goal hours](#goal-hours-and-active-hours)). Setting `goals` |
| Service stopped | systemd gave up restarting vsa-idle (needs the `OnFailure` unit, see [Run as a service](SETUP.md#6-run-it-as-a-service)) |
| Start | The program started |
| Daily summary | Once a day: accounts connected, accounts that need attention, game hours today and yesterday, the top accounts of the day, card drops left |

Every message ends with a link to the panel when `panelUrl` is set.

| Setting | Meaning |
| --- | --- |
| `panelUrl` | The `https://` address you open the panel with; it is added to the end of every message. `null` for no link |
| `problems`, `startup`, `farmDone`, `rep4rep`, `tokenExpiry`, `goals` | Switch one kind of message on or off |
| `profileNames` | `true`: account names are the public Steam profile names. `false`: only masked logins like `ab***d` |
| `dailySummary` | Time of day (24 hours, in your panel time zone, UTC until you choose one). `null` turns the summary off |
| `offlineMinutes` | 5 to 1440 |

At most 20 messages per hour are sent by vsa-idle. The day of the last summary is kept in `notify-state.json`, together with what the Rep4Rep bot last reported. The Rep4Rep bot runs as its own short process (every hour); it reads the same `notify.telegram` block and sends its own report, so it needs vsa-core's `src` folder next to it (as in this repository). Statistics for the summary are collected whenever Telegram messages are on, even with the panel off.

Status: the test message, the start message, the daily summary and the backup file have been used on a real server. The login-expiry message, the goal message and the service-failure message are covered by tests with fake servers only. The profile name in the Rep4Rep report comes from the Steam community page of the account and falls back to the masked login when it cannot be read.

## Web panel

Set `"web": { "enabled": true }` in `config.json` and start `vsa-idle run` (or the service). The panel listens on `127.0.0.1:8787`, which means **only programs on the same machine can reach it**.

**On Windows (or any desktop):** open `http://127.0.0.1:8787/` in your browser.

**On a VPS:** do not open the port to the internet. From your own computer, tunnel it over SSH and open the same address locally:

```bash
ssh -L 8787:127.0.0.1:8787 USER@YOUR_VPS
# then browse to http://127.0.0.1:8787/ on your own computer
```

The first visit asks you to sign in. There are two ways, and you pick one:

- **Access token (default).** A new token is made **every time vsa-idle starts** (`web.rotateToken`, on by default) and is printed in the terminal where it runs (not when output goes to a pipe or a service journal). Print the current one with `vsa-idle web-token`. Set `"web": { "rotateToken": false }` to keep one token until you replace it with `web-token --new`.
- **User name and password.** `vsa-idle web-password` asks for a user name and a password (at least 10 characters, typed hidden, twice) and saves them as a salted scrypt hash in `web-auth.json` (mode `600`). After a restart the panel asks for them and the token no longer works anywhere, so there is no token to look up. `vsa-idle web-password --remove` goes back to the token. This password is for the panel only and has nothing to do with your Steam password.

```bash
vsa-idle web-token          # shows the current token
vsa-idle web-token --new    # replaces it; restart vsa-idle afterwards
vsa-idle web-password       # set a panel user name and password
```

What protects it:
- it is off by default and binds to loopback by default;
- every API call needs a session opened with the token (256 random bits, constant-time comparison, wrong tokens are rate limited); the browser session is an `HttpOnly`, `SameSite=Strict` cookie that is **not** the token and lives in memory only;
- the `Host` header must be `localhost`, `127.0.0.1`, `[::1]` or one of `web.allowedHosts` (stops DNS rebinding);
- pause, resume and every settings change are JSON `POST`s whose `Origin` must be the panel itself (stops other websites from clicking for you);
- strict Content-Security-Policy, no external scripts, fonts or images, all data shown as text, no cookies or storage beyond the session cookie, no telemetry.

The panel remembers nothing in the browser: the theme (system, light or dark) is chosen again on each visit, and the only cookie is the session cookie.

Steam Guard codes are on the **2FA** page (tiles with a **Copy code** button, the code itself is never displayed). Account names in the panel are public Steam profile names, never logins.

What it deliberately does not do: **you cannot enter a Steam password or a Steam Guard login code in it, now or in later versions** (the one-time activation code of the optional [2FA page](MODULES.md#2fa-page-opt-in-module) is the only code typed here). (The optional panel password above protects the panel itself.) Signing in stays in the terminal (`vsa-idle login`), so a password never travels through a browser or an HTTP connection. The panel shows masked login names (`va***d`) and app IDs only.

If you set `web.host` to a non-loopback address, the panel speaks plain HTTP: anyone on that network path can read the token as you type it. Use an SSH tunnel, or a reverse proxy with TLS in front, and list its host name in `web.allowedHosts`.

## Docker

```
docker compose build
docker compose run --rm vsa-core node bin/vsa-idle.js login-qr
docker compose up -d
docker compose exec vsa-core node bin/vsa-idle.js web-token
```

The data directory is the volume `vsa-core-data` (mounted at `/data`). The container runs as the unprivileged `node` user with a read-only file system and no extra capabilities, and the panel port is published on `127.0.0.1:8787` of the host only; use an SSH tunnel from other computers. Inside the container the panel has to listen on `0.0.0.0`, which `VSA_IDLE_WEB_HOST` sets (you will see the non-loopback warning in the log; it is expected there). For the R4R page, the image contains `r4r/panel-module`; run `module enable r4r` in the container. The bot itself (its hourly runs, `steamprofiles.db`) is not started by this image; the panel and the bot must share the control folder (`R4R_CONTROL_DIR`) and the bot's data folder, so mount both. **The Docker files have not been built or run by the author yet.**

## Security notes

- The saved token is equivalent to being signed in on that account until it expires. Keep the data directory private, back it up only to places you trust, and never post it.
- Windows does not honor POSIX file modes; restrict the folder with Windows permissions instead.
- Runtime dependencies: `steam-user`, `steam-session` (QR login; also a dependency of `steam-user`) and `qrcode-terminal` (draws the QR code, no dependencies of its own).
- `steam-user` pulls in `adm-zip` and `protobufjs`, and some of the versions it asks for have published advisories. This project pins patched versions through npm `overrides`. That combination passes the tests and is what the project runs with on a live server. If login or idling fails right after install, remove the `overrides` block from `package.json`, run `npm install`, and open an issue.
- Report security problems privately, see [SECURITY.md](../SECURITY.md).
