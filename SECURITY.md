<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Security policy

## Reporting a vulnerability

Please do **not** open a public issue. Use GitHub's private vulnerability reporting (Security tab -> Report a vulnerability) or contact VSA on Discord: `._vsa`.

## Never post publicly

- `tokens.json`, `state.json`, `web-token` or anything from the data directory
- Steam passwords, Steam Guard codes, cookies, login tokens
- Logs or screenshots that contain any of the above (logs name accounts by their public Steam profile name, or by a masked login until Steam has sent it; check anyway)

## What is stored

Only a Steam **refresh token** per account and the rotation state, in a private directory (`700`, files `600`). Passwords are used once during `login` and are not saved. There is no telemetry.

With the web panel on and `web.artwork` left at its default, the process also downloads public game header pictures from Steam's image servers (no cookies, no login, no account data; only JPEG files up to 400 KB, redirects refused) and caches them in `artwork/` in the same private directory. The same goes for the small public profile pictures of your own accounts (JPEG up to 100 KB, from `avatars.*.steamstatic.com`, only the picture hash is sent). `purge` deletes them; `"web": { "artwork": false }` turns it off.

With card farming on, web session cookies for `steamcommunity.com` exist **in memory only**: they are sent to `steamcommunity.com` and nowhere else, never logged and never saved. `farm-check --save-html` is the one exception you ask for explicitly: it writes the raw badge page (no cookies, but possibly your profile name) with mode `600`.

## Web panel

Off by default. When enabled it listens on `127.0.0.1` only, needs an access token (new at every start; `vsa-idle web-token`, stored in `web-token`, mode `600`) or, if you set one with `vsa-idle web-password`, a panel user name and password (salted scrypt hash in `web-auth.json`, mode `600`; with it set the token is refused). It cannot be used to enter a Steam password or Steam Guard code. Do not expose it to the internet; on a VPS use an SSH tunnel. If the token leaked, run `vsa-idle web-token --new` and restart. Details in the README ("Web panel").

## Statistics

`stats.json` in the private data directory holds counters only (online minutes and game-minutes per masked account name and day, 90 days). It is never sent anywhere and is deleted by `purge --yes`.

## QR login

`login-qr` uses the same kind of login token as `login`; no password or code is typed. The QR address is shown only in your terminal. Treat the saved token like any other (see above).

The web panel's **Add account** page does the same sign-in in the browser, behind the panel's own sign-in (cookie or token), with the same-origin and JSON checks as every other change. The page receives the code as squares to draw, the remaining time and a masked login name; the refresh token and the full login name stay on the server and are only written to `tokens.json`. Anyone who can sign in to the panel can therefore add an account, but only by having its owner approve the sign-in in the Steam app; nobody can see or read out an existing token through the panel. Do not show the code to others while it is valid: whoever scans it with a phone that is signed in to a Steam account can add that account to this program.

## Backup file

`vsa-idle backup` makes one file with login tokens, Rep4Rep passwords and Guard secrets, so it is as sensitive as those. It is encrypted with a password you type (scrypt, AES-256-GCM, integrity-checked) and written with mode `600`, never overwriting. Without the password it cannot be read; there is no recovery if you forget it. Do not keep it on the server it protects. `restore` writes only known file names inside the known folders and keeps replaced files as `*.before-restore`. The code uses `zlib` for this (allowed in `src/backup.js` only, in the guarantee test).

## Automatic backup and free offers

The automatic backup uses the same encrypted format as `vsa-idle backup`; its password is in `config.json` (mode `600`), so it protects a stolen or copied backup file, not a stolen `config.json`. Backups are written to the folder in `backup.dir` (one `VSA Core - dd.mm.yyyy` folder per day) with mode `600`; backups older than `keepDays` (default 7) are deleted by the age in the file name, never the newest, and only files named `vsa-backup-YYYYMMDD-HHMM.vsabak` (and empty day folders) are ever deleted. "Free offers" (`freeGames.enabled`, off by default) sends one anonymous GET to `store.steampowered.com` about every 6 hours, with no cookies or account data; a test lets only `src/freegames.js` name that host.

## 2FA module

Opt-in (`module enable twofa`). Lists, as tiles named by public Steam profile name, the accounts whose authenticator secret is stored on this machine; the current Steam Guard code is never displayed or listed, it is sent for one account only when its Copy code button is pressed and goes straight to the clipboard (`~/.config/r4r/steam-2fa.json`, mode `600`) and can add a mobile authenticator to an account that has a saved login token. The page never receives a secret, token or login name; codes are computed on the machine from its clock. Anyone signed in to the panel can copy the codes and start a set-up, so keep the panel token and password safe. A new secret is written to a pending file before the activation code is asked for and is deleted only after it has been saved; keep a backup of the secrets file (it holds the revocation code). The activation code is typed in the panel once; Steam passwords and sign-in Guard codes are never typed there. Like every module, its code is not covered by the guarantee tests of the core.

## Telegram messages

Off by default. When you enable them, the program (and the Rep4Rep bot, which uses the same settings) sends text to `api.telegram.org`, to the bot and chat you configured: the "login expires soon", "goal reached" and "service stopped" messages (names and days or hours only), account names (public Steam profile names, or masked logins when `profileNames` is `false`), counts, hours and the reason words of skipped comments, never tokens, passwords, Steam IDs, full login names, game lists or comment texts. The bot token sits in `config.json` (mode `600`). Treat it like a password: whoever has it can send messages as your bot (and read messages sent to it). If it leaks, create a new token with BotFather (`/revoke`) and update `config.json`. Errors written to the log have the token removed. A test fails if any other file talks to Telegram. With the optional `sendBackup` (off by default) the program also uploads one encrypted backup file a day (`vsa-backup-*.vsabak`, nothing else) to your own conversation and deletes it from the machine right after. The message contains the backup passphrase from `config.json` as hidden text unless `backupWithPassphrase` is `false`: whoever can read the chat then has the file and the key. Use a long passphrase and keep the chat private.

## Modules

Modules listed in `config.json` run inside the panel process with its rights; they are loaded only from folders you list, never downloaded. Their pages are served under the same strict content policy and need sign-in. Treat a module like code you run yourself.

## If a token leaked

1. In Steam: Account details -> Security -> "Sign out of all other devices" (this invalidates the session), then change the account password.
2. Run `vsa-idle logout ACCOUNT` and log in again.
3. Removing a file from a git commit does not remove it from history. Treat anything that was pushed as compromised.

## Known limitations

- The login token is as powerful as a signed-in session until it expires.
- Dependencies of `steam-user` (`adm-zip`, `protobufjs`) are forced to patched versions with npm `overrides`. This is verified to load and pass tests but not against live Steam traffic.
- Card farming parses Steam's badge page with patterns written from the author's knowledge of that page, not from a captured copy. A change on Steam's side makes farming find nothing (it then reports an empty page and idles normally); it cannot make the program post or buy anything.
- POSIX permission bits are not enforced on Windows.
