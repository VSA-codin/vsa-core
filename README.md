<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# VSA Core (vsa-idle)

**VSA Core** is one project with two parts in one folder: the idler (command `vsa-idle`) with its web panel "Control center", card farming and, since 0.32.0, the Rep4Rep comment bot built in (see [Rep4Rep bot](#rep4rep-bot-built-in)). The `r4r/` folder only keeps shared libraries and the Steam Guard tools. Names of the command and of the data directory are unchanged.

A small, privacy-first Steam game idler and card farmer for headless servers (VPS). It keeps your Steam account "playing" your library in the background, rotating through it in batches so every game collects hours, and can farm trading card drops.

Written from scratch by VSA, MIT licensed. Discord: `._vsa`

> **Unofficial and automation-based.** Not affiliated with Valve. Automating an account can break Steam's rules and put the account at risk. Use it only on accounts you own, at your own responsibility.

## Status: v1.0.0 (early)

**What works in this version**
- Signs in once, then runs unattended with a saved login token (your password is never stored).
- Idles your owned **games** (not DLC, tools or soundtracks) in batches of up to 32, rotating every few hours. A restart does not skip or repeat a batch.
- **Choose what rotates and how often (new in 0.4.0).** Rotate the whole library, or only the games you pick, and set the time per batch. Both can be changed in the web panel without restarting. See [Games and rotation](#games-and-rotation).
- Several accounts in one process.
- **Trading card farming (new in 0.2.0, off by default).** Reads which games still have card drops left and plays those first; when none are left it goes back to the normal rotation. See [Card farming](#card-farming).
- **Web panel (off by default).** A local page with an overview of every account (status, a timeline of the rotation with a countdown to the next change, the games playing, card drops left), a Steam status switch (Online, Away, Invisible, Offline), a Games form and a filterable log; it can pause and resume each account. New design in 0.5.0 with a light and a dark theme and a phone layout. See [Web panel](#web-panel).
- **Farming page in the panel (new in 0.7.0).** Turn card farming on or off, set how many games at once and how often the drops are read, and see per account which games still have drops and which of them are being played right now.
- **`vsa-idle doctor` (new in 0.7.0).** One command that checks Node, the data folder, `config.json`, the saved logins and (online) whether Steam and the picture servers answer from your machine. Prints no secrets.
- **Steam Guard code from a file (new in 0.7.0).** `vsa-idle login ACCOUNT --guard-file FILE` makes the code from an authenticator secret that already exists on the machine, so you do not have to look it up. See [Steam Guard from a file](#steam-guard-from-a-file).
- **Clock, greeting and languages (new in 0.10.0).** The top of the Overview shows the time in your time zone and a greeting that follows it (night, morning, afternoon, evening). The panel asks once for a time zone (there is no default) and speaks English, Polish, German, Russian, Spanish or French. See [Language, time zone and clock](#language-time-zone-and-clock).
- **Statistics (new in 0.10.0).** Game hours per day and per account, counted on your machine only. See [Statistics](#statistics).
- **Settings per account (new in 0.10.0).** Steam status, card farming, rotation time and games at once can differ per account.
- **QR login (new in 0.10.0, also in the panel since 0.15.0).** `vsa-idle login-qr` signs in by scanning a code with the Steam mobile app: nothing is typed. The panel's **Add account** page does the same in the browser. See [QR login](#qr-login).
- **Docker (new in 0.10.0).** A `Dockerfile` and `docker-compose.yml`. See [Docker](#docker).
- **Rep4Rep bot built in (new in 0.32.0).** Accounts signed in by QR code can post Rep4Rep comments; nothing but the API key and a switch per account is stored. See [Rep4Rep bot](#rep4rep-bot-built-in).
- **Modules (new in 0.9.0).** Other tools add pages to the panel; the 2FA page ships in this folder. See [Modules](#modules-other-tools-in-the-same-panel).
- Optional exclude list, invisible profile by default, pauses when you start a game yourself.

**What it does not do yet**
- It does **not** sell cards, craft badges or turn cards into gems (and will not).
- **Nothing in this version has been verified against the live Steam network by its author yet.** That is most important for card farming, which depends on the layout of Steam's badge page. The web panel was tested against a fake controller and in a headless browser, not with a live Steam session. Run `vsa-idle run --dry-run` and `vsa-idle farm-check ACCOUNT` first (see below).

## What it will never do to your account

It plays games, sets your online state and reads your library. That is all it asks of Steam, with one optional exception (since 0.35.0): you can let accounts you pick join **the project's own Steam group** from the panel's *Steam group* page. That happens only when you press *Join*, never by itself, for no other group (see [Steam group](#steam-group-optional)). It does **not** follow curators, add friends, send messages, trade, redeem keys or change your profile, and there is no chat-command interface that others could use. A test (`test/guarantees.test.js`) fails if code calling any other Steam function is added without changing an allow-list in plain sight, and it pins the group join to one file and one button. This covers vsa-idle's own code; the `steam-user` library it builds on is a dependency you should read about on its own page. The longer plan, with what is deliberately left out, is in [docs/ROADMAP.md](docs/ROADMAP.md).

## Privacy by design

There is no telemetry, no analytics and no server run by the maintainers. The only network traffic is between your machine and Steam: the Steam connection itself, `steamcommunity.com` (card farming), `store.steampowered.com` only if you turn on `freeGames` (see [Free offers](#free-offers-on-steam)), and, if you leave `web.artwork` on, Steam's public image servers for game pictures and account pictures in the panel. See [Game pictures](#game-pictures). Two optional exceptions, **off by default**: the bundled [Mail backup](#mail-backup-opt-in-module) module, which talks to the SMTP server you configure, and messages to your own Telegram bot, only if you fill in `notify.telegram` yourself (see [Telegram messages](#telegram-messages)). A test pins down that only `src/notify.js` may talk to Telegram. The optional bundled modules (off by default, see [Bundled optional modules](#bundled-optional-modules-new-in-0330)) add three more hosts, each only while its module is enabled: `store.steampowered.com` (Store Explorer), `api.steampowered.com` (News Watch) and `steamcommunity.com` (Card Market).

| What | Where | Protection |
| --- | --- | --- |
| Login token (refresh token, **not** your password) | `tokens.json` in the data directory | directory `700`, file `600`, atomic writes |
| Rotation state (batch number and time) | `state.json` | same |
| Optional settings | `config.json` | no secrets in it, except the Telegram bot token if you turn Telegram messages on (the file is `600`) |
| Panel user name + password (only if you set them) | `web-auth.json` | scrypt hash, never the password; file `600` |
| Game pictures (only with the web panel) | `artwork/` | directory `700`, files `600`; removed by `purge` |

- **No password on disk.** You type it once into `vsa-idle login` (hidden input); Steam returns a token, and only the token is saved.
- **No Steam Web API key needed.** The game list comes from your own Steam session.
- **Nothing cached by the library.** `steam-user` runs with its data directory disabled, so no extra files are written.
- **Masked logs.** Login names appear as `va***d` in logs, the terminal and `stats.json`. The panel shows the name from the Steam profile instead (public data, kept in memory only). Tokens and passwords are never logged.
- **Invisible by default.** Friends do not see you as "In-game". Change the status (Online, Away, Invisible, Offline) on the panel's Overview page or with `"persona"` in the config. With Online, friends can see the games you idle. `away` and `offline` have not been tried against live Steam; `invisible` is the one this project was written around.
- **Delete everything:** `vsa-idle purge --yes`, then `vsa-idle logout ACCOUNT` and "Sign out of all other devices" in Steam account settings.

Data directory: `~/.config/vsa-idle/` (Linux/macOS), `%APPDATA%\vsa-idle\` (Windows), or the path in `VSA_IDLE_DIR`.

## What is in this folder

| Folder | What it is |
|---|---|
| `bin/`, `src/` | the idler and the web panel (this README) |
| `r4r/` | shared libraries of the built-in Rep4Rep bot (API client, comment filter) and the Steam Guard tools used by the 2FA page; Steam Guard secrets stay in `~/.config/r4r` |
| `docs/` | roadmap and the checklist for verifying things on real accounts |

The Rep4Rep bot runs inside the main process and uses the web session of an account that is already running; it stores no password, cookie or database.

Tests: `npm test` in this folder runs everything (`node --test`).

## Requirements

- Node.js 22.13 or newer from an LTS line: 22, 24 or 26 (Node.js 20 is end of life; `package.json` `engines` says so; `vsa-idle doctor` checks it)
- A Steam account (Steam Guard is supported: email or authenticator code)

## Quick start on a VPS

```bash
git clone https://github.com/VSA-codin/vsa-idle.git
cd vsa-idle
npm ci --omit=dev
node bin/vsa-idle.js login            # asks for login, password and Steam Guard code
node bin/vsa-idle.js run --dry-run    # connects, prints the plan, plays nothing
node bin/vsa-idle.js run              # starts idling (Ctrl+C to stop)
```

If you currently use ArchiSteamFarm on the same account, **stop it first** (`sudo systemctl disable --now asf`). Two clients on one account kick each other.

### Run as a service (systemd)

Edit `USER`, the project path and the Node.js path (`command -v node`) in [deploy/systemd/vsa-idle.service](deploy/systemd/vsa-idle.service), then:

```bash
sudo cp deploy/systemd/vsa-idle.service /etc/systemd/system/
sudo nano /etc/systemd/system/vsa-idle.service
sudo systemd-analyze verify /etc/systemd/system/vsa-idle.service
sudo systemctl daemon-reload
sudo systemctl enable --now vsa-idle
journalctl -u vsa-idle -n 50 --no-pager
```

**Alert when the service itself fails (optional).** `vsa-idle.service` has `OnFailure=vsa-idle-failure.service`. When systemd gives up restarting the service, that small one-shot unit runs `vsa-idle notify-failure`, which sends one Telegram message (needs the [Telegram messages](#telegram-messages) with `problems` on; with Telegram off it does nothing). Install it the same way, after editing `USER`, the path and the Node.js path in [deploy/systemd/vsa-idle-failure.service](deploy/systemd/vsa-idle-failure.service):

```bash
sudo cp deploy/systemd/vsa-idle-failure.service /etc/systemd/system/
sudo nano /etc/systemd/system/vsa-idle-failure.service
sudo systemctl daemon-reload
```

If you already have an installed `vsa-idle.service` and do not want to replace it, add only the line with a drop-in: `sudo systemctl edit vsa-idle` and put `[Unit]` and `OnFailure=vsa-idle-failure.service` into it. Test it with `sudo systemctl start vsa-idle-failure` (a message should arrive).

No cron job and no `sudoers` entry are needed: the rotation runs inside the service. If Steam stops accepting the saved login, the service exits with code 78 and is not restarted in a loop; run `login` again, then `sudo systemctl start vsa-idle`.

### Updating with `deploy.sh` (rolls back by itself)

`bash ~/apps/vsa-core/deploy/deploy.sh /path/to/vsa-core-vX.Y.Z.zip` unpacks the new version next to the running one and runs `npm install` there first (a failure at that point changes nothing). Then it stops the bot timer, moves the old version to `vsa-core.old`, puts the new one in place, copies the bot's `steamprofiles.db` and `config.json`, restarts `vsa-idle` and watches it for 45 seconds. If the service does not stay `active` or restarts, the old version is put back and started again, and the failed one stays in `vsa-core.failed` for a look. Your data in `~/.config` is never touched. Run `cd ~` afterwards, because the folder you were standing in was moved. It assumes systemd units named `vsa-idle` and `r4r-bot` and `sudo systemctl`; the names can be changed with `VSA_IDLE_UNIT`, `VSA_BOT_UNIT`, `VSA_SYSTEMCTL`, `VSA_APPS_DIR` and `VSA_DEPLOY_WAIT` (see the top of the file). If the service itself crashes later, systemd restarts it after 30 seconds (up to 5 times an hour; then it stops and, with Telegram on, sends one message). A service that hangs without crashing is not restarted by anything yet.

## Commands

| Command | What it does |
| --- | --- |
| `login [ACCOUNT] [--guard-file FILE]` | One-time sign-in, saves a login token. With `--guard-file` the Steam Guard code is made from the file (see below) |
| `login-qr` | Sign in by scanning a QR code with the Steam mobile app (see [QR login](#qr-login)). Nothing is typed |
| `doctor [--offline]` | Checks the setup and prints OK / WARN / FAIL per item. Exit code 1 when something failed. `--offline` skips the network checks |
| `run [--dry-run]` | Idle all saved accounts. `--dry-run` connects, shows the plan and exits |
| `farm-check ACCOUNT [--save-html FILE]` | Reads the card drops of one account and prints a summary (app IDs only). Plays nothing. `--save-html` stores the raw first badge page, mode `600`, so you can check it |
| `web-token [--new]` | Prints the access token of the web panel; `--new` replaces it |
| `group set LINK` / `group show` / `group clear` | The Steam group of the project: set its page link once (`https://steamcommunity.com/groups/NAME`), then pick accounts on the panel's *Steam group* page (see [Steam group](#steam-group-optional)) |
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

Create `config.json` in the data directory (see [config.example.json](config.example.json)):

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
| `modules` | folders of panel add-ons, see [Modules](#modules-other-tools-in-the-same-panel) |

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

**Check it before you rely on it.** Two things are assumptions, not verified facts:

1. The badge page layout (a block per game, a `/gamecards/<appid>` link, the texts "N card drops remaining" and "X hrs on record"). Seen on a real page so far: the row markup (attributes such as `id` and `data-panel` come before the class, which version 0.14.1 and older did not expect, so they found no games) and one account with drops, which was read as "6 games, 17 drops left". Still not confirmed on a live page: the hours text, and that the drops really go down while the games run. Run `vsa-idle farm-check ACCOUNT`. If it reports no game rows or obviously wrong counts, run it again with `--save-html page.html` and compare the file with what the parser expects (`src/badges.js`).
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

The **Statistics** page shows game hours per day for 7, 14, 30 or 90 days (the Period box; up to 90 days are kept) and totals per account. The tabs **This machine** (free disk space of the data folder, free memory without cache, uptime, load, and the automatic backup status; read locally, nothing is sent) and **Free on Steam** are separate tabs of their own (since 0.25.0). "Game hours" add up the hours of every game that was played: two games for one hour are 2 game hours. Once a minute, while an account is online, the program adds that minute to a counter in `stats.json` (private directory, mode `600`, last 90 days kept). Only counters are stored, under the masked login the program uses internally (`va***d`); the panel shows the public Steam profile name instead. Nothing is sent anywhere. A day is a calendar day in the time zone you chose (UTC before that). It only counts while the panel is enabled, and not from before this version.

## QR login

```
vsa-idle login-qr
```

shows a QR code in the terminal. In the Steam mobile app open Steam Guard, choose "Sign in with QR code" and scan it, then approve. No password and no Steam Guard code is typed anywhere, and only the resulting login token is saved (like `login`). The code expires after about three minutes. It uses `steam-session` (same author as `steam-user`) and `qrcode-terminal` to draw the code. **Not verified against live Steam by the author yet.**

### From the web panel (Add account)

With the web panel on, the **Add account** page does the same QR sign-in in the browser: **Show QR code**, scan it in the Steam app, approve. The server asks Steam for the code and sends the page only the picture (as squares), the progress and a masked name; the login token and the full login name never reach the page. The new account starts idling at once, without a restart. If the account was already running, only its login is renewed. If `accounts` in `config.json` is a list that does not contain the new account, it runs now but will not start after a restart (the page says so). One sign-in at a time, about three minutes to approve, **Cancel** stops it. The page still never asks for a password or a Steam Guard code: accounts that are not in the Steam app on your phone are signed in from a terminal (`login`, `login-all`). With the panel on, `vsa-idle run` also starts with no saved logins, so a first account can be added from the page.

**Not verified against live Steam** (tests use a fake Steam session; the picture was checked by scanning a screenshot of the page with a QR decoder).

## Backup and restore

`vsa-idle backup` writes one file (`vsa-backup-YYYYMMDD-HHMM.vsabak`, or the name after `--out`) with everything you would miss after losing the server: the login tokens, `config.json`, rotation state, statistics, goal counters and the panel password hash of vsa-idle, the Rep4Rep bot's `~/.config/r4r` folder (passwords, Guard secrets, panel switches), and the bot's `config.json` and `steamprofiles.db`. It asks twice for a password (**at least 16 characters** since 0.40.0, hidden). The file is encrypted with it (format 2: scrypt N=2^17, AES-256-GCM, the whole header is authenticated, every file has a size and a SHA-256 inside); without the password it cannot be read, and a wrong password or a changed file is refused. Older files (format 1) still open. The file is never overwritten and is created with mode `600`. Nothing is sent anywhere. Keep it away from the server it came from.

`vsa-idle restore FILE` lists what the backup holds and changes nothing. Stop the service first (`sudo systemctl stop vsa-idle`), then run `vsa-idle restore FILE --yes`. A file that already exists is kept next to the new one as `<name>.before-restore`. The backup can only write the known file names inside the known folders; a crafted file cannot write elsewhere, and a link (symbolic or hard) in the way is refused. The restore writes every file under a temporary name first and swaps them in afterwards; if anything fails, everything is put back as it was. It refuses to run while the service is running (the service holds `.service.lock` in the data folder). It lists what a backup never brings back: module code and module approvals (add and approve the modules again), the panel access token and local API tokens, caches and leftovers. Start the service again afterwards.

The panel web token (`web-token`) is not part of the backup; it is made again on the new machine.

### Automatic backup

Off by default. `"backup": { "auto": true, "password": "at least 16 characters", "everyDays": 1, "keepDays": 7, "dir": null }` in `config.json` makes the program write the same encrypted file by itself, every `everyDays` days (default 1), into `dir` (default: the `backups` folder next to your data). Each backup goes into its own folder named after the day, `VSA Core - 28.11.2026/` (the date in the panel time zone, `dd.mm.yyyy`), and backups **older than `keepDays` (default 7) are deleted automatically** by the age in their file name; the newest one is never deleted, even when the service was stopped for a long time. An optional `"keep": 10` also caps the number of files. Only files named `vsa-backup-YYYYMMDD-HHMM.vsabak` (time in UTC) are ever deleted, and a day folder only when it is empty. Because nobody can type a password at 3 a.m., it is read from `config.json`: the file is protected against losing or copying **the backup file alone**, not against someone who can also read `config.json` (mode `600`). The panel's Statistics page shows the last backup and the next one; a failed backup is logged once and, with Telegram on (`system`), reported once. Copy the files off the server from time to time: a backup on the same disk does not survive losing the disk.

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

`"sendBackup": true` inside `notify.telegram` (default `false`) makes the program send **one encrypted backup a day** to your own conversation with the bot, at `backupAt` (default `"22:00"`, in the panel's time zone). Each time the backup is made, sent and **deleted from the machine right after** (also when the sending failed, so no copy stays on the server; a failure is retried after 30 minutes, three times a day at most, then one message tells you). With `sendBackup` on, the local `backup.auto` schedule is not used. **The passphrase is never sent.** The file is encrypted with the backup passphrase from `config.json` (`backup.password`, at least 16 characters; keep a copy somewhere that is not Telegram, for example a password manager). Telegram gets the file and nothing else: no passphrase in the message, no spoiler, no second message. Without that passphrase in `config.json` the Telegram backup is **off** (the log and `doctor` say so). Before 0.40.0 each backup had a random passphrase put into the same chat; that was removed, because a passphrase next to its file protects nothing. `"backupWithPassphrase"` is still accepted in old files and is ignored. A public-key format (for example age) is not there yet. The file is **not a ZIP**: it opens only with `vsa-idle restore FILE` on a machine with vsa-core. It holds your login tokens and the Rep4Rep data.

The panel's **This machine** page has the button **Send backup to Telegram now**, and `vsa-idle notify-backup` does the same from the terminal (both need Telegram on and `backup.password` set, whatever `sendBackup` says). Telegram bots accept files up to 50 MB (the program stops at 45 MB). Only a file called `vsa-backup-*.vsabak` is ever sent. The daily summary now defaults to `22:00` as well (it was `20:00`; a value you set yourself is kept). Not tested against live Telegram by the author. If the last backup that reached Telegram is 2 or more days old (and `system` messages are on), you get one warning a day: "No backup for N days". Nothing is warned before the first backup was ever sent. Leftovers of hand edits (`*.bak`, `*.before-*`, `*.old`, `*.tmp`, `*~`) in the Rep4Rep folder are never put in a backup.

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
| Service stopped | systemd gave up restarting vsa-idle (needs the `OnFailure` unit, see [Run as a service](#run-as-a-service-systemd)) |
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

Not verified against live services: the tests use fake servers. Not tried live yet: the login-expiry message, the goal message and the service-failure message. Verified on a real server so far: the test message, the start message and the daily summary. The profile name in the Rep4Rep report comes from the Steam community page of the account and falls back to the masked login when it cannot be read; that lookup has not been tried against live Steam yet.

## Docker

```
docker compose build
docker compose run --rm vsa-core node bin/vsa-idle.js login-qr
docker compose up -d
docker compose exec vsa-core node bin/vsa-idle.js web-token
```

Since 0.38.0 every kind of data has its own folder, set in `docker-compose.yml`: the volume `vsa-core-data` (mounted at `/data`) holds `vsa-idle` (config, tokens, state), `r4r-secrets` (2FA), `r4r-control` and `r4r-data`; the volume `vsa-core-keys` (mounted at `/keys`) holds the Vault keys, so a copy of the data volume does not contain them. A backup (`backup`, restore on another machine) covers the data folders and never the keys; the restored tokens are sealed again with the keys of the machine they are restored to. The container runs as the unprivileged `node` user with a read-only file system (only `/data`, `/keys` and `/tmp` are writable), no extra capabilities, `no-new-privileges`, `init`, a limit of 200 processes and 768 MB, and a health check on the panel port; the panel port is published on `127.0.0.1:8787` of the host only; use an SSH tunnel or a TLS proxy from other computers. Never mount the Docker socket into it. Inside the container the panel has to listen on `0.0.0.0`, which `VSA_IDLE_WEB_HOST` sets (you will see the non-loopback warning in the log; it is expected there). For the R4R page, the image contains `r4r/panel-module`; run `module enable r4r` in the container. **Upgrading from an older compose file:** the old volume had everything in `/data` itself; move the files into `/data/vsa-idle` (and the R4R files into `r4r-secrets`) before starting, or run `backup` first and restore into the new layout. **The Docker files have not been built or run by the author yet.**

## Steam group (optional)

If you want to support the project, you can join its Steam group. Nothing is joined on its own: the panel has a *Steam group* page where you tick the accounts that should join and press **Join the group**.

- **The link is set on the machine, once:** `vsa-idle group set https://steamcommunity.com/groups/NAME` (also accepts `https://steamcommunity.com/gid/ID` or the 18-digit group ID). The panel never takes a link, so a page cannot point your accounts at another group. `group show` prints it, `group clear` removes it. No restart is needed.
- **What a join does:** for each ticked account, one anonymous page read to turn the group name into its ID (once per click), then one *join* request with that account's Steam web session (read from the running account in memory, never written to disk), then one read of the account's public profile to see whether it is listed. The accounts go one after another with a 4 s pause.
- **What you are told:** *In the group* only when the profile lists the group. If Steam gave no error but the account is not listed yet, or its profile is private, the answer is *Steam accepted the request, but this cannot be confirmed from here*. Steam does not say more than "no error", so the code does not claim more.
- **What is stored:** only the group link, in `project-group.json` (mode `600`). No account, login, cookie or result is written to disk.
- Not tried against live Steam by the author: the tests use fakes. Use an account you can afford to have a problem (see `docs/VERIFY.md`, section 11).

## Rep4Rep bot (built in)

Since 0.32.0 the Rep4Rep comment bot is part of the program: no module, no separate service, no database. It posts the comments that Rep4Rep asks for ([rep4rep.com](https://rep4rep.com), API v1) from the accounts you switch on.

**There is exactly one way to add an account: sign it in by QR code** (Add account page), the same login that idles and farms. Then open the **Rep4Rep** page of the panel and switch the account on, and switch the bot on. The bot takes the web session of the running account from memory when it needs it; no password, no cookie and no session file is written for it, and a password account cannot be used.

**The API key** (Rep4Rep: Settings, API key) is set on the machine only: `vsa-idle r4r key` (hidden input, saved encrypted; `r4r key --clear` removes it). The panel never shows or accepts it and it is not in `config.json`.

What is stored, encrypted with the `sessions` key (see [Encryption](#encryption-isolation-and-tls)): the API key (`rep4rep-key`) and which accounts are switched on with the time of their last comment (`rep4rep.json`, by Steam ID only, no logins, no names). The bot looks every 30 minutes, an account comments at most once in 24 hours, and the daily limit comes from Rep4Rep. Comment texts come from other Rep4Rep users, so by default links, downloads and accusations are skipped (the filter of the earlier bot). The optional Telegram message about a run (`notify.telegram.rep4rep`) is unchanged.

Commands: `vsa-idle r4r key [--clear]`, `r4r status`, `r4r import-old` (takes over the accounts and the key of the old bot; `deploy.sh` runs it), `r4r purge-old [--yes]` (lists, and with `--yes` deletes, the leftovers of the old bot: its passwords file, panel files, database and config; the 2FA secrets are not touched).

Not tried against live Rep4Rep and Steam by the author: the tests use fakes for both.

## Modules (other tools in the same panel)

A module adds one page to the panel. The 2FA page is part of the program since 0.32.1 (see [below](#2fa-page-built-in)); other modules are folders you list in `config.json` (`vsa-idle module list` shows what is built in):

Any other module folder is listed by absolute path in `config.json` (at most 40, including the bundled ones you enable; each running module is a process of its own, so a small machine runs fewer: see the Observatory):

```json
"modules": [ { "path": "/absolute/path/to/a/module-folder", "options": { } } ]
```

A module folder holds `module.json` (`id`, `title`, `version`, `entry`, `view`), a server script exporting `create({ options, log, dataDir })` that returns `{ handle({ method, route, body }) }`, and a view script that calls `window.vsaCore.registerModule({ id, render(container, api) })`. **Since 0.43.0 the view runs in its own sandboxed frame** (`sandbox="allow-scripts"`, no `allow-same-origin`, its own content policy with `connect-src 'none'`): it cannot read the panel page, cookies or storage, cannot call the panel's API itself, cannot move the panel page, and talks to the panel only through one message channel (`api.get`, `api.post`, `api.art`, `api.badge`, `api.download`, `api.copy`, `api.confirm`). `window.confirm`, `alert`, `prompt`, `fetch`, storage and the panel's DOM are not available to a view; use `api.confirm(text)` (returns a promise) instead of `confirm`. The panel serves the frame only after sign-in and sends API calls to the module only after sign-in. Modules are never downloaded by this program, only loaded from folders you list. **Since 0.31.0 a module runs in its own process under the Node permission model, and since 0.37.0 there is no other way to run one** (the old `"isolateModules": false` now switches all modules off with a warning; see [Encryption and isolation](#encryption-isolation-and-tls)): it cannot read the data folder or the key folder and gets only the capabilities you grant (`"grant": ["guard"]` next to `path`; the bundled modules get what their `module.json` "needs" asks for). It still has the network, and a module granted `tokens` can read login tokens, so the guarantees in this README cover the core only: list folders you trust. A broken module is skipped with a reason in the log and does not stop the panel. The first module is the R4R bot page (pause, accounts on or off, authenticator status without any secrets), in `r4r/panel-module`.

### Bundled optional modules (new in 0.33.0)

Eight pages that ship in `modules/`. Each is off until you run `vsa-idle module enable NAME` (and restart `run`); `module disable NAME` removes it again, and deleting its folder from the program does no harm to the core. Each runs in the sandbox (own process, no access to the data or key folder). They get no login token, password, cookie or key; three of them get a read-only view through a capability that you do not have to grant by hand when you use `module enable`.

| Name | What it does | Capability | Network |
|---|---|---|---|
| `rotation-presets` | library of rotation presets, diff, snippet, export and import | none | none |
| `steam-store-explorer` | search the public store, game details, your own tags | none | `store.steampowered.com` |
| `farm-insights` | drops left over time, estimates, anomalies | `farmRead` | none |
| `stats-studio` | reports and charts from the statistics | `statsRead` | none |
| `account-diary` | timeline of account states, gaps shown as gaps | `accountStatusRead` | none |
| `resource-history` | memory, CPU and load of this machine over time | none | none |
| `steam-news-watch` | news and update posts of games you list | none | `api.steampowered.com` |
| `card-market-watch` | experimental price watch of a few cards | none | `steamcommunity.com` |

### Module manager, your own modules and the safety check (new in 0.36.0)

The **Module manager** page of the panel lists every module (built in, shipped with the program, added by you), whether it is switched on and running, what it asks for, which hosts it declares and what the safety check found. Switching on or off edits `modules` in `config.json`; a restart applies it. A module is **off until you switch it on** (that is why only the ones you enabled run; on a small server each sandboxed module costs about 40 MB, so enable only what you use).

**What a module from outside can ask for (0.42.0).** Only `farmRead`, `statsRead` and `accountStatusRead` (read-only views). It gets its own account ids, neutral labels (`Account xxxx`; your profile names only with `"sharePersonaNames": true` in its `modules` entry) and never a login, SteamID, token, cookie, Guard secret or a way to renew a session. The host answers only the listed calls.

**System sandbox (0.41.0).** A module that does not ship with this program starts only inside a system-level sandbox: on Linux that is bubblewrap (`sudo apt install bubblewrap`), proved on your machine by a self-test (`vsa-idle sandbox check`). Inside it the module has no network, no view of other processes, no home folder and no keys. Without a working sandbox (also on Windows and macOS for now) such a module stays off and the reason is shown; the Node permission model is only a second layer. The built-in modules are not covered by this step. **The bubblewrap path has not been run by the author yet.**

**Documentation and release gate (0.101.0).** Install guides for every system are in [docs/INSTALLATION/](docs/INSTALLATION/README.md); there is **no Windows or macOS installer** (those need a build machine and a signing certificate), so those systems run from source, and Docker was never built or run by the author. `vsa-idle release-gate` says how far this version may be released; the answer today is in [docs/PUBLIC-READINESS-REPORT.md](docs/PUBLIC-READINESS-REPORT.md) (generated, no score, every NOT RUN item listed). **Delivery to your own address (0.101.0):** `vsa-idle destination add NAME URL --events E --yes` lets a bundled module you granted `deliver` (today only Local Integration Bridge) send signed messages to that address, nothing else; the address is sealed, Strict Offline blocks it. See [docs/MODULES.md](docs/MODULES.md).

**Writing a module (0.100.0).** `vsa-idle module create FOLDER` makes a small project with no permissions, `vsa-idle module-kit check FOLDER --run` tries it against invented accounts, `vsa-idle module pack FOLDER OUT.zip [--key PEM]` builds a zip with a provenance file (and an optional Ed25519 signature) and `vsa-idle module verify-pack FILE.zip --extract DIR` checks a package before you add it. A module added from a folder can ask only for the three read-only views, and a scan or a signature is not a proof that it is safe. The guide is in `docs/MODULE-DEVELOPMENT/` and five tested examples are in `extras/module-examples/` (not installed by Core).

Every module is checked **before it starts**, at every start, by a static scan of its files (`src/module-scan.js`). A module with a blocking finding does not start. Blocked: asking for `tokens` or `guard`, native code, folders outside its own, symbolic links, `node_modules`, minified or unreadable code, computed `require`, `child_process`, `eval`, `Function`, the names of this program's secret files or of Steam secrets, hosts it does not declare, plain `http`, local addresses, and in the page part `fetch`, browser storage, `innerHTML` and direct calls to the panel API. **The scan is not a proof of safety**: it cannot see what code does at run time and a determined author may get past it. The sandbox (own process, permission model) is the second layer and it does **not** restrict the network.

Adding your own module is done on the machine, never in the panel (a stolen panel session must not be able to bring in code):

```
vsa-idle module scan FOLDER          # only shows what the check finds
vsa-idle module add FOLDER [--grant farmRead,statsRead]   # scans, shows, asks for "yes", copies, approves the exact files
vsa-idle module approve NAME         # after you changed the files yourself
vsa-idle module remove NAME [--purge]
```

A module you added starts only while its files are exactly the ones you approved. **Breaking change:** a module that was listed by path in `config.json` before 0.36.0 (and is not one of the program's own) is not started until you run `vsa-idle module approve` for it (it has to be in `modules-installed` first: use `module add`). The limit of 8 modules stays.

### Local API (new in 0.36.0)

A read-only API for other programs on the same machine: `GET /api/v1/status`, `/accounts`, `/farming`, `/stats/summary?days=N` and `/openapi.json`, on the panel address, with `Authorization: Bearer vsa_...`. Make tokens on the **API** page or with `vsa-idle api token create LABEL [--days N]` (shown once; only a SHA-256 is stored; 90 days by default, 365 at most, 10 at once; `api token list`, `api token revoke ID`). The panel's own sign-in does not open the API and an API token does not open the panel. No account name, Steam ID, token, cookie or key is in any answer; no CORS headers; 60 requests a minute per token. `vsa-idle api openapi` prints the description. Checked by tests with a fake data source; **not tried against a real program that uses it.**

Modules that keep data use `<data dir>/modules/<id>/` (it is part of nothing else: back it up with the rest of the data folder if you want it). The sandbox limits files, not the network: a module can reach the internet, which is why the modules above talk only to the hosts in the table, through one shared client with an allowlist. The Steam sources of the store, news and market modules are public but unofficial or unverified; each of those pages has a **Check the source** button that shows what really comes back. The module pages are translated into Polish; other languages show English.

### 2FA page (built in)

The **2FA** tab is part of the panel (since 0.32.1; `"twofa": { "enabled": false }` in `config.json` removes it, restart `run` afterwards). It does two things:

- **Codes.** One tile per account that has an authenticator stored on this machine, named by its public Steam profile name (never the login). The code is **not shown**: **Copy code** asks the program for the current code of that one account, puts it on the clipboard and forgets it (since 0.25.0). The code is made on the machine that runs the program from its clock; the secret, the login and the password never go to the page. Anyone signed in to the panel can copy the codes, so keep the panel token and password safe.
- **Set up Steam Guard.** For an account that has a saved login token (signed in on the **Add account** page) and no authenticator, **Set up** signs the account in with that token (no password), asks Steam to add a mobile authenticator, saves the new secret in a *pending* file at once, and finishes when you type the activation code that Steam sends by SMS or e-mail. This one-time activation code is the only thing typed on this page; Steam passwords and the Guard codes used for signing in are still never typed in the panel. Steam needs a phone number or confirmed e-mail on the account.

**Where the secrets live:** in `~/.config/r4r/steam-2fa.json` (mode `600`) of the machine that runs the program, the same file the Rep4Rep bot uses for unattended re-login. On a VPS that is the server, on your own computer it is the computer; the panel only reads and writes the machine it runs on. **Back this file up** (it also holds the revocation code). With the hardened systemd unit, `ReadWritePaths` must include `~/.config/r4r` (the unit in `deploy/systemd` does). Signing the account in for the set-up can briefly knock its idle session off Steam; it reconnects by itself. Accounts that exist only in the Rep4Rep bot (no login token) are not offered here; use `npm run 2fa:enroll` in the `r4r` folder for them. **Not checked against a live Steam account by the author**: the set-up path was tested with fake Steam clients, so try it first on an account you can afford to lock out.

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

What it deliberately does not do: **you cannot enter a Steam password or a Steam Guard login code in it, now or in later versions** (the one-time activation code of the optional [2FA page](#2fa-page-built-in) is the only code typed here). (The optional panel password above protects the panel itself.) Signing in stays in the terminal (`vsa-idle login`), so a password never travels through a browser or an HTTP connection. The panel shows masked login names (`va***d`) and app IDs only.

With a non-loopback `web.host` (since 0.31.0) the program refuses to start the panel over plain HTTP. Either serve TLS yourself, `"web": { "host": "0.0.0.0", "tls": { "cert": "/etc/letsencrypt/live/NAME/fullchain.pem", "key": "/etc/letsencrypt/live/NAME/privkey.pem" }, "allowedHosts": ["NAME"] }` (restart after the certificate is renewed; the user of the service must be able to read both files), or keep `host` on `127.0.0.1` behind a TLS proxy on the same machine with `"behindTlsProxy": true` (the proxy must set `X-Forwarded-Proto: https`; requests without it get 403). `"insecureHttp": true` allows plain HTTP on purpose (Docker uses it, the port is published on 127.0.0.1 only). Over HTTPS the session cookie is `__Host-vsa_idle_session` with `Secure`, `HttpOnly`, `SameSite=Strict`, and answers carry `Strict-Transport-Security`. An SSH tunnel to the loopback address stays the simplest choice.

## Encryption, isolation and TLS

**Keys.** `vsa-idle vault init` creates two keys in `~/.config/vsa-keys` (Windows: `%APPDATA%\vsa-keys`): `sessions.key` seals login tokens, the panel token, Rep4Rep passwords and web sessions; `guard.key` seals the Steam Guard secrets. They are separate from the data folders on purpose: copy a backup of the data and you do not have the keys. A systemd credential (`LoadCredential=vsa-sessions.key:/etc/vsa-core/sessions.key`) or `VSA_SESSIONS_KEY_FILE` / `VSA_GUARD_KEY_FILE` take the place of the folder. **Keep a copy of the key folder somewhere apart from the server** (and from the Telegram backups): without it sealed files cannot be opened. The `.vsabak` backups hold plain content and open without the keys. `vsa-idle vault status` shows where each key comes from and whether it is safe; `vsa-idle vault seal` seals files that an older version left in plain text (`--delete-leftovers` also deletes old plain copies such as `.prev`); `vsa-idle vault unseal steam-passwords.json` makes one file plain for a hand edit, `vault seal` closes it again. `vsa-idle vault seal-config` seals the Telegram bot token and the backup password in `config.json` (it keeps a plain copy `config.json.before-seal-<time>`; delete it once the service works). `vsa-idle vault rotate sessions|guard --service-stopped` changes a key and re-seals everything (`--dry-run` first; `--resume` / `--abandon` after an interruption).

**What this protects:** a copied or leaked data folder, a disk image, a file read by another user, a leaked `.prev` copy. **What it does not:** someone who runs code as your user while the program runs (they can read the keys the same way) or root. It is encryption at rest, not a sandbox.

**Panel modules.** See [Modules](#modules-other-tools-in-the-same-panel). The sandbox needs Node 22.13 or newer (or 20/22 with `--experimental-permission`); a Node without it refuses to start the modules rather than start them unprotected. Each sandboxed module costs one more Node process (about 40 MB).

**Dependencies.** `node scripts/audit-gate.js` fails on high or critical advisories without a reviewed, unexpired entry in `audit-allowlist.json`; CI runs it.

**Windows.** POSIX modes do nothing there. `vsa-idle acl check` lists who besides you can open the data, key and R4R folders; `vsa-idle acl fix` removes everyone but you, SYSTEM and Administrators.

## Security notes

- The saved token is equivalent to being signed in on that account until it expires. Keep the data directory private, back it up only to places you trust, and never post it.
- Windows does not honor POSIX file modes; `vsa-idle acl check` and `acl fix` look at and repair the folder permissions (see above).
- Runtime dependencies: `steam-user`, `steam-session` (QR login; also a dependency of `steam-user`) and `qrcode-terminal` (draws the QR code, no dependencies of its own). The R4R bot adds `steamcommunity`, which brings 3 high and 4 moderate advisories without an upstream fix (checked 2026-11-30, none reachable from the panel by the maintainer's reading; see `audit-allowlist.json`).
- `steam-user` pulls in `adm-zip` and `protobufjs`, and some of the versions it asks for have published advisories. This project pins patched versions through npm `overrides`. That combination was checked to load and pass the tests, but **has not been exercised against live Steam traffic by the author**. If login or idling fails right after install, remove the `overrides` block from `package.json`, run `npm install`, and open an issue.
- Report security problems privately, see [SECURITY.md](SECURITY.md).

## Roadmap

See [docs/ROADMAP.md](docs/ROADMAP.md) for the planned order, the principles and what will not be added. Short version: verify everything on real accounts (card farming, QR login, Docker), then packaging for Windows and Linux, and more modules for other tools.

## Origin and independence

This is an independent implementation. It is inspired by the idea behind existing idle and card-farming tools such as ArchiSteamFarm, but it contains none of their code. The third-party code it uses are the [`steam-user`](https://github.com/DoctorMcKay/node-steam-user) and [`steam-session`](https://github.com/DoctorMcKay/node-steam-session) libraries (MIT) and [`qrcode-terminal`](https://github.com/gtanner/qrcode-terminal) (Apache-2.0), as dependencies.

## License

[MIT](LICENSE) © 2026 VSA
