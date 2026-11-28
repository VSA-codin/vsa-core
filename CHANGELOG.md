<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Changelog

## 0.27.1 - 2026-11-28

### Added
- **`deploy/deploy.sh`:** updates from a zip with one command, installs the new version next to the old one first, watches `vsa-idle` for 45 seconds after the restart and puts the old version back by itself if the new one does not stay up. Used for the update to 0.27.1 on a real server.
- **One message for many accounts:** 3 or more accounts that become signed out, stay offline longer than `offlineMinutes` or come back in the same check are reported in one Telegram message with a list (at most 12 names, then "… and N more"), instead of one message each. One or two accounts are still reported one by one.

### Changed
- **Backups skip leftovers** of hand edits and tools in the Rep4Rep folder (`*.bak`, `*.before-*`, `*.old`, `*.tmp`, `*~`): they often hold secrets of accounts that were removed on purpose.

## 0.27.0 - 2026-11-28

### Added
- **`vsa-idle backup-verify FILE`:** asks for the backup password, checks that the file opens and is not damaged, and lists what is inside. It writes nothing and restores nothing, so it is safe on the running server.
- **Stale backup warning:** with `sendBackup` on, a Telegram message "No backup for N days" once a day when the last backup that reached Telegram is 2 or more days old (needs `system` messages; not sent before the first backup).

## 0.26.2 - 2026-11-28

### Changed
- **This machine:** the tiles now fill the whole row (no empty strip on the right), the uptime tile has its own small label like the others, and the backup button tile is centered.
- **Whole panel, one alignment pass:** rows of account tiles (Overview, Farming, Settings) stretch over the full width instead of leaving an empty strip; every Save button sits centered at the bottom of its tile (no empty bar around it); the two top forms of Settings have the same height; Show QR code is centered.

## 0.26.1 - 2026-11-28

### Removed
- **The Mail backup module** (`mail`, e-mail sending and inbox) is gone, with its page, its `nodemailer`/IMAP dependencies and its tests. Backups go to Telegram now (see 0.26.0). An old `mail` entry in `modules` of `config.json` is ignored with one log line; `vsa-idle module disable mail` is no longer needed.

## 0.26.0 - 2026-11-28

### Added
- **Daily backup to your Telegram bot (optional).** `notify.telegram.sendBackup` (default `false`, needs `backup.password`) sends one encrypted backup a day at `backupAt` (default `22:00`, panel time zone) and **deletes it from the machine right after** (also after a failed send; failures are retried after 30 minutes, three times a day at most). The message holds the passphrase as spoiler text unless `backupWithPassphrase` is `false`. Only a file named `vsa-backup-*.vsabak` is ever sent, up to 45 MB.
- **Send backup to Telegram now:** a button on the **This machine** page and the command `vsa-idle notify-backup`.
- The **This machine** backup tile shows when the last backup was sent and when the next one is due.

### Changed
- The daily summary now defaults to `22:00` (was `20:00`; a time you set yourself is kept).
- Panel texts may say "Telegram"; the guarantee test now only requires that the Telegram address appears in `src/notify.js` alone.

## 0.25.1 - 2026-11-28

### Changed
- **Statistics** (accounts) and **This machine** are tiles too. **R4R bot** accounts are a table over the full width with column headings: Account, Last comment, Steam Guard, Next comment. Buttons in tiles (Pause, Remove, Copy code, Set up, Save) are centred.

## 0.25.0 - 2026-11-28
(0.24.0 was never released separately; its changes are part of this version.)

### Changed
- **Only Steam profile names in the panel.** Overview, Farming, Settings, Statistics, goals, the QR sign-in message, the 2FA page and the Rep4Rep page no longer show a masked login anywhere. An account Steam has not named yet is shown as "Steam profile N" (the R4R page: "Steam profile" plus the last four digits of the public Steam ID). Internally accounts are still identified by the masked login; the program log keeps it until Steam has sent the name.
- **2FA page as tiles.** One tile per account with **Copy code**; the code is no longer shown or listed. The page asks for the code of one account when the button is pressed (`POST code`) and copies it to the clipboard. Set-up uses tiles too.
- **Card farming and Overview as tiles** (equal-size account tiles, several per row). Overview tiles no longer list the games being played; they show the status, the batch progress, Pause and Remove.
- Panel modules get `profileNames()` from the core, so the 2FA page names accounts that the R4R bot does not know.
- **Log lines use the Steam profile name** of an account (public data Steam sends after sign-in) instead of the masked login; the masked login is used only until Steam has sent the name. Settings, goals and statistics still identify accounts by the masked login internally.
- **This machine** and **Free on Steam** are tabs of their own instead of cards at the bottom of Statistics.
- **Equal columns on wide screens:** Settings (the two top forms and the account cards), Card farming (form and account cards), Overview (account lanes), and the module pages Mail backup and 2FA put cards side by side with the same size and spacing. Narrow screens stay one column.
- Mail backup page: the Inbox and Write cards are hidden while the module is not set up (they were empty bars).

## 0.23.0 - 2026-11-28

### Added
- **2FA page** (bundled panel module, opt-in with `vsa-idle module enable twofa`): a tab with the current Steam Guard codes of all accounts that have an authenticator stored on the machine (masked name or Steam profile name, countdown, Copy button), and **Set up Steam Guard** for accounts that have a login token: signs in with the token, asks Steam to add an authenticator, keeps the secret in a pending file and finishes with the activation code Steam sends by SMS or e-mail. Secrets are saved on the machine that runs the program. Not tested against a live Steam account.

### Changed
- The Steam Guard codes moved from the R4R page to the 2FA page; the R4R page points there.
- The unit file in `deploy/systemd` lets the service write to `~/.config/r4r` (needed to save the new secret).

### Fixed
- Cards on module pages (R4R, Mail, 2FA) no longer touch or overlap each other.

## 0.22.1 - 2026-11-28

### Changed
- **Steam profile names everywhere in the Rep4Rep bot.** The bot now looks up the public profile name of every account (no login needed, so also for accounts whose session could not be restored or that are switched off), saves it in the bot database (table `profile_names`, refreshed at most once a day) and uses it in the Telegram report and on the R4R page of the panel (account list, Steam Guard codes, comment history). Without a saved name the masked login is shown as before. With `notify.telegram.profileNames` set to `false` the Telegram report keeps masked logins.

## 0.22.0 - 2026-11-28

### Added
- **Mail module: inbox and writing.** With an optional `imap` section the Mail backup page shows the latest 30 messages of the INBOX (read-only, plain text, attachments listed only, nothing marked as read) and has a form to send a plain-text message to up to 5 addresses (one every 10 seconds). New dependencies for this module only: `imapflow`, `mailparser` (pinned). Not tested against a real IMAP server.
- **Steam Guard codes in the Rep4Rep page**: current code, masked account name, 30-second countdown and a Copy button for each account with a stored authenticator. Made on the server from the machine clock; secrets, logins and passwords are never sent to the page.

### Changed
- Every e-mail the mail module sends on its own has the subject `VSA Core - dd.mm.yyyy`, including the test e-mail.
- Every e-mail address shown in the mail page is displayed as `name@example.com` (the real domain never reaches the page). The log uses the same form.

## 0.21.0 - 2026-11-28

### Added
- **Mail backup** (bundled panel module, opt-in with `vsa-idle module enable mail`): e-mails each new automatic backup file, as an attachment, to your own address through your own SMTP server (new dependency for this module only: `nodemailer`, pinned). Status page in the panel with "Send a test e-mail" and "Send the newest backup now". Recipient and server come only from `config.json`; only `vsa-backup-*.vsabak` files from the backup folder are attached. Not tested against a real mail server yet.

## 0.20.1 - 2026-11-28

### Changed
- Automatic backups go into a folder per day named `VSA Core - dd.mm.yyyy` (the date in the panel time zone) and are made daily by default (`everyDays`: 1).
- Backups older than `keepDays` (default 7) are deleted automatically, by the time in their file name (copying a file cannot make it look new). The newest backup is never deleted. `keep` is now an optional extra cap on the number of files (default: none); an existing `"keep": 4` still works.

## 0.20.0 - 2026-11-28

### Added
- **Automatic backup** (`backup` in `config.json`, off by default): the encrypted backup file is written by the program every few days, the newest `keep` files are kept. The Statistics page shows the state; a failure is reported once (log and Telegram).
- **Notes and groups** per account (Settings). Shown on the Overview cards and found by the search box.
- **Statistics period**: 7, 14, 30 or 90 days.
- **This machine** on the Statistics page: free disk, free memory, uptime, load. Telegram warns once a day when the disk is below 10% or 1 GB free (`notify.telegram.system`).
- **Rep4Rep silence alert**: a message when the bot posted nothing for `rep4repStaleHours` (default 48; `0` turns it off), at most once a day.
- **Free offers on Steam** (`freeGames`, off by default): lists games that are 100% off from the public Steam store list, one Telegram message per new game, `vsa-idle free-games` to test. Adds one network address (`store.steampowered.com`), pinned by the guarantee test to `src/freegames.js`. Not checked against the live store yet.

## 0.19.3 - 2026-11-28

### Fixed
- The account checkboxes on the Overview now use the same colours as the Rep4Rep list (light cyan with a dark tick). On the light account cards they had taken the card's darker accent colour.

## 0.19.2 - 2026-11-28

### Fixed
- The account checkboxes on the Overview had their own size (18 px); they now use the same glass checkbox as the Rep4Rep list (20 px).

## 0.19.1 - 2026-11-28

### Fixed
- The dropdown lists of the Overview toolbar (filter, order) were dark while the other dropdowns of the panel (language, settings) are light; they now match.

## 0.19.0 - 2026-11-28

### Added
- **Hour limit for a whole account** (`stopAfterHours`): after N hours of idling the account stops playing and stays signed in ("Hour limit reached"), with a Telegram message (`goals`). Set per account in Settings, or for the selected accounts on the Overview. The limit outranks active hours and a manual resume. Removing the limit resets its counter.
- **Overview bulk actions:** "Stop accounts after these hours", "Stop the games above after these hours" (per-game goals for the app IDs in the box, existing goals kept) and "Remove the limits".

### Not verified
- Headless only (unit tests, a headless browser against fake logins). Not tried with a real account that reaches its limit.

## 0.18.1 - 2026-11-28

### Fixed
- **Rep4Rep report showed the masked login instead of the profile name.** The Steam ID was passed to the community library as a plain string, which it reads as a custom URL name (`/id/<name>`), so the lookup always failed. It is now passed as a SteamID object, which reads the public profile page (`/profiles/<id>/?xml=1`). Only the public profile name is kept; nothing else from the page is stored or sent. Checked with a fake page and the real library code (the URL is `/profiles/<id>/?xml=1`); not yet against live Steam.

## 0.18.0 - 2026-11-28

### Added
- **Telegram: login expires soon** (14, 7, 3 and 1 day before; one message for all accounts that crossed a threshold; read from the token itself). Setting `tokenExpiry`. The panel shows "Login valid for N more days" on every account.
- **Alert when the service fails:** `vsa-idle notify-failure` and `deploy/systemd/vsa-idle-failure.service`; `vsa-idle.service` got `OnFailure=vsa-idle-failure.service`. One message when systemd gives up restarting the service.
- **Encrypted backup and restore:** `vsa-idle backup [--out FILE]` and `vsa-idle restore FILE [--yes]` (scrypt + AES-256-GCM, password typed twice, known files and folders only, old files kept as `*.before-restore`). Covers vsa-idle's data, `~/.config/r4r` and the bot's `config.json` and `steamprofiles.db`.
- **Panel Overview:** search, filter, sort, selection and bulk actions (Pause, Resume, "Only Counter-Strike", "Whole library", "Only these games" by app ID), and a **Remove** account button (two clicks; also deletes the saved login and the account's settings).
- **Active hours** (idle only between two times; for everyone in Settings, or per account) and **goal hours** (stop idling a game after N hours, counted from the minutes this program played it; Telegram message `goals`). Accounts outside their hours show "Outside active hours".
- **Rep4Rep history:** comments per day and per account (table `comment_history`, counts only, 120 days), shown on the R4R page.
- Texts in all six panel languages (translations not reviewed by native speakers).

### Changed
- `changes()` ignores active hours so saving them does not restart the rotation. Resuming an account that is not signed in yet shows "Connecting" instead of "Online".
- The module API of the panel gained `timeZone()`.
- The guarantee test allows `zlib` in `src/backup.js` as well.

### Not verified
- Everything was tested headless only (unit tests, a pseudo-terminal run of backup/restore, a headless browser against a panel with fake logins, no Steam). Not tried live: the Telegram messages above, the systemd `OnFailure` unit, goal counting with real games, active hours over a night, and the R4R history after a real bot run.

## 0.17.1 - 2026-11-28

### Fixed
- **R4R page on a wide screen:** the columns of the account list ("x h ago", Guard, status) slid sideways by the width of their text, row by row. On screens wider than 760 px the rows now have fixed columns, and the list is at most 980 px wide so name and details are not pulled apart. Phones keep the two-line rows from 0.14.1. Checked in a headless browser at 2150, 1280, 900 and 390 px (the first four columns line up in every row; the status is right-aligned).

## 0.17.0 - 2026-11-28

### Added
- **Telegram: "all cards farmed".** When an account that was farming has no card drops left, a message says so with the profile name, how many drops there were and how long it took. Not sent when farming is switched off, the drops could not be read, or the account went offline. Setting `farmDone`.
- **Telegram: Rep4Rep report.** After a Rep4Rep bot run in which something happened, one message lists per account: comments posted (and today's count against the daily limit), comments not posted by the comment filter with the reason words (for example `contains "http://"` x2), refused submissions, failed posts, a lost Steam session, task errors, and an aborted run (for example a rejected API key). A run with nothing to report sends nothing; the same problem is not repeated for 6 hours. Never contains a comment text. Setting `rep4rep`.
- **A link to the panel at the end of every message** (`panelUrl`, an `https://` address).
- **Profile names** in the messages (`profileNames`, default `true`; `false` keeps the masked logins). The Rep4Rep report reads the name from the account's Steam community page and falls back to the masked login.
- Messages are formatted (bold names, symbols), in English or Polish, with the summary now listing the top accounts of the day.
- The Rep4Rep bot (`r4r/`) reports each run through vsa-core's notifier when it is next to it. `runAuto` takes an optional `onReport(report)`; a failing report never fails the run, and nothing is sent in a dry run.

### Changed
- Text is sent as Telegram HTML; all names and reasons are escaped.

### Not verified
- Live: the "all cards farmed" message, the Rep4Rep report and the profile-name lookup (`getSteamUser` of the steamcommunity library). The tests use fake servers.

## 0.16.0 - 2026-11-28

### Added
- **Optional Telegram messages** (`notify.telegram` in `config.json`, off by default). An alert when an account is signed out or has been disconnected for `offlineMinutes` (and one when it is back), a startup message, and a daily summary at a time you choose (accounts connected, accounts that need attention, game hours today and yesterday, card drops left). Texts in English or Polish. Limits: 20 messages per hour, one alert per problem, the summary day is kept in `notify-state.json`. `vsa-idle notify-test` sends one test message. Setup in the README.
- Only masked account names, counts and hours are ever sent. The bot token is removed from every error text. The only new host in the code is `api.telegram.org`, in `src/notify.js` only; the guarantee tests were widened for exactly that and a new one pins that Telegram is off by default.
- Statistics are collected whenever the panel or Telegram messages are on.

### Not verified
- Against the real Telegram service (tests use a fake server). Run `vsa-idle notify-test` first.
- The Polish texts have not been reviewed by a native speaker other than the author.

## 0.15.2 - 2026-11-28

### Fixed
- **Card farming on a profile with a custom address.** Steam answers the badges page of such a profile with a redirect from `/profiles/<steamid>/badges` to `/id/<name>/badges`. That was treated as a lost web session, so farming never worked for these accounts (and, before 0.15.1, looped). Exactly this one redirect (https, steamcommunity.com, `/id/<name>/badges`) is now followed, up to twice, and later pages use the new address. Redirects anywhere else (the login page, another host, other paths) are still treated as a lost session. Found in a real log; the sign-in cookies still go only to steamcommunity.com.
- The custom name no longer appears in the log text of a redirect (shown as `/id/<name>/...`).

### Not verified
- Against live Steam (tests use a fake server). The shape of the redirect was read from one real log line.

## 0.15.1 - 2026-11-28

### Fixed
- **Card farming could ask Steam for a new web session several times a second.** When Steam refused a web session that had just been requested (seen on one account), the idler asked again at once, and again, in a tight loop. It now asks once, and if the new session is refused too it idles normally and tries again at the next check, at most once every 5 minutes.
- The log now says where Steam redirected the badge page to (host and path only, SteamID and query removed), so a refused session can be told apart from a changed address. Example: `the Steam web session expired (Steam redirected to steamcommunity.com/id/<name>/badges (HTTP 302))`.

### Not verified
- Why Steam refuses the web session of that one account is not known yet; the new log line is there to show it. A redirect to a custom profile address (`/id/...`) is a guess, not a finding.

## 0.15.0 - 2026-11-28

### Added
- **Add account page in the web panel.** A new menu item. **Show QR code** draws a Steam sign-in code in the page; scan it with the Steam app (Steam Guard, "Sign in with QR code") and approve. The server asks Steam for the code and sends the page only the picture (rows of squares), the remaining time and a masked name; the login token and the full login name never reach the page. The new account starts at once without a restart. An account that was already running keeps running and uses the renewed token at its next sign-in; one that had stopped because its login expired is replaced by a fresh one. One sign-in at a time, about three minutes to approve, **Cancel** stops it. The page still never asks for a password or a Steam Guard code: it points to `login` and `login-all` for accounts that are not in the Steam app on your phone. Routes: `GET /api/qr`, `POST /api/qr/start`, `POST /api/qr/cancel` (signed in, same-origin JSON; `404` where a controller has no QR support). Six languages.
- With the panel on, `vsa-idle run` now also starts with no saved logins, and keeps running when every login has expired, so an account can be added from the page.
- The QR code is drawn by the page from a matrix made by the drawing code inside `qrcode-terminal` (no new dependency). The guarantee tests were widened on purpose, and only for these cases: `src/qr-login.js` may load `qrcode-terminal/vendor/...`, and `app.js` may contain the SVG namespace name `http://www.w3.org/2000/svg` (an identifier, never fetched).

### Fixed
- **Statistics page:** the "Game hours per day" and "Accounts" cards touched each other. Cards that sit directly in a page now have a gap.
- **Phone menu:** with seven items the labels ran over the edge. On narrow phones only the open page shows its name; the others are icons (the names stay for screen readers).

### Not verified
- The QR sign-in against live Steam, from the page and from the terminal (tests use a fake Steam session). What was checked: the picture on the page decodes back to the exact address (scanned from a screenshot with a QR decoder), a real `vsa-idle run` with the panel on and no accounts starts, the page asks Steam, and an unreachable Steam shows as "Sign-in failed: …".
- Whether Steam changes the code's address while it waits; the code is valid for about three minutes, as in the terminal command.
- The wording of the Steam app's menu ("Steam Guard", "Sign in with QR code") comes from the author's knowledge, not from a current screenshot.

## 0.14.3 - 2026-11-28

### Changed
- **The panel is much lighter on the browser.** The cause was the glass look: two large, blurred colour orbs drifted behind about twenty blurred panels, so every frame all of them were blurred again; the Games page had a blurred background on every checkbox. Now: the orbs stand still and have no blur filter of their own; cards, checkboxes, drop-downs and the save bar have no blur of their own (inside a blurred panel it only blurred the panel's own background); the big content panel has none either, because it moves while you scroll (the side menu and the top bar keep theirs); on phones and other touch screens the side menu and top bar drop the blur too. The progress bars use a transform instead of a changing width, so they no longer force a repaint every second. Settings are read again at most every 30 s (they were read on every 5 s poll), and lanes that are off screen are not painted. The look is almost the same; the orbs no longer drift.
- **The page files are compressed and cached.** `index.html`, `app.js`, `i18n.js` and `style.css` are compressed once at start-up (gzip) and sent with an `ETag`, so a reload asks "changed?" and gets a short answer. API answers are still `no-store`.
- The guarantee test now allows `zlib`, in `src/web/server.js` only.

### Added
- **Time limit for sign-in.** `login-all`, `login` and the Guard-file login give up after 90 s without an answer from Steam (error "Steam did not answer within 90 s") instead of waiting for ever. The clock stops while a Steam Guard code is being typed or read, and `login-all` goes on with the next account after a time-out.
- **`web.secureCookie`** (default `false`): adds `Secure` to the panel's session cookie. Turn it on only if you always open the panel through `https://` (for example `tailscale serve`). Leave it off if you also use an SSH tunnel to `http://127.0.0.1:…`, because Safari does not accept `Secure` cookies there.

### Not verified
- Speed was measured in headless Chromium with software drawing, 20 accounts and 880 games: the mean frame time went from about 110 ms to 17 to 20 ms. A real phone or graphics card will give other numbers; if the panel still stutters, tell which page and which device.
- `web.secureCookie` is covered by tests of the cookie text only, not tried in a browser behind HTTPS.
- The sign-in time limit is tested with a fake Steam client, not against live Steam.

## 0.14.2 - 2026-11-28

### Fixed
- **Card farming found no games on any account.** The badge page parser looked for rows written as `<div class="badge_row ...">`, but the real page puts other attributes (`id`, `data-panel`, `role`) before the class, so no row was ever recognised and the log said "the badge page had no game rows" on every account. The row pattern now accepts any attribute order and still ignores `badge_row_inner`. The test page was rebuilt to follow the structure seen on a real page (sanitized outline saved with `farm-check --save-html`).

### Not verified
- Still unconfirmed on a live page: the text for a game that has drops left ("N card drops remaining") and the hours text. Run `vsa-idle farm-check ACCOUNT` after updating: it should now report a number of games above 0.

## 0.14.1 - 2026-11-28

### Fixed
- **R4R page on a phone.** Each account row now has two lines on narrow screens: the name on top, and below it the time since the last comment, the Guard state and the "Ready in" time. Before, the three details squeezed the name to nothing and the lines did not line up.

### Not verified
- Checked in headless Chromium at 390 px and 321 px with a static page; not on a real phone.

## 0.14.0 - 2026-11-28

### Changed
- **Account tiles on the Games page.** The drop-down is replaced by tiles: one for "Everyone (default)" and one per account, each with a round picture on the left and only the profile name. The arrow keys move between tiles.
- **Account pictures.** The program asks Steam for the account's own persona once after login, takes the public picture hash, downloads the small picture once from Steam's public image servers (same rules as game pictures: `web.artwork`, no cookies, no account name, JPEG up to 100 KB, cached in `artwork/`) and the panel shows it from its own address. Without a picture, a coloured circle with the first letter is shown. The pictures also appear next to the names on the Overview and in Settings.
- Guarantee tests were widened on purpose: `getPersonas` (own profile) is allowed, and three `avatars.*.steamstatic.com` hosts are allowed in `src/avatars.js` only.

### Not verified
- Tests (246) and a headless browser with a fake controller (the picture itself was a placeholder). The address patterns of the avatar servers and the `user` event with the real picture hash have not been checked against live Steam: if no picture appears, the letter circle stays, which is the fallback.

## 0.13.0 - 2026-11-28

### Added
- `vsa-idle login-all --passwords-file FILE --guard-file FILE [--only A,B] [--delay S] [--force]`: signs in many accounts from the R4R bot's existing password and Guard files, one after another with a pause, skipping accounts that are already signed in or have no authenticator secret, and stopping when Steam asks for a pause. Passwords and secrets are used once and not stored or printed (`src/login-all.js`, `test/login-all.test.js`).

### Fixed
- npm warning "allowScripts in workspace rep4rep-bot is ignored": the field now lives only in the root `package.json` (the bot's own `package.json` no longer carries `overrides` and `allowScripts`).

### Not verified
- Tests (242) only. `login-all` has not been run against real Steam: the pause between logins, the rate-limit stop and the skipped accounts need a live check.

## 0.12.1 - 2026-11-28

### Changed
- Check boxes and drop-down lists follow the glass look (rounded glass box with an accent check mark, custom arrow). The option list of a drop-down now has its own readable background and text colour in the dark and the light theme (before, light text could land on a white list).

### Not verified
- Headless screenshots only; the native pop-up list of a drop-down is drawn by the browser, so check it in yours.

## 0.12.0 - 2026-11-28

### Added
- **Games per account.** The Games page has an account picker ("Settings for": Everyone (default) or one account). With "Own games and rotation for this account" switched on, that account gets its own games (whole library or chosen games), games at once and rotation time; the others keep the settings for everyone. Saving restarts only that account's rotation. Switching it off and saving returns the account to the settings for everyone. Saved in `config.json` under `accountSettings.<login>` (`mode`, `selectedApps`, `batchSize`, `rotateHours`).
- **Steam profile name instead of the login.** The panel (overview, games, settings, statistics, farming) shows the name from the Steam profile as Steam sends it (emoji and any language kept; control and text-direction characters removed, at most 64 characters), for example `Alex🤍`. Until Steam has sent it, the masked login is shown. Logs, the statistics file and the terminal keep the masked login. The name is public profile data and is held in memory only.

### Changed
- "Unsaved changes" on the save bar is translated. The old library switch on the Games page is replaced by the account picker.

### Not verified
- Tests (238) and a headless browser with a fake controller only. Not run against live accounts: the name arriving from Steam (`accountInfo`), a rotation restart of one account, and the translations (no native-speaker review).

## 0.11.1 - 2026-11-28

### Changed
- R4R page: every account now shows how long its cooldown still lasts ("Ready in 5 h 12 min", 24 h after the last comment) and the list refreshes by itself. The message for a missing bot database names the folder it looked in.

### Not verified
- Tests (236) and a headless browser only. The cooldown wording is tested through the module's state, not against a real bot database.

## 0.11.0 - 2026-11-28

### Changed
- **One project.** The R4R bot (2.2.1) now lives in `r4r/` inside this project instead of a separate repository. The root `package.json` is a workspace (`workspaces: ["r4r"]`, name `vsa-core`): one `npm install` installs both, `npm run check` and `npm test` cover both (236 tests). The overrides and `allowScripts` of the bot moved to the root `package.json`.
- Docker image includes `r4r/` (for the module only); CI builds the sqlite3 module and treats `npm audit` as informational (see below).

### Added
- `vsa-idle module list | enable NAME | disable NAME`: turns a bundled module on or off in `config.json` without hand-editing paths (`src/bundled-modules.js`, tests in `test/bundled-modules.test.js`).

### Known
- `npm audit` reports 10 findings (4 moderate, 6 high), all from `steamcommunity` (old `request`, `cheerio`, `image-size`), a dependency of the R4R bot with no newer upstream release. The idler alone has none. Nothing of these is reachable from the panel; the bot only talks to steamcommunity.com and rep4rep.com.

### Not verified
- Tests (236) and a headless browser only. Nothing was changed on any server. The merged folder has not been run on your PC yet; the R4R page has not been used with the real bot database.

## 0.10.0 - 2026-11-28

### Added
- **Clock and greeting.** The Overview shows the time in the chosen time zone in front of a greeting that follows it (night, morning, afternoon, evening).
- **Time zone and language.** The panel asks once for a time zone (no default) and a language; both are saved in `config.json` (`ui`) and changeable under the new **Settings** page. Languages: English (main), Polish, German, Russian, Spanish, French (`src/web/public/i18n.js`). Modules can bring their own texts (`translations`, `api.t`, `api.onLanguageChange`).
- **Settings per account.** Steam status, card farming on/off, rotation time and games at once per account (`accountSettings`, Settings > Accounts). The games to play stay global.
- **Statistics page.** Game hours per day and per account, local counters in `stats.json` (mode `600`, 90 days).
- **`login-qr`.** Sign in by scanning a QR code with the Steam mobile app (`steam-session`, `qrcode-terminal`).
- **Docker.** `Dockerfile`, `docker-compose.yml`, `.dockerignore`, and the environment variables `VSA_IDLE_WEB` and `VSA_IDLE_WEB_HOST`.
- systemd unit: optional `ReadWritePaths=-/home/USER/.config/r4r/panel` for the R4R page.
- The project is called **VSA Core** as a whole (README); command and folders keep their names.

### Changed
- New runtime dependencies: `steam-session` 1.9.4 (was already installed through `steam-user`, now listed directly) and `qrcode-terminal` 0.12.0.
- The statistics wording in the roadmap now separates local counters (fine) from usage statistics sent anywhere (never).

### Not verified
- Tests (161) and a headless browser only. QR login, the Docker files, the statistics against a real day of idling, per-account settings on live accounts, and the translations (no native-speaker review) have not been checked by the author.
- The panel texts that come from the server (error messages, log lines) are English in every language.

## 0.9.0 - 2026-11-28

### Added
- **Modules.** Other tools can add a page to the panel (`modules` in `config.json`, absolute folder paths, at most 8; `src/web/modules.js`). A module has a manifest, a server part reached at `/api/modules/<id>/...` after sign-in, and a view script served from the panel's own address (strict CSP unchanged). Broken modules are skipped with a reason. Modules run inside the panel process, so the security guarantees cover the core only.
- The first module, the R4R bot page, ships with the rep4rep bot 2.2.0.
- The zip carries your round icon in `extras/icon.png` (git-ignored) with a copy command in the README, because the separate icon download was missing.

### Not verified
- Tests (140) and a headless browser only. The module system was exercised with the R4R module against a test database, not on the VPS.

## 0.8.2 - unreleased

### Changed
- Sign-in page: with a panel user name and password set (`web-password`) the form shows both fields stacked, puts the cursor in the first one, lets a password manager fill it, and explains how to get back to the token (`web-password --remove`). Without them the hint explains how to set them up.

## 0.8.1 - unreleased

### Changed
- **Round logo.** The picture in the sidebar, on the sign-in page and as the avatar in the top bar is now round, and it is your own tab icon (`icon.png` etc. in the data folder) when you have one; otherwise the built-in mark, now also round. The browser tab shows the file as it is, so use a round PNG with a transparent background for a round tab icon.

## 0.8.0 - unreleased

### Added
- **A new access token at every start** (`web.rotateToken`, default `true`). It is printed in the terminal when output is a terminal (never into the panel's log), and `web-token` shows the current one.
- **Panel user name and password** (`vsa-idle web-password`, `--remove` to undo): stored as a salted scrypt hash in `web-auth.json` (mode 600). With it set, the panel asks for them and the token is refused for sign-in and for API calls. A wrong user name is checked as slowly as a wrong password, and failures are rate limited like before. `GET /api/auth` tells the sign-in page which form to show.
- `doctor` shows which sign-in the panel uses.

### Changed
- **Name: VSA Core, Control center** (page title, sign-in page, sidebar). The tab icon is unchanged for now; a new one can be placed in the data folder as `icon.png` (see README).
- **Liquid glass look**: a bright rim along the edges, a soft sheen across each surface, stronger blur and colour boost, and two slow colour orbs behind the glass (switched off with the system "reduce motion" setting). Styles only; no new requests, fonts or scripts.

### Not verified
- Sign-in with a password and the glass look were checked with tests and a headless browser, not in your daily browser. Browsers that do not support `backdrop-filter` show plain translucent panels.

## 0.7.1 - unreleased

### Changed
- **New panel look: frosted glass.** Blurred blue-teal background, a floating sidebar with grouped menu and a top bar (status, theme, sign out), light frosted cards with dark text, a greeting and four number cards on the Overview (accounts online, games playing, card drops left, countdown to the next change), cards that lift when hovered. Light and dark theme and the phone layout are kept. Only styles and layout changed; no new requests, fonts or scripts, and the strict Content-Security-Policy still applies. Checked in a headless browser only.

## 0.7.0 - unreleased

### Added
- **`vsa-idle doctor [--offline]`**: checks the Node version, the data folder (and its permissions), `config.json`, each saved login (days left, masked name) and, unless `--offline`, whether `steamcommunity.com` and each game-picture server answer from this machine (a picture probe for app 730 must return a JPEG). Prints OK / WARN / FAIL lines, no secrets, exit code 1 on a failure.
- **Farming page in the panel.** On/off, games at once (1 to 32) and minutes between drop checks (5 to 360), saved to `config.json` and applied at once (`POST /api/farm`); per account the games with drops left (drops, recorded hours, Playing / Queued) and when the badge page was last read, or why it could not be.
- **`login ACCOUNT --guard-file FILE`**: the Steam Guard code is made from the `shared_secret` in a JSON file of the R4R bot's format. The secret stays in memory for the login only. Wrong code: the login stops with a clock hint. E-mail codes are still typed.
- `docs/VERIFY.md`: an ordered checklist for checking this version on a live account.

### Changed
- The farming reader is always available to the daemon, so farming can be switched on from the panel without a restart. With `farm.enabled` false nothing is read from `steamcommunity.com`, as before.

### Not verified
- The badge page parser has not seen a page with card drops (the test account has none). The Farming page shows whatever the parser finds.
- The picture server addresses are still unfetched; run `vsa-idle doctor` to test them from your machine.
- `--guard-file` was checked against the reference algorithm in tests, not against a live login.

### Not in this version
- QR-code login, statistics, per-account settings, panel modules (rep4rep bot first), Docker and a ready systemd unit.

## 0.6.0 - unreleased

### Added
- **Steam status** (Online, Away, Invisible, Offline, as in the Steam client's menu): new `away` value for `persona`, and a switch on the panel's Overview page that applies at once to every account, is saved to `config.json` and is re-applied after each reconnect. The rotation is not restarted.

### Not verified
- `away` and `offline` were not tried against live Steam, and neither was changing the status while games are being played. Which of these statuses still counts the playing time is not checked either.

## 0.5.1 - unreleased

### Added
- **Game pictures** in the panel (`web.artwork`, on by default): the vsa-idle process downloads each game's public header picture, caches it in `artwork/` (private files) and serves it to the panel, so the browser makes no outside requests. Letter tiles remain where no picture is found. `purge` deletes the cache. Checks: numeric app IDs only, fixed server list, JPEG only, 400 KB limit, no redirects, no credentials, four downloads at a time, misses are remembered for six hours.
- **Tab icon**: a built-in icon, or your own `icon.png` / `icon.jpg` / `icon.webp` / `icon.ico` from the data folder (image type is checked from the file contents, 512 KB limit).

### Not verified
- The picture addresses (`shared.fastly.steamstatic.com/store_item_assets/...` and `cdn.cloudflare.steamstatic.com/steam/apps/...`) were written from memory and not fetched; the download code was tested with a fake server only.

## 0.5.0 - unreleased

### Added
- **New web panel design.** Sidebar (bottom bar on phones) with Overview, Games and Log; light and dark theme following the system with a manual switch; system fonts only.
- Overview: one lane per account with its status, a timeline of the rotation batches that fills up until the next change, a live countdown, and the games being played (with names from the library).
- Games: presets for the rotation time (30 min to 3 days), a stepper for the batch size, a live summary of what the settings will do, a searchable game list with the order of the chosen games, "Select shown" and a bar that appears when there are unsaved changes.
- Log: filter by level and text, follow switch, copy shown lines.
- `nextPlanAt` in the account state, and the farming settings (read only) in `GET /api/settings`.
- Tests that the page works under the strict Content-Security-Policy and that every element the script looks up exists.

### Changed
- `vsa-idle status` shows masked login names, as the rest of the output does.
- Dropped the idea of converting cards to gems from the roadmap.
- The panel keeps nothing in the browser (the theme choice lasts until the page is reloaded).

### Not verified
- The new panel was rendered in a headless browser with simulated accounts (dark, light, phone width), and the first live check on a real session showed the previous design working. The new design has not been used with live Steam yet.

## 0.4.0 - unreleased

### Added
- **Game selection for the rotation**: `idle.mode` (`all` or `selected`) and `idle.selectedApps`. In `selected` mode only those games rotate, in the order given; games the account does not own are skipped.
- **Rotation time** is editable at runtime (`idle.rotateHours`, `idle.batchSize`) from the web panel; saving restarts the rotation at the first batch.
- Web panel form "Games and rotation" (`GET/POST /api/settings`, `GET /api/accounts/<id>/library`). Only `mode`, `selectedApps`, `batchSize`, `rotateHours` and `excludeApps` can be changed; the file is rewritten atomically with mode 600 and other keys are kept.
- Tests for selection, config validation, settings file handling, the idler restart and the new routes.

### Changed
- Panel layout: the games form and its checkboxes were stretched by the generic form styles; fixed (checked in a headless browser, light and dark).
- The login endpoint accepts bodies up to 4 KB only; the settings endpoint up to 256 KB.

### Not verified
- Not run against live Steam. The game list in the panel comes from what Steam reports as owned and cached.

## 0.3.1 - unreleased

### Added
- `test/guarantees.test.js`: fails if the code calls any Steam function beyond logging on and off, playing games, setting the online state and reading the library, mentions group / friend / chat / trade / key calls, loads modules such as `child_process`, adds a dependency besides `steam-user`, or names an internet host other than `steamcommunity.com`.
- `docs/ROADMAP.md`: principles, status, the planned order of work and what is deliberately not planned.
- README section "What it will never do to your account".

## 0.3.0 - unreleased

### Added
- **Web panel** (`web.enabled`, off by default, loopback only): accounts with status, mode, games playing, card drops left and batch; the recent log; pause and resume per account.
- `vsa-idle web-token [--new]` and a private `web-token` file (random 256 bits, mode 600).
- Access control: token-opened session, constant-time comparison, rate limit on wrong tokens, `Host` allow-list against DNS rebinding, same-origin JSON-only `POST`s, strict Content-Security-Policy, no external resources.
- Idler status, pause and resume, and an in-memory log buffer behind the panel.
- Tests for the server (auth, origin, host, rate limit, session expiry, body limit, no `innerHTML`), config, token file and pause/resume. The page was also rendered in a headless browser.

### Not verified
- The panel has not been used with a live Steam session. Signing in with a password is not offered in it on purpose.

## 0.2.0 - unreleased

### Added
- **Card farming** (`farm.enabled`, off by default): reads the badge page, plays the games that still have card drops left (up to `farm.simultaneous` at once, most played first), re-reads every `farm.recheckMinutes`, and falls back to the normal rotation when nothing is left.
- `vsa-idle farm-check ACCOUNT [--save-html FILE]` to check what the badge page returns without playing anything.
- Web session handling: cookies stay in memory, go only to `steamcommunity.com`, and are renewed when Steam stops accepting them.
- Tests for the page parser (on a self-written fixture), the fetcher, the planner, the config and the farming flow.

### Not verified
- The badge page layout and Steam's playing rule are assumptions; nothing has been exercised against live Steam yet.

## 0.1.0 - 2026-11-04

First version. Written from scratch by VSA.

### Added
- `login` (one-time, hidden password input, Steam Guard prompt) saving a login token instead of a password.
- `run` / `run --dry-run`: idles owned games in batches of up to 32, rotating on a timer; restarts keep the current batch; several accounts supported.
- `status`, `logout`, `purge`.
- Pauses when another Steam session starts a game; reconnects with backoff; exits with code 78 when the saved login is no longer accepted.
- Invisible profile by default, masked login names in logs, private files (700/600), no telemetry.
- Hardened systemd unit, unit tests, CI, Dependabot, issue/PR templates.
