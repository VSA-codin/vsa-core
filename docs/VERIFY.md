<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Checking this version on a live account

Everything below was written and tested without a live Steam session. This list is the order in which to check it, with what you should see and what to report if you do not. Do the steps in order; each one assumes the earlier ones passed. Commands use `vsa-idle` as short for `node bin/vsa-idle.js`.

Use an account you can afford to have a problem. Nothing here changes your profile, friends, groups or inventory.

## 1. Setup check

```
vsa-idle doctor
```

Expected: every line `[ OK ]`, except a `[WARN]` for no saved logins if you have not signed in yet.

- `Network` lines say whether `steamcommunity.com` and the picture servers answer from this machine.
- `Game pictures` should say one server gave a JPEG. If both warn, game pictures will stay letter tiles; the warning names the host and the reason. Report that text, it shows which address is wrong.

## 2. Sign in

```
vsa-idle login ACCOUNT
```

Type the password (hidden) and the Steam Guard code. Expected: `Login saved (valid until ...)`.

Optional, if you keep an authenticator file in the format of the Steam Guard tools (`r4r/steam-2fa`):

```
vsa-idle login ACCOUNT --guard-file /path/to/steam-2fa.json
```

Expected: the line `Using the Steam Guard code from the Guard file`, then `Login saved`. If Steam rejects the code, check the computer's clock first. Report if a correct file is rejected on a machine whose clock is right.

## 3. Dry run

```
vsa-idle run --dry-run
```

Expected: your game count, the plan (batch 1 of N) and exit without playing anything.

## 4. Start with the panel

Set `"web": { "enabled": true }` in `config.json`, then `vsa-idle run`. The token is printed in the terminal at start (a new one each run); `vsa-idle web-token` shows it again. Optionally try `vsa-idle web-password`, restart, and sign in with the user name and password (the token must then be refused). Open `http://127.0.0.1:8787/` (on a VPS: through an SSH tunnel, see the README).

Check:

- Overview shows your account and the games being played.
- **Game pictures:** real header pictures appear next to game names within a few seconds. If you only see letter tiles, step 1 told you why.
- **Games page:** change the rotation time, press save. The log (Log page) shows `settings changed from the web panel`, and `config.json` has the new value.
- **Steam status:** switch between Online, Away, Invisible and Offline. In your Steam client (on another device) your status should follow. Report what you see for Away and Offline, and whether the games you idle still count hours (Steam shows playtime growing on the game's page after a few hours).

## 4b. Clock, language, settings, statistics (0.10.0)

- After signing in, a window asks for a **time zone**. It cannot be closed without choosing. Pick yours (and a language), press Continue. The time before the greeting must match your clock; the greeting must fit the hour (night until 05:00, morning until 12:00, afternoon until 18:00).
- Settings: change the language; every page changes at once. Report any text that stayed English or looks wrong in your language.
- Settings > Accounts: set a different Steam status for one account only and save. In the Steam client that account should follow it, the others not. Clear it with "Same as everyone".
- Statistics: after an hour of idling, the day's bar and the totals must be above zero (they count once a minute while an account is online). `stats.json` must exist in the data folder.
- Report: anything the panel could not do, the exact line in the Log.

## 4c. (removed) the old R4R module page

Since 0.32.0 the Rep4Rep bot is built in and the old module page does not exist; see section 8. The 2FA page is built in since 0.32.1 (section 9).

## 4d. Profile names and games per account (0.12.0)

In the panel, the account names (Overview, Games, Settings) should be the names from your Steam profiles, emoji included; for a moment after the start they are the masked logins. On **Games**, pick an account in "Settings for", switch on "Own games and rotation for this account", choose games and save. Check in the terminal that only that account logs `idling batch ...` again, and that the other accounts keep playing what they played. Switch it off and save to return it to the settings for everyone. Report if a name stays masked or the wrong account restarts.

## 5. Card farming

You need an account that still has card drops. A test account without any cannot verify this.

```
vsa-idle farm-check ACCOUNT --save-html badges.html
```

Expected: a list of games with drops and a total that matches what the Steam badges page shows in your browser (`https://steamcommunity.com/my/badges`). If it says it found no game rows or the numbers differ, keep `badges.html` and report the difference. Do not post the file: it contains your profile page.

Then, in the panel, open **Farming**, switch it on and save.

Expected:
- the Log page says `farming cards in N game(s)`;
- the Farming page lists the games with `Playing` or `Queued`;
- in the Steam client the account shows the games as being played (if the status is Online);
- after the first card drops, the number of drops left goes down at the next check (default every 15 minutes).

Report: whether the numbers match Steam, whether `Playing` games are the ones with the most hours, and whether cards actually drop.

## 5b. QR login (optional)

```
vsa-idle login-qr
```

Expected: a QR code in the terminal; scan it with the Steam mobile app (Steam Guard, "Sign in with QR code") and approve; the line `Signed in as ...` follows. Report the exact message if it expires or fails (do not post the code).

## 5c. Add account in the panel (optional)

Open the panel, **Add account**, **Show QR code**, scan it in the Steam app (Steam Guard, "Sign in with QR code") and approve. Expected: the page says "Signed in as xx***x. It is idling now."; the account appears on the Overview within a few seconds and the log shows `added from the web panel`. Check that `tokens.json` now holds the account and that a restart brings it back. Report the exact message if the code expires, if the page shows an error, or if the account does not appear (do not post the code).

## 6. Move to the server

Only after the steps above passed on your PC.

1. Stop ASF if it runs on the server: `sudo systemctl disable --now asf`.
2. Install vsa-idle there, sign in (`login`), run `doctor` and `run --dry-run`, then start the service.
3. Open the panel through an SSH tunnel and repeat steps 4 and 5 quickly.
4. R4R page: `git pull`/unpack the new version, `npm install`, `node bin/vsa-idle.js module enable r4r`, create `~/.config/r4r/panel` (`mkdir -p`), restart the service. The "R4R bot" page must list the accounts; pause it and check that the next hourly run prints `Paused from the web panel`. The old bot folder (`~/apps/R4R-bot`) keeps working until you switch it to `r4r/` of this project; do that deliberately, one step at a time.
5. Docker (instead of the systemd service, never both): follow the README section "Docker" and repeat steps 4 and 5.

## What to send back

For anything that failed: the exact line printed, the step number, and the output of `vsa-idle doctor`. Login names are masked in the output; do not post tokens, the web token or Guard codes.

## 7. Version 0.31.0: encryption, sandbox, TLS (check live, nothing here was run against your server by the author)

Before the update: `vsa-idle backup` (a backup holds plain content; sealed files cannot go back to a version before 0.31.0 without it).

1. After `deploy.sh` says `Done: version 0.31.0 is running`: `ls -l ~/.config/vsa-keys` (two `.key` files, mode 600, folder 700) and `node ~/apps/vsa-core/bin/vsa-idle.js vault status` (both `OK`).
2. `head -c 40 ~/.config/vsa-idle/tokens.json` must start with `vsa-enc1.`; `ls ~/.config/vsa-idle` must show no `tokens.json.prev` with plain text (`vault seal` lists leftovers). Then `vsa-idle vault seal-config --dry-run` and, if the list is right, `vsa-idle vault seal-config`; check the service starts, then delete `config.json.before-seal-*`. Then `vsa-idle vault seal` once for `steam-2fa.json`, `steam-passwords.json` and the pending files.
3. The service still signs in all accounts (`journalctl -u vsa-idle -n 80 --no-pager`), and the R4R page and the 2FA page open. If a page says the module stopped or did not start: `journalctl -u vsa-idle | grep "module "`. There is no stop-gap that runs a module without isolation (removed in 0.37.0): fix the reason in the log (usually the Node.js version) and restart.
4. 2FA page in the sandbox: **Copy code** for one account (needs a stored secret); the set-up path signs in with steam-user inside the sandbox, not tried anywhere yet, use an account you can afford to lock out.
5. R4R page: add a QR account, then `ls ~/.config/r4r/panel` shows `qr-sessions.json` starting with `vsa-enc1.`; next bot run: `journalctl -u r4r-bot -n 80 | grep -E "QR|qr:|SESSION"`. After the first bot run `sqlite3 ~/apps/vsa-core/r4r/steamprofiles.db "select substr(cookies,1,9) from steamprofiles limit 3"` shows `vsa-enc1.`.
6. TLS (only if you move the panel off loopback): `curl -skI https://NAME:8787/ | grep -i strict`; the login sets `__Host-vsa_idle_session`.
7. Windows: `vsa-idle acl check`, then `vsa-idle acl fix`, then `acl check` again; report the lines printed.

## 8. Version 0.32.0: the built-in Rep4Rep bot (check live, nothing here was run against live Rep4Rep or Steam)

1. After the deploy: `vsa-idle r4r status` (accounts switched on, key set or not). If the key is missing: `vsa-idle r4r key`.
2. Panel, **Rep4Rep** page: your QR-signed accounts are listed by profile name. Switch the bot on and one account on, press **Run now**, then `journalctl -u vsa-idle -n 80 --no-pager | grep -E "R4R|Rep4Rep"`. Expect "starting, up to N comment(s)", then "comment posted and submitted" or "no new tasks right now". A message "the web session is not accepted" means the account renews its session; try again after a minute.
3. On Rep4Rep itself the comment appears within a few minutes (it verifies them).
4. `ls ~/.config/vsa-idle` shows `rep4rep-key` and `rep4rep.json`; both start with `vsa-enc1.`. Nothing like `steamprofiles.db` or a cookie file is written by 0.32.0.
5. `systemctl status r4r-bot.timer` must be inactive (the deploy switched it off).
6. When all is fine: `vsa-idle backup`, then `vsa-idle r4r purge-old` (lists) and `vsa-idle r4r purge-old --yes`. Afterwards `~/.config/r4r` holds only the 2FA files.

## 9. Version 0.32.1: the 2FA page is built in, card-drop reading is stricter (check live)

Legend: [auto] covered by an automatic test, [mock] test with fake services, [live] needs a real account.

1. [mock] The panel shows **2FA** in the main menu without any `module enable`. `vsa-idle module list` says "built in". `"twofa": { "enabled": false }` in `config.json` removes the page after a restart.
2. [live] 2FA page: **Copy code** for an account that has an authenticator (the code works on Steam). The set-up of a new authenticator (begin and finish with the code Steam sends) has never been tried on a real account: use one you can afford to have a problem.
3. [live] The 2FA page runs in the module sandbox. If it does not start (`journalctl -u vsa-idle | grep "module "`), report the message; there is no unisolated fallback since 0.37.0.
4. [mock] Card farming: a badge page without rows, or with rows whose drops text is not understood, is shown as "Could not read drops: ..." and not as "no card drops left". [live] To check on a real account: `vsa-idle farm-check ACCOUNT --save-html badges.html` (the file can hold your profile name, do not share it unredacted) and look at the "N card drops remaining" wording; report it if the panel says "not understood" for a game that has drops.

## 9. Bundled modules (0.33.0)

Nothing in this section was tried in a browser or against live services by the author; the tests use fakes. Status: [mock] = covered by tests with fakes, [live] = still to check by you.

1. [mock] `vsa-idle module list` shows the eight modules; `module enable NAME` adds one, `module disable NAME` removes it. [live] Enable one, restart `run`, open its page.
2. [mock] Granted read capabilities work and un-granted ones are refused, in the sandbox and without it. [live] On **Account diary**, **Farm insights** and **Stats studio** the account names must be profile names or "Account xxxx", never a login.
3. [mock] The data folder `<data dir>/modules/<id>/` is writable only by its module. [live] After using Rotation presets, check that the file `presets.json` appears there and nowhere else.
4. [live] **Steam Store Explorer:** press "Check the source". It must say the source answered. If not, the answer format of the store search differs from what `provider.js` expects; report the text.
5. [live] **News Watch:** same, "Check the source" (`api.steampowered.com`, ISteamNews). Follow one game (for example 440) and check that posts appear and their links open Steam pages.
6. [live] **Card Market (experimental):** "Check the source", then add one card with its exact market name (copy it from the Market page of a card; `753` is the AppID of Steam itself, a game card uses the AppID of the game). Check that the price has the right currency. A "429" must pause requests; do not press refresh repeatedly.
7. [live] **Resource History:** after a few hours, the charts show a line with gaps for the time the program was stopped, not zero. CPU is a difference between two readings, so the first sample has no CPU value.
8. [live] On a phone, open each page once: tables scroll inside their own box, charts fit, nothing jumps (the panel redesign comes next and will revisit this).

## 10. Panel look and phone layout (0.34.0)

Seen in Chromium with test data only (phone 390 px, tablet 900 px, desktop 1440 px, dark and light). A real phone can behave differently: please check, and tell me what still moves.

1. [mock] No layout shift while loading and no page growth while scrolling, in the emulated phone (`cls` 0, height unchanged over two refreshes). [live] On your phone: open Overview, scroll to the middle, wait 15 seconds. The content must not jump. Do the same on Farming and Statistics.
2. [live] iPhone: tap the search field on Overview. The page must **not** zoom in. Android: same.
3. [live] The bottom bar stays at the bottom while you scroll and while the browser bars hide and show; it does not cover the last card (there is room under the content). Check with the keyboard open too.
4. [live] "More" opens the sheet, a tap outside or on a page closes it, Escape closes it with a keyboard. The page you are on is marked, also when it is inside "More".
5. [live] Rotate the phone: the layout changes without losing the page.
6. [live] Light and dark theme (the switch in the top bar, "System theme" follows the phone). Text readable in both.
7. [live] A lost connection (stop the service for a moment): the red notice appears over the page and the content does not move.

## 11. Glass look, sign-in, phone bar and Steam group (0.35.0)

Seen in Chromium with test data only. The group join has never been tried against live Steam.

1. [mock] Sign-in: the card is readable, the token field and "Sign in" work, "Show" reveals the token. [live] On your phone and your computer, in both themes.
2. [mock] After a correct token the particles form "Welcome back to VSA Core" (or its translation), then the panel appears; a key press or a tap ends it at once. [live] With the system setting "reduce motion" on, the words only fade. Reloading the page while signed in must **not** play it again.
3. [mock] Phone bar: five places with names, the round marker moves under the open page, "More" holds it while the sheet is open. [live] On a real phone: scroll a long page and watch the bar (it must stay put while the browser bars hide and show), open the keyboard on a search field, rotate the phone. Tell me what still moves.
4. [mock] On a phone and a tablet nothing is blurred (`test/panel-layout.test.js`). [live] On a computer the side menu and top bar blur what scrolls under them; if scrolling is not smooth on your machine, tell me and I will remove the blur there too.
5. [mock] Steam group page: the join logic, the answers *In the group* / *requested* / *no web session* / *failed*, the refusal of other links, and that nothing but the link is stored. [live] Run `vsa-idle group show` (must say "not set"). Then `vsa-idle group set https://steamcommunity.com/groups/NAME` with the project group, open the page, tick **one** account you can afford to have a problem and press Join.
6. [live] Check on steamcommunity.com that this account is in the group. If the panel says *requested* and the account is a member, the profile is private (expected). If the account is **not** a member after a minute although the panel said *In the group*, that is a bug: send me the log lines that start with `Project group:`.
7. [live] Press Join for the same account again: it must not break anything (what Steam answers for a member is not known).


## 0.36.0: module manager, own modules, API

1. Open **Module manager**: the modules you enabled show "Running"; others "Off". Switch one on, restart, check it runs.
2. `vsa-idle module scan /path/to/folder` on a folder with `eval(` in it: it must say blocked. `module add` of a clean folder must ask for "yes", then the module appears under "Added by you".
3. Change one byte of an added module's file: after restart it must not start (log says the files changed since approval).
4. API page: make a token, then `curl -H "Authorization: Bearer vsa_..." http://127.0.0.1:8787/api/v1/status`; without the header it must answer 401; after revoking, 401 again.


## 0.38.0: Docker layout and sessions

1. Docker only: `docker compose build && docker compose up -d`; `docker compose ps` shows "healthy"; `docker compose exec vsa-core node bin/vsa-idle.js vault status` is OK; log in (QR), then `docker compose down && docker compose up -d` and the account is still signed in; `docker compose exec vsa-core ls /keys /data` shows the five folders. NOT RUN by the author.
2. Settings → Sessions → "Sign out everywhere": a second browser that was signed in must be asked for the sign-in on its next click.
3. Leave the panel open and unused for more than 8 hours: the next action asks for the sign-in again.
