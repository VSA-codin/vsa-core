<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Security policy

## Reporting a vulnerability

Please do **not** open a public issue. Use GitHub's private vulnerability reporting (Security tab -> Report a vulnerability) or contact VSA on Discord: `._vsa`.

## Never post publicly

- `tokens.json`, `state.json`, `web-token` or anything from the data directory
- Steam passwords, Steam Guard codes, cookies, login tokens
- Logs or screenshots that contain any of the above (logs name accounts by their public Steam profile name, or by a masked login until Steam has sent it; check anyway)

## What is stored

Only a Steam **refresh token** per account and the rotation state, in a private directory (`700`, files `600`), the tokens sealed with AES-256-GCM under a key kept in a separate folder (`vsa-idle vault status`). Passwords are used once during `login` and are not saved. There is no telemetry.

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

The automatic backup uses the same encrypted format as `vsa-idle backup`; its password is in `config.json` (mode `600`; it can be sealed with `vault seal-config`), so it protects a stolen or copied backup file, not a stolen `config.json`. A backup sent to Telegram uses the same password and **the password is never sent**; without one nothing is sent. Backups are written to the folder in `backup.dir` (one `VSA Core - dd.mm.yyyy` folder per day) with mode `600`; backups older than `keepDays` (default 7) are deleted by the age in the file name, never the newest, and only files named `vsa-backup-YYYYMMDD-HHMM.vsabak` (and empty day folders) are ever deleted. "Free offers" (`freeGames.enabled`, off by default) sends one anonymous GET to `store.steampowered.com` about every 6 hours, with no cookies or account data; a test lets only `src/freegames.js` name that host.

## Forget account (0.48.0)

**Forget data** (panel) and `vsa-idle forget ACCOUNT` show everything this machine holds for one account and delete it only after you confirm: the saved login, rotation state, per-account settings, statistics, goals, the history that modules saved under the account's id, the Steam Guard secret (Steam keeps the authenticator; only the revocation code removes it, so keep a copy first if you may need it), the Rep4Rep switch, the cached picture and the log lines in memory. It cannot remove backups, Telegram messages, anything on Steam's side, system snapshots, SSD blocks that are overwritten later or the system journal, and it says so every time. It is local only and sends nothing.

## Logs and reports (0.47.0)

Every log line and every line in the panel's log buffer passes `src/redact.js`: logins and profile names the program has seen, SteamIDs, tokens, cookies, keys, Guard codes next to the words guard/code, IP addresses, home folders and the path and query of URLs are replaced, and an entry is one line of at most 1000 characters. It is a pattern filter, not a proof: a secret in an unusual shape can pass. The program writes no log file of its own (journald or Docker keep the output under their own limits). `vsa-idle doctor --report` and the log page's **Anonymized report** build a report on this machine, show it, and copy it only when you press the button; nothing is sent anywhere. Read it before you share it.

## 2FA page

Since 0.46.0 the sign-in tokens, the Steam Guard secrets, the set-up with Steam and the code generation live in the program itself (`src/twofa-service.js`); the page's own process holds none of them. It has ONE narrow capability, `twofa`, with six operations (list of accounts, set-up state, one code for one account, begin / finish / cancel a set-up); the capabilities `tokens` and `guard` no longer exist, and `twofa` cannot be held by a module from outside. Starting a set-up asks you to confirm in the panel and says what it does. At most 20 codes a minute. The code still travels through the page's process on its way to the clipboard (it is short-lived and is not logged or stored there).

Part of the program since 0.32.1 (`"twofa": { "enabled": false }` switches it off). Lists, as tiles named by public Steam profile name, the accounts whose authenticator secret is stored on this machine; the current Steam Guard code is never displayed or listed, it is sent for one account only when its Copy code button is pressed and goes straight to the clipboard, and it can add a mobile authenticator to an account that has a saved login token. The page never receives a secret, token or login name; codes are computed on the machine from its clock. Anyone signed in to the panel can copy the codes and start a set-up, so keep the panel token and password safe. A new secret is written to a pending file before the activation code is asked for and is deleted only after it has been saved; keep a backup of the secrets file (it holds the revocation code). The activation code is typed in the panel once; Steam passwords and sign-in Guard codes are never typed there.

## Bundled optional modules (0.33.0)

Eight pages in `modules/`, off until `module enable NAME`. They get no token, password, cookie, key or Steam ID. The read-only capabilities `farmRead`, `statsRead` and `accountStatusRead` return opaque account ids (HMAC-SHA256 of the login with a per-module salt, file `module-id.salt` in the data folder, mode 600) and public profile names or "Account xxxx"; a module without the grant is refused. A module with `"sandbox": { "data": true }` can read and write only `<data dir>/modules/<its id>/`. **The Node permission model limits files, not the network** (Node 22): a bundled module's process could still open a socket by itself, so the network modules (store, news, market) do not: since 0.44.0 they ask the program's Network Broker for one endpoint of a fixed catalog (`docs/NETWORK-BROKER.md`) and the program makes the request (HTTPS 443 only, public addresses only, no redirects, size/time/rate limits, no cookies). That is enforced for requests that go through the broker; for a bundled module it is not a process boundary and they are only as trustworthy as their code, which is reviewed in this repository (a test checks that none of it opens a connection). Modules from outside have no network through the program and run only in the system sandbox. The Node permission model is a layer against mistakes, not a guarantee against malicious code. Card Market Watch is experimental: it reads an unofficial public endpoint, sends no cookie and has no code that buys, sells or trades.

Modules listed in `config.json` run in their own process under the Node permission model (since 0.37.0 there is no setting that runs them inside the panel process; an old `"isolateModules": false` switches the modules off); they are loaded only from folders you list, never downloaded. Their pages are served under the same strict content policy and need sign-in. Treat a module like code you run yourself.

## Steam group page (0.35.0)

An account joins the project's Steam group only when the owner ticks it on the *Steam group* page and presses *Join*. The group link is set on the machine (`vsa-idle group set LINK`, stored in `project-group.json`, mode 600) and only a `steamcommunity.com/groups/NAME`, `.../gid/ID` link or a group ID is accepted; the panel cannot set or change it. The request uses the web session of the running account (kept in memory, never written to disk) and goes to `steamcommunity.com` only. No cookie, login or result is stored; the answer says *In the group* only when the account's public profile lists the group. `test/guarantees.test.js` pins this: `joinGroup` is called in one file and once, nothing leaves, invites or joins on a timer, and the page asks for a join from one button. Not tried against live Steam by the author.

## Module safety check and the local API (0.36.0)

Every module is scanned statically before it starts (`src/module-scan.js`); a blocking finding stops it. This is **not a proof**: it reads files, it cannot see run-time behaviour, and a determined author can get past a static scan. The sandbox adds a second layer (own process, no access to the data or key folder, only the capabilities you grant) but **does not restrict the network**, so a module you approve can send what it was given to the hosts it declares or others. Add only modules you have read. Modules you add are copied and approved by file hash on the command line; the panel cannot add code.

The local API is read only, separate from the panel sign-in, and its tokens are stored as SHA-256 hashes (shown once). Anyone who can reach the panel address and holds a token can read masked account labels, status and hours. Revoke tokens you do not use.

## If a token leaked

1. In Steam: Account details -> Security -> "Sign out of all other devices" (this invalidates the session), then change the account password.
2. Run `vsa-idle logout ACCOUNT` and log in again.
3. Removing a file from a git commit does not remove it from history. Treat anything that was pushed as compromised.

## Known limitations

- The login token is as powerful as a signed-in session until it expires.
- Dependencies of `steam-user` (`adm-zip`, `protobufjs`) are forced to patched versions with npm `overrides`. This is verified to load and pass tests but not against live Steam traffic.
- Card farming parses Steam's badge page with patterns written from the author's knowledge of that page, not from a captured copy. A change on Steam's side makes farming find nothing (it then reports an empty page and idles normally); it cannot make the program post or buy anything.
- POSIX permission bits are not enforced on Windows.
