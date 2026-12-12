<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# VSA Core

Privacy-first, self-hosted Steam idler and card farmer for headless servers, with a local control panel, a built-in Rep4Rep comment bot (QR-signed accounts only, nothing stored but the key) and Telegram messages with an encrypted daily backup.

VSA Core keeps your Steam accounts "playing" your library in the background. It rotates through the games in batches so that every game collects hours, can farm trading card drops, and shows everything in a web panel you open through an SSH tunnel. It is written for a small VPS and runs many accounts in one process.

> **Unofficial and automation-based.** Not affiliated with Valve. Automating an account can break Steam's rules and put the account at risk. Use it only on accounts you own, at your own responsibility.

## What you get

- **Idle rotation.** Plays up to 32 games at once per account and rotates through the whole library (or only the games you pick). A restart does not skip or repeat a batch.
- **Many accounts in one process.** One login token per account, per-account settings (status, farming, rotation time, games at once, active hours, hour goals, notes, groups).
- **Trading card farming** (off by default). Reads which games still have card drops, plays those first, then returns to the normal rotation.
- **Web panel "Control center".** Overview, games and rotation, farming, statistics, machine status (disk, memory, load), free games on Steam, adding accounts by QR code, settings and a log. Six languages: English, Polish, German, Russian, Spanish, French. It only shows Steam profile names, never logins or passwords.
- **Telegram messages** (optional). Problems, accounts that drop offline, a daily summary, free games, and a **daily encrypted backup file** that is deleted from the server right after it is sent.
- **Rep4Rep bot, built in.** Switch it on in the panel for accounts you signed in by QR code. No password, cookie or database is stored for it. See [docs/CONFIGURATION.md](docs/CONFIGURATION.md#rep4rep-bot-built-in).
- **Panel modules** (optional). The **2FA** page (Steam Guard codes you copy with one click, never shown on screen).
- **Safe updates.** `deploy/deploy.sh` installs a new version next to the old one, watches the service after the restart and goes back by itself if the new version does not stay up.
- **Self-healing.** Restarts by itself after a crash or a freeze (systemd watchdog), starts again after systemd gave up, repairs damaged state files and a broken `config.json`, retries stuck logins and a late game list.
- **Backup and restore.** One encrypted file with logins, settings and bot data; `backup-verify` checks a file without writing anything.

## Where to start

| You want to | Read |
| --- | --- |
| Install it on a server from zero, step by step | [docs/SETUP.md](docs/SETUP.md) |
| Look up a command, a setting, the panel, Telegram, backups or Docker | [docs/CONFIGURATION.md](docs/CONFIGURATION.md) |
| Use the Rep4Rep bot or the 2FA page | [docs/CONFIGURATION.md](docs/CONFIGURATION.md#rep4rep-bot-built-in) and [docs/MODULES.md](docs/MODULES.md) |
| Report a problem safely or see what the program protects | [SECURITY.md](SECURITY.md) |
| See what changed between versions | [CHANGELOG.md](CHANGELOG.md) |

Quick look, once Node.js 20+ is installed:

```bash
git clone <this repository> vsa-core && cd vsa-core
npm install --no-audit --no-fund
node bin/vsa-idle.js login          # asks for login, password and Steam Guard code
node bin/vsa-idle.js run --dry-run  # connects, prints the plan, plays nothing
node bin/vsa-idle.js run            # starts idling (Ctrl+C to stop)
```

For a server that stays up by itself (systemd service, panel through an SSH tunnel, Telegram, backups) follow [docs/SETUP.md](docs/SETUP.md).

## What it will never do to your account

It plays games, sets your online state and reads your library. That is all it asks of Steam, with one optional exception: you can let accounts you pick join **the project's own Steam group** from the panel's *Steam group* page. That happens only when you press *Join*, never by itself, and for no other group (see [Steam group](docs/CONFIGURATION.md#steam-group-optional)). It does **not** follow curators, add friends, send messages, trade, redeem keys or change your profile, and there is no chat-command interface that could be used to make it do so. A test (`test/guarantees.test.js`) fails if code that does any of this is added without changing a visible allow-list, and it pins the group join to one file and one button.

## Privacy by design

There is no telemetry, no analytics, no update check and no server run by the maintainers. The only network traffic is between your machine and Steam (the Steam connection itself, `steamcommunity.com` for card farming, two public Steam image servers for game pictures in the panel, `store.steampowered.com` only if you turn on free-game messages) and, only if you switch Telegram on, `api.telegram.org`. A test fails if any other host appears in the code.

| What | Where | Protection |
| --- | --- | --- |
| Login token (refresh token, **not** your password) | `tokens.json` in the data directory | directory `700`, file `600`, atomic writes |
| Rotation state and statistics | `state.json`, `stats.json` | same |
| Settings | `config.json` | no secrets in it except the Telegram bot token and the backup passphrase, if you use them (file `600`) |
| Panel user name and password (only if you set them) | `web-auth.json` | scrypt hash, never the password |
| Game pictures (only with the web panel) | `artwork/` | directory `700`; removed by `purge` |

- **No password on disk.** You type it once into `login` (hidden input); Steam returns a token and only the token is saved.
- **No Steam Web API key needed.** The game list comes from your own Steam session.
- **Masked logs.** Login names appear as `ab***d` in logs, the terminal and `stats.json`. The panel shows the public Steam profile name instead, kept in memory only. Tokens and passwords are never logged.
- **Invisible by default.** Friends do not see you as "In-game" unless you choose the status Online.
- **Delete everything:** `vsa-idle purge --yes`, then `vsa-idle logout ACCOUNT` and "Sign out of all other devices" in Steam account settings.

The data directory is `~/.config/vsa-idle/` (Linux and macOS), `%APPDATA%\vsa-idle\` (Windows) or the path in `VSA_IDLE_DIR`.

## What is in this repository

| Path | What it is |
| --- | --- |
| `bin/`, `src/` | the idler and the web panel |
| `r4r/` | shared libraries of the Rep4Rep bot (API client, comment filter) and the Steam Guard tools |
| `twofa/` | the 2FA panel page |
| `deploy/` | systemd units and `deploy.sh` (update with automatic rollback) |
| `test/` | tests for everything above (`npm test`, no live Steam needed) |
| `docs/` | setup guide, configuration reference, modules, checklist for checking a version on live accounts (`VERIFY.md`) |

## Status

Version 0.38.0. Running in daily use on a Debian server with about twenty accounts: idling, the panel, Telegram messages, the daily Telegram backup, `backup-verify` and `deploy.sh`. Card farming, QR login and the Docker files have been checked against fake services and in a headless browser, not yet against a long live run, and the 2FA set-up on a real account and the built-in Rep4Rep bot have not been tried live yet. [CHANGELOG.md](CHANGELOG.md) says per version what was checked and how.

## Principles

1. **Your account does only what you configured.** Plays games and sets the online state, nothing else. The one exception is a button that joins the project's own Steam group, for the accounts you pick (see the privacy section above).
2. **No telemetry and no maintainer server.** Counters kept on your own machine and shown in your own panel are fine.
3. **Passwords are never stored.** Only a login token, in a private file.
4. **Off by default for anything risky.** New features that touch more than idling ship disabled.
5. **Small and readable.** Three runtime dependencies for the idler (`steam-user`, `steam-session`, `qrcode-terminal`), plain Node.js, no build step.

## Origin and independence

This is an independent implementation. It is inspired by the idea behind existing idle and card-farming tools such as ArchiSteamFarm, but it contains none of their code. Third-party code is used only as dependencies: [`steam-user`](https://github.com/DoctorMcKay/node-steam-user) and [`steam-session`](https://github.com/DoctorMcKay/node-steam-session) (MIT) and [`qrcode-terminal`](https://github.com/gtanner/qrcode-terminal) (Apache-2.0). The origin of the Rep4Rep bot is described in [r4r/README.md](r4r/README.md) and [r4r/NOTICE.md](r4r/NOTICE.md).

## License

[MIT](LICENSE) © 2026 VSA

---

Owner: **VSA** · Discord: **._vsa** · GitHub: [github.com/VSA-codin](https://github.com/VSA-codin)
