<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Changelog

## 1.0.0

- **Version number 1.0.0 for the first public release on GitHub (the owner's decision).** No program code changed since 0.103.0. The number is a label: `vsa-idle release-gate` still reports what is not done (installers, signing, tests on every platform, live Steam, outside review), and so does `docs/PUBLIC-READINESS-REPORT.md`; they are not changed by the number.
- The repository now carries a `.gitleaks.toml` that lets a `gitleaks` scan pass by naming the exact files that hold look-alike secrets (SHA-256 sums in `integrity-manifest.json` and fake values in six test files). Scan: `gitleaks detect --no-git --source . --redact` (clean on 0.103.0 files with this config, run on Windows with gitleaks 8.30.1).
- **CI and repository build fixed before the first push could pass.** The CI workflow now runs the `steam-user` fix after `npm ci --ignore-scripts` (a test checks it). The repository tree is built from the tested working tree (the documents are no longer rebuilt from an older README, the generated documents and the example modules carry no signature header, the sample names in tests are replaced in every spelling, the integrity manifest is regenerated after the signatures). The whole test suite, `npm run check`, the audit gate and the platform smoke test pass on a clean copy of the repository on Linux with Node 22; Windows, macOS, ARM and Node 24/26 were not run here.

## 0.103.0

- **Fewer modules running: `"lazyModules": true` (off by default).** A module's process starts at its first request and is ended after 10 minutes without requests; the next request starts it again. Each module process takes about 38 MB (about 36 MB of it is Node itself), so on a 1 GB server this lets you keep many modules enabled without having them all in memory. Modules that do work between requests (their code uses a timer: 7 of the bundled ones, and any module from outside that does) are recognised by a text search of their .js files and always keep running. An idle stop is not reported as a crash and sends no `module.crashed` event. Isolation is unchanged. See docs/CONFIGURATION.md.
- 5 new tests (`test/lazy-modules.test.js`): no process before the first request, the default still starts at once, the idle stop and restart, the timer modules stay on, the config value.

## 0.102.7

- **Spec review (section 8).** New `docs/SPEC-ACCEPTANCE-REVIEW.md` maps every item of section 8 of the specification to test files and lists what could not be run here. The mapping is by keyword, not a line-by-line review, and says so.
- **Test:** a sign-in block ends by itself after one minute, and a flood from 100 different addresses cannot lock the owner out for longer than that (the one case in 8.4, "lockout DoS", that had no test). No program code changed.

## 0.102.6

- **Security: a module can no longer open the Core's debugger.** Node starts a debugger on an open port (127.0.0.1:9229) when a process receives SIGUSR1, and `process._debugProcess(pid)` sends that signal to any process of the same user. Tested here: a module running only under the Node permission model could do this to the Core (without the system sandbox: bundled modules, or any module on a system without bubblewrap). The Core now installs a SIGUSR1 listener first thing (`src/sigusr1-guard.js`), which stops Node from starting the debugger; a test proves that without it the debugger opens and with it nothing does. This was item 8.3 of the specification's acceptance tests (`process._debugProcess()`), which had no test.
- **Panel:** the side menu showed a horizontal scroll bar because a long module name ("DLC & Ownership Tracker") made the module list wider than the menu. The list now keeps to the menu's width and long names end with an ellipsis.

## 0.102.5

- **Panel on a phone:** all 14 pages were opened in headless Chrome at 320, 390 and 768 px wide; none scrolls sideways. Two fixes: on a 320 px screen the four Steam status choices (Online, Away, Invisible, Offline) were cut off by their box, they now go in two rows; and "Sign out everywhere" was a borderless button that looked like plain text, it is now a normal visible button.
- Found while measuring: a module process costs about 36 MB just for Node itself; V8 flags do not reduce that. Only starting fewer modules does.

## 0.102.4

- **Fix: the Oversight page never opened.** Its menu link showed the Overview instead (the page was missing from the panel's list of views), and its data call failed with "Could not read this page" (the inbox variable was declared in another function). Both fixed; a test now checks that every page of the panel is in the list of views, and one checks where the inbox variable lives. Found by opening the panel in a real browser, which the earlier tests did not do.
- **Oversight page:** it now shows the memory and CPU time of each running module (a module that is not running says so), uses the same header and block spacing as the other pages, and the warnings about logins and the key recovery copy are translated in all six languages.
- **Time zone is a drop-down, not a typed field**, grouped by region (Africa, America, Europe, ...), in Settings and in the first-run dialog. A zone saved earlier that is not in the browser's list stays as the first entry.
- **One look for controls:** every button, text field and drop-down now has the same font size (15 px) and drop-downs the same corner radius as text fields; buttons of the quiet, primary and danger kinds have the same minimum height; the time fields are as tall as the other fields; blocks on a page are 16 px apart.

## 0.102.3

- **Fix: the panel refused to switch on a ninth module** ("Invalid config: \"modules\" must be a list (at most 8)"). The limit of 8 dated from when there were eight bundled modules; there are more than 25 now. The limit is one number in `src/module-limits.js` (40), used by the config check, the module store and the panel. Every running module is a process of its own, so a small machine runs fewer: the Observatory shows what each one uses.
- **Fix: on the Modules page the hint "To add a module of your own..." was added again on every refresh**, so it showed several times. The same mistake is fixed for the API page hint and the project-group note.

## 0.102.2

- **`scripts/platform-smoke.js`:** a smoke test that runs on any operating system with a fresh, empty data folder in a temporary place: help, `doctor` (program files match the manifest), config, backup then recovery drill, a wrong backup password is refused, the release gate answers, nothing is left running. It prints the OS, architecture and Node version, makes no network connection and touches no real keys. It is evidence for these steps only.
- **CI:** the workflow now has a `platforms` job for Linux x64, Linux arm64, Windows and macOS (Node 24), each running `npm run check`, the smoke test and `npm test`. Windows, macOS and arm64 are marked experimental (a failure is shown, the build is not stopped): the module sandbox exists only on Linux. No run of these jobs is recorded yet, so the gate item `QA-CI` moves from FAIL to NOT RUN, not to PASS.
- **Docs:** the Docker guide says where Docker comes from and that nothing here installs it.

## 0.102.1

- **New read-only module capability `gameMetadata`** (spec 24.2): `get(appId)`, `search(query, limit)` and `status(appId)` give a bundled module the public game names the signed-in accounts already know, and a COUNT of how many accounts own an app. Never which account, never a login, library size or private data. Arguments are checked (a bad one is a 400), results are capped at 50, a module from outside cannot hold it, and without the owner's grant every call answers 403. Added to the module SDK, the manifest schema, the policy engine's read-only list and the module kit.
- **Docs:** the master matrix has a new table for the specification's `VSA-INSTALL-*`, `VSA-DOC-*` and `VSA-RELEASE-*` items, with honest states (installers are MISSING).
- **Test fix:** a Game Save Manager test could fail by chance (an `AAAA` run inside random ciphertext); it now checks for a file name and the repeated bytes of the big save.

## 0.102.0

- **Panel: Oversight page.** One screen with the Notification Center inbox (read, read all, remove, clear with confirmation), the Module Observatory and the Account Security Monitor view. Owner only; new API routes `/api/oversight` and `/api/inbox`, both on the control-plane whitelist.
- **Rotation Presets: time windows.** A preset can have weekday + from/to windows in a time zone of your choice (windows may span midnight and belong to the day they start). The module only PLANS and shows what would be active and when it changes next; it cannot change your configuration, so nothing is applied automatically.
- **Module metrics.** On Linux the Observatory shows the CPU time and resident memory of each running module process (read from /proc: numbers only, process tree summed). Every module process now also has a 256 MB V8 heap cap. CPU is observed, not limited; there are no cgroup limits. Where the system cannot tell (Windows, macOS), the panel says "not measured".

## 0.101.1

- **Fix: `vsa-idle drill` reported every real backup as FAILED.** The drill restores the backup into a temporary folder, where the secret files (`tokens.json`, `rep4rep.json`, `steam-2fa.json`) are sealed with this machine's keys, and then tried to read them as plain JSON ("not valid JSON"). It now opens each sealed file with the key and parses what is inside; a file that does not open, or is not JSON after opening, still fails the drill. The backup itself was never damaged: `backup-verify` and the first three drill steps were passing.

## 0.101.0

- **Destination broker (spec 22.7, 25.1).** `vsa-idle destination add NAME URL --events E[,E] --yes` adds an address that a module you granted the new `deliver` permission may send signed messages to. The address is sealed with the Vault (a webhook address can hold a token) and never shown again. A module can name a destination and hand over a JSON message of at most 8 KB with the three signature headers; it cannot choose an address, port, method or other headers, and gets back the HTTP status only. Core refuses everything under Strict Offline, accepts only an event the owner allowed for that destination, refuses non-public addresses (`--allow-private` for a LAN address; the cloud-metadata range is never allowed), connects to the address it checked, follows no redirects, limits sends (30 a minute per destination, 10 per module) and writes an audit line with the name and event only. `list`, `remove` and `test` are also commands. Only a module shipped with the program may hold `deliver`.
- **Local Integration Bridge now delivers** to a destination named in an outgoing integration, when it holds `deliver`; with no permission or no such destination it still says plainly that nothing was sent.
- **Automatic backups are read back.** After writing a backup the program opens it with the configured password; a file that does not open is logged at once, and the local event `backup.verification.completed` is published with the result (it had no publisher except the chaos test).
- **Documentation (spec 32):** `docs/INSTALLATION/` (Windows, macOS, Linux, VPS, Docker, from source, upgrade, uninstall, troubleshooting), `BACKUP-RESTORE`, `CONFIGURATION`, `MODULES`, `FAQ`, `GLOSSARY`, `SUPPORTED-PLATFORMS`, `RELEASE-VERIFICATION`, `RELEASE-POLICY`, `openapi.json`, `CONTRIBUTING.md`, a draft `CODE_OF_CONDUCT.md` and issue templates. Every link, path and command in them is checked by a test. They say plainly that there is no Windows or macOS installer and that Docker was never built or run.
- **Public release gate (spec 34 to 39).** `vsa-idle release-gate` answers how far this version may be released: a channel, a verdict per area (source, installers, documentation, module ecosystem, Stable 1.0) and every item that is not PASS, with PASS, FAIL, NOT RUN, NOT VERIFIED or WAIVED and no score. `docs/PUBLIC-READINESS-REPORT.md` and `docs/RELEASE-CHECKLIST.md` are generated from it. A person records a check only a person can do in `release-attestations.json`; an accepted gap goes in `release-waivers.json` (reason, scope, expiry, approver). The current verdict is NOT READY: the one thing between this version and Public Alpha is a secret scan of the full git history, which this build cannot do.
- **Fix:** `package-lock.json` still said 0.48.0, so `supply notices` printed the wrong version.

## 0.100.0

- **Fix: `vsa-idle doctor` no longer reports a failed policy for modules that were built to hold `resourceRead`, `fileRead`, `events` or `network`.** The rule `module-grants-read-only` knew only three read views and so refused every bundled module that needs the host figures, a shared folder, the event bus or the Network Broker. It now accepts the five read-only views and names the brokered grants (`network`, `events`) in its result instead of hiding them. Anything else (a token, a session, a Guard secret, the profile names) still fails the rule and still blocks a config apply. The rule stays `enforce`.
- **Module authors (spec 33):**
  - `vsa-idle module create FOLDER` writes a small project with **no permissions**: `module.json`, `server.js`, `view.js`, `privacy.json`, `permissions.json`, `README.md`, `LICENSE` (full text for MIT and ISC), `CHANGELOG.md`, `SECURITY.md` and a test script. It asks the spec's questions in a terminal, or takes options. It installs nothing. It refuses to write a module that asks for something a module added from a folder cannot hold (`--maintainer` writes the bundled kind).
  - `vsa-idle module pack FOLDER OUT.zip [--key PEM]` builds a zip (the same files give the same bytes) with a provenance file: file hashes, an empty dependency list that says why, install scripts found, the scan result; with a key it adds a detached Ed25519 signature (Node's own crypto). `vsa-idle module verify-pack FILE.zip [--extract DIR]` reads the zip with the strict reader, compares digests, scans, checks the manifest and the Core range and the signature, and leaves the files ready for `module add`. Nothing is run, installed or sent.
  - An official SDK contract (`src/module-sdk.js`, SDK 1): the capability table, manifest rules, Core compatibility, `router`/`httpError`, and a JSON Schema of `module.json` generated from it (`docs/module-manifest.schema.json`).
  - `module-kit` knows invented `events` and `resourceRead`, and `module-kit check --maintainer` scans as a bundled module.
  - Five complete examples in `extras/module-examples/` (hello, read-only statistics, event-driven, network-enabled, local storage with export); not installed or started by Core.
  - A guide for module authors in `docs/MODULE-DEVELOPMENT/` (README, QUICKSTART, API, SECURITY, PUBLISHING).
- **Docs:** `docs/NEW-MODULES-MATRIX.md` (spec 26, generated from the manifests; a test keeps it in step), `docs/MODULE-ECOSYSTEM.md` (spec 20 rule by rule, with the gaps) and `docs/MODULE-DEPENDENCIES.md` (spec 25).
- **Not done:** the installation guides (spec 32), release gates and the public-release verdict (34 to 39), the installers (31), and everything listed as not done under 0.99.0 (delivery, module event subscription, module memory and CPU limits, pairing).
- After deploying: `vsa-idle doctor` should no longer show the policy FAIL. If it still does, run `vsa-idle policy` and send the VIOLATION lines.

## 0.99.0

- **Section 22 modules (spec 22.x), all optional and off until `vsa-idle module enable NAME` plus a restart:** Achievement Tracker, Hosting Advisor, Workflow Studio (simulation only: it never runs anything), Game Save Manager and Game Storage Manager (both read only, through the new File Access Broker capability), Knowledge Base (private notes, optional sealing with a passphrase), Community Game Database (signed datasets, Ed25519, keys you add), Shareable Reports Studio (redaction, preview, confirmation), Review Pulse and Steam Deck & Linux Explorer (public store data through the Network Broker, only when you press Refresh), Workshop Watch (local only), Local Integration Bridge (signs and verifies messages; **delivers nothing**) and Fleet Manager (a register you keep by hand).
- **Game Hub** gets a play status (to-play, to-finish, to-watch), a filter by it, and CSV import and export (22.17).
- **Core:** a read-only File Access Broker capability `fileRead` (folders you choose with `vsa-idle file-root add NAME FOLDER`), a new Network Broker endpoint `store.reviews`, a module capability `events` (publish three public event types, read public ones), new publishers on the event bus (`resource.threshold.exceeded`, `module.permission.revoked`), and a shared provenance helper for modules.
- **Panel (23.x):** Store Explorer shows collections, price history and the list; News Watch has a reminder form; Card Market Watch shows the daily history; Rotation Presets can export a pack. These screens were not opened in a browser.
- **Fix:** the shared helper `seal.js` spelled out names the module scanner refuses, which would have stopped every bundled module that reads `_shared`; found by an existing test and fixed before release.
- **Not done, on purpose or for lack of a mechanism:** delivery of anything outside this machine (no destination broker), remote control or pairing between installations, subscribing a module to Core events, writing into a game's folder, a Steam Workshop reader, official Steam Deck data.
- After deploying: a module you enabled earlier keeps its old grants. To let News Watch, Card Market Watch or Game Hub publish events, run `vsa-idle module approve ID --grant LIST` with the capabilities it needs plus `events`, then restart.

## 0.98.0

- New optional module **DLC & Ownership Tracker** (spec 22.12): a list of the games and add-ons you say you own, with AppID/PackageID links, add-ons split into not owned / not known / owned per game, notes, a history of changes of "owned", CSV/JSON import and export. "Not known" is never shown as "not owned". It has no capability and no network code; nothing is read from Steam or an account.
- New optional module **Inventory Manager** (spec 22.1): a read-only list of items you provide (typed, CSV or JSON): type, game, quantity (empty = not known, not zero), source and time on every reading, grouping by type and game, duplicates inside your list, watched items, history, and an estimate of value only from prices you entered with a currency, a source and a date (never summed across currencies). SteamID numbers and profile links are removed on the way in and on the way out. No capability, no network code; it does not log in, trade, buy, sell or list anything.
- Shared helper `modules/_shared/csv.js` (CSV reader and a cell writer that defuses spreadsheet formulas).
- Both are switched on with `vsa-idle module enable dlc-tracker` / `inventory-manager` and a restart.

## 0.97.1

- Fix: `vsa-idle module enable` failed for every bundled module that uses the Network Broker (Game Hub, Store Explorer, News Watch, Card Market) with `"modules[].grant" must be a list of: ...`, because the config check did not know the `network` capability. It does now. A module from outside still cannot be given `network` (it stays outside the capabilities such a module may have). New test: every bundled module can be switched on and off through `setBundled`, which would have caught this. Nothing was written to config.json by the failed command.

## 0.97.0

- Three new optional panel modules (off until `vsa-idle module enable NAME`; each runs in the module sandbox with only what its `module.json` asks for):
  - **Badge Planner** (`badge-planner`, spec 21.3 and the register part of 22.4): your own card counts per set (empty = unknown, never zero), what a set still needs, the cost of one or more full sets from prices you typed (a total only when every needed card has a count and a price in one currency; otherwise the known part is shown as such), CSV/JSON import of your own list (a bad row refuses the whole file), an XP plan on assumptions you can read and edit (XP per level, maximum levels; they are assumptions, not Steam data, and are written into every plan), a booster register (manual entries, optional cost), watched sets with a local price comparison ("reached" only for a complete, fresh, single-currency cost; "stale" and "unknown" are not "not reached"), a history of changes to the counts, a progress report and export. No capability, no network, no way to buy, sell, trade, craft or open anything.
  - **Farm Intelligence** (`farm-intelligence`, spec 21.2): one dashboard over farming readings, account status changes and host figures, with 7/30/90-day ranges, per-account and per-game tables (observed decrease of drops remaining, games that left the list, valid and failed readings, error groups), observation gaps (a stretch where VSA was not looking is shown as unobserved, not as zero or as fine), a reliability level with its reasons, a co-occurrence count of trouble and host load that says plainly it is not a cause (and shows nothing below 5 events), account/group/game reports, CSV/JSON export. Read-only capabilities only (`farmRead`, `accountStatusRead`, `resourceRead`); every number is measured by VSA Core or by the module, nothing comes from a Steam profile. It keeps its own history (a module cannot read another module's files).
  - **Game Hub** (`game-hub`, spec 21.1): a catalog of games by AppID with your own tags, notes, favorites, collections and entries (ownership, Steam Deck and Linux status with a source and a verification date, achievements, DLC), search and filters, a game card whose every block shows its source and age, store details and news fetched only when you press Refresh (one game at a time, through the Network Broker, endpoints `store.details` and `news.app` only), stored per country and language so prices of two regions are never mixed, and JSON/CSV export and import. Nothing is read from your account; empty means "not entered", never "no" or zero. It holds its own copy: switching Store Explorer or News Watch on or off changes nothing there.
- The three modules read no other module's files (small helpers and the store/news parsers are copied in, so switching Store Explorer, News Watch, Farm Insights, Account Diary or Resource History on or off cannot break them). The data of every module lives in `data/modules/<id>` and is NOT part of `vsa-idle backup`.
- Tests: 17 for Badge Planner, 17 for Farm Intelligence, 14 for Game Hub; the release start test now enables the three modules; the network-broker manifest test lists them.

## 0.96.0

- Game collections (spec 21.10; extends `src/library-meta.js`, not a second catalog): three lists (to play, to finish, to watch) next to the existing favorites and tags, a short note per game (200 characters, 2000 notes), a counts view of all collections where "with cards" is a view of the last card-drop reading (shown as unknown, not zero, when there is none), and export/import of everything as one JSON document (`vsa-core-collections`, app ids, tag names and notes only, no account, login or token). Import shows a preview first, merges or replaces, refuses unknown fields and anything over 512 KB, and drops junk entries. Panel API: new `library-meta` operations (`listAdd`, `listRemove`, `note`, `collections`, `collectionsExport`, `collectionsImport`; the panel request limit is 64 KB). CLI: `vsa-idle collections [list | export FILE | import FILE [--replace] [--apply]]`.

## 0.95.2

- Fix: `vsa-idle doctor` warned about two files that belong to the program: `.service.lock` (now in the data inventory as an internal file) and a dated copy such as `config.json.bak-0.33.0` (now recognised as a leftover copy, like the other `.bak` files). No behaviour change otherwise.

## 0.95.1

- FIX: 0.94.0 and 0.95.0 stopped at start with `eventBus is not defined`. The Module Observatory was attached to the event bus inside the panel setup with a variable that exists only in the run function, so the service exited as soon as the web panel started. It now uses the bus handed to the panel (and is skipped when there is none). The deploy script put the older version back, as designed.
- New test `test/start-smoke.test.js`: it really starts `vsa-idle run` with the web panel on, one fake saved login and three panel modules, and fails on any `is not defined` error or when the panel does not come up. It reproduces the 0.95.0 crash when the fix is taken out. `node --check` and the unit tests could not see this kind of mistake.
- Checked the rest of `bin`, `src`, `modules` and `scripts` for names that are not defined (a one-off ESLint no-undef run): nothing else found on the server side.

## 0.95.0

- Rep4Rep Insights (spec 21.8; `src/rep4rep-insights.js`, `vsa-idle r4r insights`, panel route `GET /api/rep4rep/insights`): a read-only view over the built-in Rep4Rep engine, not a second engine. The engine now records each finished pass (time, duration, per masked account label counts of posted, submitted, refused, failed, skipped, session lost, limit reached; no Steam IDs, persona names, comment text or task IDs) into `rep4rep-history.json` (last 100 passes, in backups, `r4r insights --clear --yes` deletes it). The view shows queue state, per-account statistics, error groups, an uneven-distribution description (only with at least 3 accounts and 10 comments), a simulation of the next pass from the engine's own limits (cooldown, rounds, pause, failure stop), a resource report (wall-clock time of passes; CPU/RAM not measured) and a plain sentence for why an account is left out. It posts nothing, calls nothing and changes no switch, limit or cooldown.
- Shared Intelligence Layer (spec 21.9; `src/shared-intelligence.js`, panel route `/api/shared-intelligence`): the Core service of 0.90 is now started by the program and extended: sources with a kind, a parser version (a new version drops the stored values), an entry limit and an hourly request limit (`cache.acquire`), freshness per source, a local `steam.game.metadata.updated` event when an `app/<appid>` value changes, a refusal of private data (Steam IDs, token-like text) in the cache, a status view that lists what is deliberately not centralized (tokens, sessions, account history, private wishlists, notes) and a way to empty the cache from the panel. The cache lives in memory only. No module uses it yet (no module capability).
- Rotation Intelligence (spec 21.4; new bundled module `rotation-intelligence`, off until `vsa-idle module enable rotation-intelligence`): local schedules (days, window across midnight, target), conflict preview and what is in force at a given time, exclusion rules checked against a preset, side-by-side comparison of two presets with the Presets arithmetic, a memory estimate (linear scaling of the program's current memory, with the assumptions stated), recommendations from fixed rules that name the data they used and are never orders, and an export of a proposal (SHA-256, optional group document) for manual approval. It asks for `farmRead` and `resourceRead` (read-only) and has no network. Nothing applies a schedule or changes an account; Steam Store Explorer data is not used.

## 0.94.0

- Community Preset Packs (spec 21.11): Rotation Presets reads and writes pack files (`vsa-core-preset-pack` version 1: name, version, author, description, `coreCompat`, changelog, presets, SHA-256 over the canonical content). Import is manual: paste the text, inspect (hash, compatibility, the settings each preset changes, the difference from your starting settings), then choose which presets to take; they get a `pack:NAME` tag. A pack is data, limited to 256 KB and 50 presets; a preset with an unknown field is refused. There is NO signature: the hash only detects a changed or damaged file and the result says so. Nothing is downloaded or applied.
- Notification Center (spec 21.5; `src/notification-center.js`, `vsa-idle inbox ...`): one inbox in Core fed by the local event bus (fixed text templates, masked labels), with category, priority, read state, search and filters, deduplication inside a window, quiet hours, mutes per source/kind/account, and a rule for which priority goes outward. Outward delivery uses the existing broker and the channels you configured (retry, hourly cap, history stay there); a message that looks like a secret is refused. New local file `notification-inbox.json` (last 200 lines; in backups). No panel screen yet.
- Module Observatory (spec 21.6; `src/module-observatory.js`, `vsa-idle module observe`): version, hash, source, running state, needs and granted capabilities, declared hosts, static-check verdict, approval, isolation, crashes and withdrawn permissions since the start (from the event bus), and a history of manifest changes (`module-manifest-history.json`, last 20 changes of at most 60 modules, in backups). CPU, memory, actually made connections, restarts before the start and the last consent time are shown as NOT MEASURED. The static check is not presented as proof of safety.
- Account Security Monitor (spec 21.7; `src/account-security.js`, `vsa-idle account-security`, controller `accountSecurity`): per account the local session state (login needed, expired, expiring within 14 days), the local 2FA state, the last connection problem kind, plus the key recovery copy state. It states that VSA does not know Steam account security settings and cannot promise an account is safe; it changes nothing. The command run offline shows the session and recovery state only; the rest needs the running program. No panel screen yet.

## 0.93.0

- Panel views for the 0.91.0 and 0.92.0 module features: Presets (targets, conflicts, simulation, groups file), Account Diary (notes with categories, coverage, patterns), Stats Studio (dashboards, goals, week/month reports, shareable report), Card Market Watch (collections, alerts), News Watch (filter, groups, due reminders, history, calendar), Store Explorer (wishlist import, Deal Watch, comparison). Written against the module APIs and checked by syntax and the translation test only; NOT opened in a browser.

## 0.92.0

- Resource History (spec 23.5): new read-only capability `resourceRead` (`profile`, `snapshot`; `src/resource-broker.js`). It gives numbers only: machine profile (platform, architecture, core count, total memory, container limits from cgroup v2 when present), the memory and CPU time of the VSA Core process, and the disk use of the volume of the data folder. No path, process list, environment, host name or CPU model leaves the broker; a value the platform does not give is null. It is listed in the module host, the child process, the manifest scan and `modules[].grant`, and is NOT available to a community module. The module stores program memory, program CPU (percent of one core), data-disk use and container memory next to the host figures, adds thresholds `diskUsedPct` and `coreRssMB`, and a route `advisor-data` with p50, p95 and the highest value per metric for a range (descriptive; it recommends no host).
- Stats Studio (spec 23.2): saved dashboards (up to 10, 12 widgets each: total, daily, weekday, accounts, goal) as validated data, ranges 7/14/30/90 days, hour goals (only measured days count, the gap is stated), account comparison with shares, weekly and monthly reports over complete periods only, shareable text templates (summary, accounts as Account 1, 2, ... or masked labels), and a catalog that gives every measurement its unit, source, time zone and limits. Account totals now come from the range asked (they were 90-day totals for every range). New local file: `dashboards.json` in the module's data folder.
- Card Market Watch (spec 23.8; monitoring only): collections and set grouping, one alert per crossing of a threshold (re-armed only by a fresh reading; stale data neither fires nor re-arms), a daily summary (min, max, last per UTC day, 365 days) that outlives the raw readings, an alert log, and the source on every view. No route buys, sells or lists.
- Steam News Watch (spec 23.7): categories from a fixed list of title words, saved keyword and category filters (words are text, never patterns), groups of followed games, local reminders (shown in the panel when due, nothing is sent), a change history (new posts, edited titles and text), and a calendar of publication days (not event dates).
- Steam Store Explorer (spec 23.6): collections, an imported wishlist (AppIDs you paste; no Steam account is read), Deal Watch rules (target price in the smallest currency unit and/or minimum discount), manual deal checks (cached answers, at most 10 games per click), change-only observation history with source, region, currency and time, comparison of 2 to 5 games, and filters. A reading older than 12 hours never reports a deal; a rule made for one region is never judged against another region's price. New local file: `watch.json`.

## 0.91.0

- Farm Insights (spec 23.1): configurable thresholds with limits (`staleHours`, `stallHours`, `jump`, `errorRun`), a Parser column from the stored parser status (replaces the rough estimate; estimates only when asked), completion summary, hidden-stale count, error history and drop changes per account. Server validates thresholds; a bad value is HTTP 400.
- Account Diary (spec 23.3): owner notes per account with categories (login, network, steam-outage, host, maintenance, other; text up to 200 characters, control and bidi characters removed; up to 500 notes; removal by tombstone, the file stays append-only), a note list with category filter, observation coverage per account (gaps stay unknown, never offline), and descriptive hour-of-day patterns (at least 3 changes into a problem at the same UTC hour; no prediction). Notes are not part of the export. Panel view not extended yet.
- Rotation Presets (spec 23.4): assignments of a preset to `group:NAME` or `account:ID` (stored in the module's presets.json, at most 200, removed when the preset is deleted), conflict report (dangling assignment, account preset overriding a group preset), simulation (arithmetic on the preset and a game count, labelled not measured), and a group document that `vsa-idle groups import --file` reads (the program shows differences first; writes only with --yes). Keys a group cannot hold (excludeApps, farm.simultaneous, farm.recheckMinutes, idle.activeHours null) are listed as dropped, not silently lost. Panel view not extended yet.

## 0.90.0

- Fuzzing Lab (spec 15; `src/fuzz-lab.js`, `vsa-idle fuzz [--seed N] [--iterations N] [--target NAME] [--list]`): seeded mutation fuzzing of 12 targets (badge page parser, zip reader, module frames and messages, config validation, group import, library filter, ASF bot reader, notification channel validation and text, event bus, provenance). Findings are unexpected exceptions, slow cases and changes to Object.prototype; same seed, same cases. Not coverage-guided. It found and fixed three real bugs: names such as `constructor` or `toString` were accepted as library tags, saved filters, group names and event types and then looked up through the prototype (a TypeError or a wrong match).
- Chaos Testing (spec 12.33 part; `src/chaos-lab.js`, `vsa-idle chaos`): 10 injected-fault scenarios with a verdict each (full disk, failure before rename, no internet, certificate error, damaged data file, clock jump, unreachable broker with circuit breaker, one failing module not stopping another, throwing listener, file broker escape); tests prove the lab can fail. Listed as NOT RUN: limits enforced by the OS or a container, killing the process, interrupted update, partial backup loss, missing Vault key, real TLS failure.
- Documents (spec 15): `docs/SECURITY-PHILOSOPHY.md`, `docs/THREAT-MODEL.md`, `docs/SECURITY-INVARIANTS.md` (each invariant names its test), `docs/MAINTAINER-CONTINUITY.md` (OWNER DECISION items not decided); `test/docs-references.test.js` fails when they name a file or test that does not exist.

## 0.89.0

- Account groups (spec 13.8; `src/groups.js`, `config.json` key `groups`, `vsa-idle groups`): groups of kind main/farming/test/secondary/custom with settings (persona, farmEnabled, rotateHours, batchSize, mode, selectedApps, activeHours); precedence global < group < the account's own settings; presets Low RAM, Normal Rotation, Card Farming, Manual Selection (values are plain choices, not measured); the difference is shown before anything is written and a write needs `--yes` (the old file is kept as `config.json.before-groups`); export/import of groups only (kinds and settings, no logins, tokens, paths or notification data), imports validated like config.json. A running program reads group changes at its next start. Not built: panel page for groups, per-group metrics.
- Games library extras (spec 13.9; `src/library-meta.js`, `library-meta.json`): favorites, own tags (bulk add/remove), saved filters (text, favorite, tag, state selected/excluded/playing/drops/no-drops/unknown-drops), filtered view per account, export of AppIDs and names as JSON/CSV/TXT (formula-safe CSV), copying the selected games from one account to another (only games the target owns). Drop-based filters use the last understood badge reading; without one they answer "unknown", never "no drops". Panel API: `GET /api/library-meta`, `POST /api/library-meta`, `POST /api/library-view`, `POST /api/accounts/copy-selection`, `GET /api/accounts/<id>/library-export/csv|json|txt`; new control-plane methods; roles read/operate. Not built: the screens in the panel for these functions (API only), a CLI for the library.
- Panel Overview (spec 13.7 part): a "Needs attention" box built only from what the engine reports (sign-in needed, playing elsewhere, connection problems, quarantine, login expiring within 14 days, card drops unreadable); translated in all six languages. Search, filter and sort already existed (0.2x-0.6x); remembered filters/columns, global game search and a mobile review were not done.
- Test ratchet in `test/control-plane.test.js` now lists `src/notify-channels.js` (reachable from the panel code through `config.js` since 0.87.0).

## 0.88.0

- Event Bus (spec 24.1; `src/event-bus.js`): local, in-memory, versioned events (`eventId`, `schemaVersion`, `occurredAt`, `source`, `scope`, privacy class). Ten declared types; data only from a per-type whitelist of short tokens, integers and booleans (no free text; secret-looking values refused); accounts only as the masked label; 120 events a minute per type; 64 listeners; a throwing listener never breaks others. Wired to: account status changes (idler), farm reading failed/updated, module crashed (module host). Not wired yet: resource threshold, steam metadata/news, market price, permission revoked, backup verification (types exist, nothing publishes them).
- Data provenance (spec 24.5; `src/provenance.js`): versioned record (`source`, `fetchedAt`, `staleAfter`, `parserVersion`, `status`, `region`, `currency`), statuses verified/partial/stale/unavailable/not-verified/error, `effectiveStatus` turns an expired verified/partial record into stale. Used by the Shared Intelligence API; other data producers do not write it yet.
- Shared Intelligence API (spec 24.2; `src/shared-intelligence.js`): `games.getByAppId`, `games.search`, `games.getMetadataStatus`, `cache.get/set/invalidate` (registered sources, TTL, 16 KB values, 256 entries) and `events.subscribe` (public events only). Data: game names the signed-in accounts already received from Steam (local app info cache) - so only games someone here owns are known; account counts, never which account; quarantined accounts invisible. Not offered to modules as a capability yet; no store, price or review data exists.
- Notification provider (spec 24.3; `src/notification-broker.js`, `src/notify-channels.js`): one Core `send({source, kind, text})` that never exposes addresses; plain text only, secrets refused, 20 messages an hour per source; channels now retry a network error, 429 or 5xx after 2 s and 10 s (a 4xx is final) and keep a delivery history (last 100: sent/merged/dropped/failed with attempts, no text and no address). Not offered to modules as a capability yet; history is in memory only.
- File Access Broker (spec 24.4; `src/file-broker.js`): read-only access to owner-chosen roots; canonical path check, no `..`/absolute/drive paths, links refused, regular files only, 4 MB and 500-entry limits, 30 calls a minute, every call audited (root, path, no content). No module or command uses it yet. Known limit: a swap race inside a root is narrowed, not closed.
- `docs/NOTIFICATIONS.md` for the channels of 0.87.0.

## 0.87.0

- Notification channels (spec 13.10; `src/notify-channels.js`, `docs/NOTIFICATIONS.md`): ntfy, Discord webhook and a general HTTP webhook next to the optional Telegram. Off by default, only to an address you write (`notify.channels.<name>.url`, sealed like the bot token by `vault seal-config`); https only (`allowHttp`/`allowPrivate` flags for your own LAN server), no credentials in the address, redirects never followed; per-channel event kinds (problems, farm, summary, system, goals, test), 30 messages an hour cap, identical text merged for 10 minutes with a counter; errors never hold the address; `vsa-idle notify-test ntfy|discord|webhook`; Strict Offline turns all channels off; new row in `data-flows.json`. Not built: panel page, quiet hours, retry across restarts.
- ASF migration (spec 13.11 part; `src/asf-migrate.js`, `vsa-idle migrate-asf FOLDER`): reads ASF bot files and PROPOSES `accountSettings` (selected games) and the online status; passwords, tokens, API keys and Guard data are never read into the result (only counted); disabled bots are listed, not migrated; accounts must sign in again by QR. Not run against a real ASF folder.
- Resource warnings (spec 13.6 part; `vsa-idle capacity`): warnings from measured readings and configured limits only (memory/load at the pause level, low disk, Performance profile on a small or one-core machine). No prediction of account counts.
- Grouped commands (spec 13.12 part): `accounts list`, `security audit`, `privacy report`, `backup verify FILE`, `modules list`, `modules permissions`, `doctor --deep` (db-check, audit chain, privacy lab, conformance, release log, each with its own verdict). Not built: `accounts health` from the CLI (health exists only in the running process: panel/API), OpenAPI document, event bus for modules, token scopes beyond the existing API tokens.
- Fix found by `doctor --deep`: `uninstall` counted the command that started the check (and its parents) as "a vsa-idle process is running", so the privacy contract failed when run through the CLI; own ancestors are now ignored (test added).
- Panel (specs 13.1/13.2 part): the Farming page shows a warning when the badge page may have changed, the share of understood readings, the reason for each game's place in the queue (tooltip, English text) and a "Check now" button (server enforces cooldown and hourly cap). `farmRead` gives modules `confidence` and `readings` (read-only, no text from Steam).

## 0.86.0

- Farm scheduler (spec 13.2; `src/farm-scheduler.js`, used by the idler instead of `planFarm`): two modes, Balanced and Low Resource (at most 8 games at once, whatever `farm.simultaneous` says; Steam's own ceiling of 32 is never exceeded); a manual priority list (`farm.priority`, or per account `farmPriority`) that is played first in the order you give; exclusions per account (`farmExclude`) on top of the global exclude list; a readable queue in the account snapshot (`farm.queue`): active / waiting / unknown / not owned / excluded / done, each with the reason ("your priority #2", "waiting: limit of 3 game(s) at once reached", "the drops text was not understood: unknown, not played as if it had drops"). `POST /api/accounts/<id>/farm-check` (operator role) = "check now" with a cooldown of 5 minutes and 6 per hour per account; it adds reads on top of the regular recheck, so it is limited rather than free. No path raises Steam traffic otherwise.
- Farm history (specs 13.1 and 13.3 in part; `src/farm-history.js`, `farm-history.json`, `vsa-idle farm status|history [LABEL] [--csv|--json]`): every reading of the badge page is recorded as ok / partial / unreadable / error; changes of "drops left" between good readings are listed (never worded as "card received"); the last good reading survives failed ones; a suspected change of Steam's page is flagged; the completion report counts unknown games separately and gives NO finishing-time estimate. Counts and app ids per masked label only; last 100 readings and 300 changes per account; in backups; removed by Forget account (`farm-readings` item). A failing history never stops farming.
- Not done in this step: the panel does not show the queue, the history or a "check now" button yet (the data is in the snapshot and the API); no per-game switch to turn history off; no chart; the parser fixtures are still synthetic, so "tests on real, anonymised fixtures" (13.1) is NOT met.

## 0.85.1

- `docs/INSTALLERS.md` (spec section 31): honest per-item status of install paths. Windows and macOS installers, Linux packages and signed artefacts are BLOCKED (build hosts and signing assets are an owner decision); `deploy.sh`, systemd, Docker files, doctor and the first-run wizard are PARTIAL; Docker never built here. No code change.

## 0.85.0

- Resource and request report (spec 12.61; `src/capacity.js`, `vsa-idle capacity [--profile NAME] [--json]`): measured memory, load, disk and this process next to the limits of the chosen profile (Conservative / Balanced / Performance: memory and load pause levels, start gap, modules starting at once, broker requests per minute). Each row says whether it is measured now or configured. It promises no number of accounts and does not divide process memory by accounts. Together with what already existed (resource governor and start queue 0.5x, network broker budgets and backoff, circuit breaker, account health 0.76, data confidence 0.75) this covers the monitoring part of 12.61; per-group resource figures and a panel view are not built.

## 0.84.0

- Module Permission Simulator (spec 12.41; `src/module-sim.js`, `vsa-idle module-sim FOLDER|NAME [--json]`): before you install or update a module it lists what the module could do on THIS machine as CAN / DEPENDS / CANNOT, each with a reason, derived from the real enforcing pieces (scanner, community capability list, broker catalog, sandbox level of this host, manifest file lists). It runs nothing of the module and always says it is not a proof. Escape tests in the live sandbox, fictional accounts in the sandbox and a test Vault are NOT built (see `docs/MODULE-SIMULATOR.md`).
- Module Compatibility Matrix (spec 12.42; `src/module-matrix.js`, `vsa-idle module-matrix [--json]`): per module Core / Node / OS compatibility, last update, license, maintainer, audit claim, deprecation, from optional `module.json` fields; undeclared stays `unknown`, an unreadable requirement is `unreadable`, never `ok`; popularity is not used. No shipped module declares these fields yet.
- Accessibility checks (spec 12.64; `test/accessibility.test.js`): language, zoom allowed, names for buttons and fields, alt text, landmarks, visible focus, reduced-motion and colour-scheme support, no clickable non-interactive tags. Static only: no screen-reader, keyboard-only or measured-contrast run (NOT RUN). Translations (i18n test) and the first-run wizard already existed.

## 0.83.0

- Privacy Regression Lab (spec 12.46; `src/privacy-lab.js`, `vsa-idle privacy-lab [--json]`): plants made-up secrets (token, Bearer header, login, SteamID, password, refresh token; new random values every run) and pushes them through the program's own output paths (log redactor, support bundle in memory and written to disk then scanned, audit-log entry cleaning, account-health error text, replay export), then looks for them. A leak is reported by place only. The lab found a real gap on its first run: the audit log's value filter did not catch a `Bearer ...` value under a key such as `bearer`; `src/audit-log.js` now drops keys with `bearer` and `Bearer <token>` values. It covers only the paths that have a scenario; a new export path needs a new scenario. No network, no real account.
- Multi-instance isolation (spec 12.53; `src/instance-isolation.js`, `vsa-idle isolation check instances.json`, `docs/MULTI-INSTANCE.md`): from the settings you give for each instance (data folder, key folder, 2FA folder, port, OS user) it reports shared or nested folders, keys inside the data folder, shared ports, duplicate names (faults) and a shared OS user (risk). It reads no files and sees no running process.
- Documents, no new code behaviour: `docs/RELEASE-TRUST.md` (12.50: signing/TUF/four-eyes BLOCKED, what exists and what does not, recommended `tuf-js` route), `docs/SECURITY-RESPONSE.md` (12.51: written process, no independent review), `docs/GOVERNANCE.md` (12.52: single maintainer, owner decisions marked), `docs/STAGED-DEPLOYMENT.md` (12.55: procedure, NOT RUN, no automatic canary or rollback).

## 0.82.0

- Reproducible builds and release log (spec 12.49; `src/release-log.js`, `scripts/build-release.js`, `vsa-idle release-log verify`): the release zip is built by our own plain-Node writer so the same files give the same bytes (sorted names, one fixed time stamp or SOURCE_DATE_EPOCH, fixed modes, no node_modules/.git, a symbolic link stops the build). `provenance.json` records version, hashes of the manifest, lock file and package.json, Node and zlib versions, and the source commit when VSA_SOURCE_COMMIT is set; it is NOT signed. `release-log.json` is an append-only chain (each entry holds the hash of the one before; a version is never re-written); `release-log verify --anchor HASH` compares against a last-entry hash you hold from elsewhere. Honest limits: the compressed bytes depend on the zlib version in Node, so another Node may give a different zip hash with identical file hashes; a log that travels inside the release proves nothing against a malicious release, only a copy kept elsewhere does; nothing is published or signed by this code.

## 0.81.0

- Incident Response Center (spec 12.62; `incident-playbooks.json`, `src/incident.js`, `vsa-idle incident list|show TYPE`): seven guided procedures (leaked token, taken-over panel, bad module, damaged backup, lost key, bad update, failed integrity check). Each goes containment -> evidence -> diagnosis -> recovery -> review and names the real command for each step; a test checks that every command exists, that the phases are in order, that nothing is deleted in the containment phase and that the audit log is saved before the first change. It shows steps only: it runs nothing and cannot tell who did something. The support bundle (0.72.0) has its own local preview, scan and manual consent.
- Offline Developer Kit (spec 12.57; `src/module-kit.js`, `vsa-idle module-kit new ID FOLDER | check FOLDER [--run]`): scaffold of a module; invented accounts and read-only capabilities (account status, farm, stats) and a network mock that answers only from fixtures you give; manifest scan as a module you add yourself; conflict check against the shipped modules (including a clash of ids); with `--run` your module is loaded and asked for its state against the invented core and the answer is checked for plain JSON within the limits. No real account, no Steam, no secret of yours is used. `--run` executes YOUR code in the command's own process, NOT in the system sandbox; that is registered as exception EXC-009 and a blocked module is never run (a test checks that).
- Security Conformance Kit (spec 12.45; `conformance.json`, `src/conformance.js`, `vsa-idle conformance [run ID|all]`): seven contracts (Vault does not disclose, broker blocks hosts, capabilities cannot be exceeded, revocation blocks calls, backup rejects a hostile archive, update check rejects a changed manifest/rollback, privacy exports mask data) each with its test files and what it does not show. PASS / FAIL / NOT RUN with tool version, environment and date; says it is not a certificate. Runs offline.
- LIMITS: the incident procedures are text; no step is run for you and there is no log of which step you did. The kit does not test the system sandbox or escape attempts (NOT RUN: see `sandbox check` and Core's own tests); it has no mock of Steam beyond the invented capabilities, no test Vault and no fixtures for module views. The update contract does NOT cover a release signature: the program does not verify one (see 12.50). The conformance kit is for Core's own contracts; module authors can use `module-kit` but there is no contract suite that runs against THEIR module's behaviour yet.

## 0.80.0

- Reliability Scorecard (spec 12.59; `scorecard.json`, `src/scorecard.js`, `vsa-idle scorecard [run AREA|all]`): seven areas (integrity, backup and restore, privacy, compatibility, dependencies, modules, updates), each with the test files behind it, what it covers and what a PASS does NOT show. A result is RUN HERE (made on this machine for this version, with date, Node and platform), STALE (another version) or NOT RUN. There is no total and no percentage; the maintainer's whole-suite run is not borrowed for an area.
- Deployment Profiles (spec 12.56; `deployment-profiles.json`, `src/deployment-profiles.js`, `vsa-idle profile list|show|check|diff`): Home Desktop, Secure Linux, Rootless Docker, Windows Restricted, macOS Secure, Low Resource, Test Environment. Each has settings (a test runs every patch through the real config validator; none turns on chat messages or free-games, none opens the panel beyond 127.0.0.1), a resource profile, what is NOT available, and its tests. `profile check` compares the profile with THIS host (system, container, root, memory, own data folder, sandbox level) and does not say a mechanism exists when it does not. `profile diff` shows what differs from your config; nothing is applied.
- Community compatibility report (spec 12.48; `src/compat-report.js`, `vsa-idle compat-report [--out FILE]`): exported by hand, shown to you before anything is shared: program and Node version, system, rounded memory and CPU count, container, sandbox level, the test results that were run here. No logins, SteamIDs, tokens, account names, host or user name, folder paths, IP addresses or configuration; the text is scanned for secrets and for values of this machine and the export is blocked on a hit. Nothing is sent and there is no telemetry.
- LIMITS: the scorecard is NOT RUN on a fresh install until you run it (a few minutes); it does not include live checks. Profiles are not applied by a command (use `config preview` and `config apply`); the macOS Secure profile has no test run behind it (the project ran tests on Linux only); the Windows Restricted profile was not tried on Windows by the project. Automatic backup is not part of any profile because it needs a password you must choose. There is no community test network or place to collect reports: you send a report yourself if you want to.

## 0.79.0

- Fuzzing Lab (spec 12.47; `test/fuzz-lab.test.js`): seeded, repeatable random and mutated input for the badge page parser, the store specials parser, config validation, backup opening (changed or cut file must be refused), the zip reader (mutated archives, unsafe names, a 300 MB zip bomb), module manifests, replay scenarios and advisory files, the module message protocol and JSON limits (a nesting of 100000 levels), and slow-input (ReDoS) checks on the secret scanner patterns and the badge parser. A failure prints its seed; rerun with `VSA_FUZZ_SEED=N VSA_FUZZ_ROUNDS=N node --test test/fuzz-lab.test.js`. It runs with the normal test suite (about 4 s).
- FOUND AND FIXED by it: the badge page parser was quadratic on a crafted page (a 400 KB page of repeated `<div class="badge_row` took 18 s; a class list of 30000 repeated tokens took 4.5 s). The row pattern is now bounded and the class list is checked in code; a page larger than 6 million characters is refused (an error, not parsed). The page comes from Steam, so this is a robustness fix, not a known attack.
- LIMITS: this is a smoke fuzzer, NOT coverage-guided: it finds shallow crashes and slow patterns and does not prove that a parser is safe. HTML import of the panel, the local API request parser, the TLS/HTTP layer and the Node libraries (steam-user) are not fuzzed. No long-running campaign was run (only the quick one in the test suite). Minimal reproducers are kept as the tests themselves; there is no corpus folder.

## 0.78.0

- Dependency graph, SBOM, licenses (spec 12.40, 12.43; `src/supply-chain.js`, `vsa-idle supply graph|sbom|licenses|notices|impact`): from package-lock.json only (no network): name, version, license as declared, download host, integrity hash, install-script flag, and who depends on a component (impact of an update). SBOM is CycloneDX 1.5 JSON, byte-for-byte the same for the same lock (no timestamp unless you pass one). THIRD-PARTY-NOTICES lists every runtime component and adds the license text found in node_modules. The license report understands SPDX `OR` / `AND`; it says what is allowed, needs a look, blocked or unknown, and never guesses: today 4 of 157 components have no recognisable license in the lock (css-select 'BSD-like', domutils, node-bignumber, qrcode-terminal).
- Vulnerability Watch (spec 12.44; `src/vuln-watch.js`, `vsa-idle vuln import FILE | check`): compares the components with an OSV-format advisory file YOU import. Shows advisory id and aliases, component, version, the fixed version, severity if the file has it, the age of the data (OLD after 14 days). Works offline. Without a file the result is NOT RUN, never 'clean'. An unreadable version is UNKNOWN. It downloads nothing and runs no fix.
- Module Conflict Detector (spec 12.40; `src/module-conflicts.js`, `vsa-idle module-conflicts`): reads all module manifests together: same id, same write path, forbidden or unknown needs, a port in the manifest, several modules that can renew web sessions, modules sharing the network broker budget, a module reading another module's folder.
- LIMITS: no per-module lockfile or dependency namespace (modules ship no dependencies of their own today, and the detector does not check that); no SBOM or notices for modules; maintenance status, audit status and 'known vulnerabilities' per module are not known and not shown; there is no advisory database in the release, no automatic fetch, and no scheduled check (NOT RUN until you import a file); the check does not cover system packages, Node itself or Docker images; license text is not read, only declared names; the release gate that blocks unsupported licenses is not wired into a publish step (there is none). The lock file's own root version still says 0.48.0 (harmless for `npm ci`; not changed here).

## 0.77.0

- Account Health (spec 12.39; `src/account-health.js`, `health` in every account status): the state comes from what the engine really knows: queued, connecting, waiting for the game library, idling/rotating, farming, scheduled pause, paused by you or by the hour limit, quarantined, reconnecting, rate limited / back-off (Steam asked to back off or the account is logged in elsewhere), playing elsewhere, authentication required, stopped. Also: last good sign-in, reconnect count, last connection error (short, token-like runs hidden), age of the card data and the problem reading it, and the start-queue state. `arrange()` sorts problems first and filters by state.
- LIMITS: Groups 2.0 is NOT done (no group presets, group schedules, group notification rules or group statistics settings; groups are still only a label). The panel does not show the new health fields (the existing status line, filters and 'problems first' sort stay as they were; new panel texts need all translations); the state is in the status data only. The state `error` exists in the code but the engine has no such status today (connection errors become reconnecting or authentication required). Counts reset when the service restarts.

## 0.76.0

- Steam Integration Registry (spec 12.37; `steam-integrations.json`, `src/steam-registry.js`, `vsa-idle steam registry [ID]`): 14 entries, each with host, endpoint, method, fields read, purpose, data class, frequency, timeout, limits, parser and parser version, verification status, and what happens to an answer of an unknown shape. Verification uses only four words (verified-live / partly-verified-live / not-verified-live / not-checked-here) and a test refuses `verified-live` for any entry. Tests fail when: a Steam host in the code is missing from the registry, a registry host is missing from the data-flow map, a timeout or limit differs from the code, a network-broker endpoint differs, or a parser version differs.
- Compatibility tests on anonymized fixtures (`test/fixtures/steam/`, synthetic, see the README there): badge page, renamed class, private page, unknown drops text, bad encoding, junk input, pagination (stops at an empty page and at maxPages), timeout / HTTP 429 / 500 / refused session are errors (never an empty result); specials list with a changed or missing structure is `ok:false`, not an empty list.
- Data confidence (spec 12.38; `src/data-confidence.js`): every reading gets source, parser and parser version, time, age, stale flag, validation (valid / partial / invalid / none) and status (confirmed / estimated / unknown). A page with no rows, unreadable drops text or a failed read is UNKNOWN, not zero. The idler status (`farm.confidence`) carries it for the card-drop reading. The program makes no farming completion-time forecast (a test checks the farm code for forecast words).
- LIMITS: the fixtures are synthetic, NOT saved live pages (the wording for a game WITH drops is the code's own assumption); the Steam documentation / change monitor is not automatic: nothing watches Steam's public documentation; the monitor is the test suite plus the existing `farm-check` raw page save. The panel does not yet show the confidence record (it is in the API status data); only the card-drop reading and the free-games list use it; `estimated` is never produced today. The Rep4Rep and sign-in / play library paths are listed but not itemized to field level. Nothing here was run against Steam.

## 0.75.0

- Recovery Drill (spec 12.32; `src/recovery-drill.js`, `vsa-idle drill FILE`): opens a backup with its password, restores it into a new private temporary folder with the same code as `restore`, reads every file back (whole, JSON parses), deletes the folder, and records only the date and pass/fail in `recovery-drill.json`. A temporary folder that overlaps live data is refused. Doctor has a Recovery drill row: never run / last failed / due after 35 days / passed.
- Deterministic Replay (`src/replay.js`, `vsa-idle replay export|run`): an anonymous scenario (acct1, acct2 ...; windows, time zone, a few moments and the expected decision) that reproduces a schedule decision with the same code the program uses. Export goes through the secret scanner and is blocked when a real account name, a token or a SteamID appears; you read the file before you share it. The mapping to real names is not saved.
- LIMITS: the drill proves that THIS file restores on THIS machine's software; it does not prove that a new machine has the same keys nor that accounts will log in again. It is run by hand; there is no automatic schedule (doctor only reminds). Replay covers the schedule window decision only (not hour limits, goals, breaker, resource limits, Steam replies); it does not record real events.

## 0.74.0

- External asset independence (spec 12.36; `test/asset-independence.test.js`): tests fail if a panel file loads a font, script, style, image or frame from an outside host; `index.html` may reference only local files and has no inline script or style; the panel Content-Security-Policy may name only 'self' and 'none'; the module frame policy may contain only hashes, 'none' and data images. No outside host is contacted by the panel today (checked by the test, not by running a browser).
- LIMITS: the check reads source files; it does not open the panel in a browser and does not watch real network requests. A module's own view file is limited by the frame policy, not by this test.

## 0.73.0

- Secret exposure scanner (spec 12.24; `src/secret-scan.js`, `vsa-idle scan-secrets [--path DIR] [--canary VALUE]`): looks in the data folder and in vsa-* temporary folders for plain-text secrets (signed tokens, Bearer headers, chat bot tokens, API tokens, Steam cookies, private keys, Guard secrets, plain passwords, SteamIDs) and for crash dumps (core files, .dmp, Node diagnostic reports). A finding shows the kind, file, line and 3 characters with the length, never the secret. Sealed values (`vsa-enc1.`) are not reported. Canary mode searches for a value you planted (put a fake secret in the config, run a feature, scan: where did it show up?), also inside binary files. Links are not followed; the key folder is left out. Exit code 3 when something is found.
- Support bundle inspector (spec 12.26; `src/support-bundle.js`, `vsa-idle support-bundle`): a diagnostic folder made only on this machine, never sent. Preview of the files with replacement counts, `--show NAME` to read any file, `--out FOLDER --yes` to write. Text goes through the redactor (logins, profile names, SteamIDs, IPs, tokens, home folders) and then the scanner; a file that still trips a pattern is blocked and listed. The config is cut by allow-list (only short enumerated settings keep their text; account logins become `account-1 (xx***x)`; module paths become file names). `support-bundle inspect FOLDER` rescans a folder after you removed things by hand.
- Secure uninstaller and data portability (spec 12.27; `src/uninstall-plan.js`, `vsa-idle uninstall plan|export|remove`): `plan` lists what the program leaves (data folder items with class and size, key folder, program folders, service and timer files, temporary folders, running processes) and what it did not check (crontab, Docker). `export FOLDER` writes your settings, statistics, goals and state without any secret and a MANIFEST of what was left out. `remove --items LIST --yes` deletes chosen items inside the data folder only; the key folder additionally needs `--include-keys --confirm "DELETE THE KEYS"`; it refuses while a vsa-idle process runs; program folder and service files are never touched (listed for you to remove by hand).
- Clipboard and notifications: the panel copies only on a click (the anonymized report, the log which is already redacted, a module's text, a 2FA code); nothing copies a secret by itself. The panel does NOT clear the clipboard afterwards (a web page cannot do that without overwriting something you copied later), the chat messages never contain tokens or logins (tested before), and what the operating system keeps in clipboard history, swap or crash dumps is outside this program's control.
- LIMITS: the scanner uses precise patterns, so a secret in an unusual shape passes; deleting files does not remove them from SSD spare cells, snapshots or backups you already made.

## 0.72.0

- Data classification (spec 12.23; `data-inventory.json`, `src/data-governance.js`, `vsa-idle data map|show|check`): every file and folder the program writes (62 entries) has a class (Public, Internal, Private, Sensitive, Secret), a place, a protection (sealed with which key, hashed, plain), whether `vsa-idle backup` holds it, and how long it is kept. Tests keep it honest: a file name the code writes that is not listed fails the test; `inBackup` must match the backup code's file list; a file marked sealed must be one the backup code treats as a sealed secret, with the same key domain. `data check` compares the REAL data folder with the inventory: unclassified files, secret files that are plain text, private files readable by other users, leftover copies. Doctor has a Data classification row.
- Data flow map and privacy comparison (spec 12.25; `data-flows.json`, `privacy-changes.json`, `vsa-idle data flows|changes FROM [TO]`): 16 flows (source -> component -> destination, purpose, class, consent, how to turn it off) and the list of internet hosts the program can contact; a test fails if a host named in the code is not in the map. `data changes 0.66.0` shows what each later version added in storage, connections, permissions and retention (itemized from 0.63.0; a test requires an entry for every x.y.0 version in the changelog, and a statement of whether it added a connection).
- LIMITS: you cannot yet choose retention periods for logs, history, statistics and caches (the limits in the inventory are fixed: statistics 90 days, the web log about 1 MB, the decision trace 500-1000 lines; the audit log is never cut automatically); there is no interactive map, only text and JSON; whole-database encryption was not added (secrets are sealed per file with the Vault); privacy changes before 0.63.0 are not itemized.

## 0.71.0

- Security Evidence Center (spec 12.22, 12.60; `src/evidence.js`, `evidence-claims.json`, `vsa-idle evidence`): 12 security claims (modules cannot read tokens, modules have no network except through the broker, secrets sealed, audit log tamper-evident, update check never runs release code, config apply safe, integrity detects change, panel local only, outside modules sandboxed, backups encrypted, account isolation, repairs reversible). Each names the code that enforces it, the tests, the last result and what it does NOT cover. `evidence list|show ID`; `evidence verify [ID]` runs that claim's test files on THIS machine (isolated temporary folders) and records the time, version, Node and platform. Results are kept apart by source: RUN HERE, RELEASE (the maintainer's build ran the suite, `release-results.json`, says nothing about this machine), NOT RUN, STALE (run for another version). Zero tests run is a FAIL, not a pass. A test fails if a claim names a file that does not exist, has no limits, or uses wording that promises more than a test can show.
- State report (`evidence report [--out FILE]`): version, manifest hash, integrity state, Node and platform, module list and grants, key ids (never keys), network settings, check results, policy results, claims with status and the differences found; no secrets, no logins (a test plants a canary). `--sign` signs it with your own Ed25519 key (`evidence key create`; the private key is sealed with the Vault; never replaced silently); `evidence check-report FILE` verifies a report and shows the key fingerprint to compare with the one you wrote down.
- LIMITS: a signature shows the file was not changed after signing and which key signed it; it does not show the machine was honest. The report is not a security certificate. `release-results.json` is part of the integrity manifest.

## 0.70.0

- Trusted time (spec 12.19, `src/trusted-time.js`, `vsa-idle time`): a monotonic clock for durations. The circuit breaker windows and the network broker's request spacing, cache lifetime and per-minute window now use it, so setting the system clock back or forward does not stretch, shorten or break them; dates (Retry-After, token expiry, log times) stay on the wall clock. There is no time server and none is asked.
- Clock watch: once a minute the service compares how far the wall clock moved with how far the monotonic clock moved; a difference over 120 s is a jump (back or forward), and a clock earlier than the latest time recorded (`time-state.json`) is reported as behind. Reported in the log, the audit log (`time.jump-back` etc.) and the decision trace; nothing is changed. Doctor has a System clock row.
- Rollback and freeze protection for updates (`update-high-water.json`): the newest version that ran on this machine is remembered; `update-check` has a new `rollback` check that refuses a release older than that (`--allow-downgrade` makes it unverified) and flags a manifest of the same version that is older than the one seen, a manifest more than 540 days old, and a clock earlier than a recorded time.
- LIMITS: it only remembers what this machine has seen (it cannot know what exists upstream); the first start of a version with this feature sets the mark, so before that the check says unverified; whoever controls the machine can edit these files and the clock; most other Date.now() uses in the program are calendar dates and were left alone. The audit log keeps its own numbering and hash chain.

## 0.69.0

- Global Policy Engine (spec 12.18, `src/policy-engine.js`, `vsa-idle policy`): one versioned, declarative list of rules evaluated against the real config. Rules are named checks written in the program (no scripting language); the owner chooses a mode for each: `enforce` (a violation blocks `config apply` and `policy check` exits 3), `warn` (reported only) or `off` (needs a written reason of 20+ characters, kept and audited). Checks: panel never public, modules from outside only with a verified sandbox, module grants read-only, no report or backup leaves the machine (default `warn`), Strict Offline (default off). Built-in guarantees of the code that cannot be switched off name the test file that proves them and the engine verifies the file exists (tokens and secrets never reachable by a module, no granted host means no network, updates never automatic, bulk changes need confirmation, logs have retention).
- `policy status|check|explain RULE|set RULE MODE --dry-run|--yes [--reason]|history|rollback`; the last 10 revisions are kept; a damaged or invalid `policy.json` falls back to the safe defaults and says so; both layers of module protection cannot be off at the same time (conflict check). `config preview/apply` shows the policy result and refuses an apply that violates an `enforce` rule. Doctor has a Policy row. Changes are written to the audit log and the decision trace.
- LIMITS: the policy is checked by doctor, `policy check` and `config apply`; it does NOT stop an already running service or a service that starts with a violating config.json (the config validator itself still refuses the dangerous panel settings). The sandbox rule is `unknown` unless the self-test is run (`--sandbox-test`).

## 0.68.0

- Configuration preview (spec 12.17, `src/config-preview.js`): `vsa-idle config preview FILE` shows, before anything is written, what an edited copy of `config.json` would change: a diff (secrets are never shown, only "(secret, set)" / "(sealed secret)"; logins inside `accountSettings` are masked), the accounts whose effective settings change, the moments where the schedule would decide differently right now, and the changes that start something new or lower a protection, marked CRITICAL (a new module or wider grants, the panel on a non-local address, plain HTTP, `isolateModules: false`, Strict Offline switched off, the backup sent to the message bot).
- `vsa-idle config apply FILE --yes [--confirm-critical]`: the proposed file is validated exactly as at start, the current file is copied to `config-backups/` (last 10 kept), plain secrets are sealed, the new content is written atomically and READ BACK and validated; a failed read-back puts the old content back. `config history`, `config rollback [ID] --yes` (the copy is validated first; the file it replaces is saved, so a rollback can be undone). Both write an audit entry. The running service reads `config.json` at start: restart it after applying.
- Shadow Mode (`src/shadow.js`, `vsa-idle shadow schedule [--at TIME] [--hours N] [--config FILE] [--record]`): runs the active-hours decisions for a given time (and the next N hours) on the current or a proposed config WITHOUT touching any account. Everything is labelled SIMULATION. It lists what it does NOT simulate (hour limit counters, goals reached, a manual pause, resource limits, whether Steam would accept the login).
- Decision Trace (`src/decision-trace.js`, `vsa-idle trace [--limit N] [--sim|--real] [--event NAME]`): event -> rule -> permission -> decision -> result, one short line each in `decision-trace.jsonl`. The service now records every pause/resume made by the active hours or by an account's hour limit, and config apply/rollback are recorded. Simulated lines say SIMULATION. Accounts appear only as masked labels; token-like text is removed; the file is kept to the newest ~500-1000 lines.
- LIMITS: the trace covers only the schedule/limit changes and config changes (not module permission checks, resource-governor or broker decisions yet); it is a convenience for the owner, not evidence (no hash chain; the audit log has one). The preview compares against the file on disk, not against what a running service has loaded. `config-backups/` is not part of `vsa-idle backup`. Operation Preview for group operations on accounts (12.54) is not done yet; only the config part is.

## 0.67.0

- Security exceptions registry (spec 12.21, `security-exceptions.json`, `src/security-exceptions.js`): every accepted risk (3 dependency advisories, 5 design limits such as panel and engine in one process, unsigned manifest, no AppArmor/cgroup limits) has an id, kind, written reason, owner, risk level with impact and likelihood in words, at least one compensating control, a review date and an expiry. Dependency advisories may last 120 days at most, others 365. An expired exception or an overdue review makes `npm run check` fail (`scripts/check-exceptions.js`), so an accepted risk cannot be forgotten. The advisories are cross-checked against `audit-allowlist.json` (same ids, same expiry). No percentages or "security score" wording is accepted anywhere in the file.
- Feature risk cards (`feature-risks.json`): 14 cards (idle, card-farming, login, guard, panel, api, bundled and outside modules, broker, backup, notify, rep4rep, update, recovery) saying what data the feature touches, who can reach it, what network it uses, the impact of misuse, the safeguards, the tests that cover them (the files must exist) and the limits.
- CLI: `vsa-idle exceptions [--json]`, `vsa-idle risks [FEATURE]`; doctor shows the state of the registry. Both JSON files are part of the integrity manifest.
- LIMITS: the registry is written by hand and only checks its own shape and dates, not whether the compensating controls really work; the date gate starts failing the check by design when a date passes.

## 0.66.0

- Account scope for modules (spec 12.7, `src/account-scope.js`): `vsa-idle scope [status | allow MODULE LOGIN[,LOGIN] | allow MODULE --none | reset MODULE | default all|none]`. Every view a module gets (farm, status, stats, sessions list, profile names) is filtered in the main process to the accounts chosen for that module, so a module working with account A cannot ask for account B. The list holds the module's OWN opaque ids (no login, no SteamID) and is read at each request, so a change applies without a restart. No entry = the default: bundled modules see all accounts, outside modules see `communityDefault` (kept at `all` so nothing that works today stops; `scope default none` makes every new outside module see nothing until you choose). A damaged `account-scope.json` means "none" for outside modules, never "all". Quarantined accounts stay hidden from every module.
- Per-account data keys (`src/account-keys.js`, `vsa-idle account-keys ...`): a key hierarchy Vault "sessions" key -> `account-keys.json` (sealed as a whole) -> one random 256-bit key per account, with versions. `seal/open` (envelope `vsa-acct1`, the account id is inside the authenticated data, so data cannot be opened with another account's key or moved to another place), `rotate` (new writes use the new version, old data opens until `reseal` + `drop-retired`), `destroy` (crypto-shredding of ONE account; the key file is never silently re-created), `export` / `import` of one account with a passphrase (scrypt + AES-256-GCM, 16+ characters, no silent overwrite). The file holds only opaque ids. A damaged key file is an error, not an empty start. The file is part of backups and of Vault key rotation.
- LIMITS, stated plainly: nothing existing is sealed with the per-account keys yet (tokens, Guard secrets and sessions still use the domain keys; moving them is a data-format migration that needs a test on real data first). Someone who holds the Vault key and the data folder opens every account. Destroying a key does NOT remove copies of the key file or of the data in backups made earlier. "Forget account" does not destroy the account key yet. The scope is checked per request in one process; it is not an operating-system boundary between modules.

## 0.65.0

- Repair planner (spec 12.29, `src/repair-planner.js`): `vsa-idle db-repair [--json]` turns what `db-check` finds into a plan and changes NOTHING by default (a dry run: what is wrong, what would be done, the risk, how it is undone). `--apply --yes` (service stopped) does only the safe automatic steps: put `NAME.prev` in place of a damaged JSON file (the damaged one is kept as `NAME.damaged-TIME`), drop only the last cut-off line of a log (the old log is kept), make a state file private (mode 600), delete a stale temporary file of a cut-off write. Before that a copy of every file it will change goes to `repair-backups/ID/`, every step is written to the journal first and read back, a failure puts every earlier step back, and a crash is put back at the next start. `--only r1,r3` limits it to chosen items.
- Never automatic, shown as MANUAL with the reason: a damaged file with no usable previous version (restore from a backup), damage in the middle of a log, the audit log and the journal (their own commands check them), sealed files, kept copies, an operation the journal could not undo.
- Exit code 3 when something is wrong; `doctor` points to the plan.
- NOT done: cross-checks between files (an account that appears in one file and not in another), checks of Vault keys against sealed files beyond what doctor already does, a repair of sealed files, subfolders.

## 0.64.1

- Fix: `doctor` showed "[FAIL] Program files: 1 file(s) differ" after every deploy. Cause (reproduced): `deploy.sh` ran `npm install`, which rewrites `package-lock.json`, and that file is in the integrity manifest. Not an attack. `deploy.sh` now installs with `npm ci` (exactly what the lock says, lock untouched; if the lock and package.json disagree the deploy stops before changing anything). On an installed copy a rewritten lock file is now only a note (`lockRewritten` in `vsa-idle integrity --json`); a release examined by `update-check` is still compared in full, lock included. Any other changed file is still a difference.
- The deploy that installs this version still runs the OLD `deploy.sh` (`npm install`), so the lock file stays rewritten once more and is reported as a note, not a failure.

## 0.64.0

- Transactional migration engine (spec 12.30, `src/migration-engine.js`, `src/migrations.js`): the data folder now carries a format number (`data-format.json`; format 1 = everything up to 0.63.0, so this version changes no data). A future change to a state file is a numbered migration, never an edit in place. Phases: validate (a damaged file stops everything) -> verified backup (`migration-backups/`, the last three kept) -> working copy -> trial on the copy -> tests (every file still reads, sealed files byte-identical, no new plain token, no path of the working copy inside a file, only declared files removed, private permissions) -> atomic switch file by file with every step written to the journal first and the marker last -> smoke test on the live folder -> commit. A failure after the switch started puts every file back; a crash in the middle is put back at the next start by the journal.
- `vsa-idle migrate [status | simulate | run] [--json]`: `simulate` shows what a migration would change on a copy and touches nothing live. `run` needs the service stopped. At the start of the service: data written by a NEWER program stops the start (nothing runs on data it may damage), a failed migration stops the start with the files put back, data with no marker gets one. Doctor has a "Data format" row.
- Upgrade check: `package.json` declares `vsaDataFormat`; `update-check` compares it with your data folder (same = no migration, newer = "N migration(s) at first start", older than your data = refused) without running the new code.
- A cut-off migration leaves no working copy behind (the journal and the next run remove it); `db-check` knows the kept `.pre-migration-*` files.
- NOT done: migrating sealed content (needs the key; refused), subfolders and module data, a real migration (the registry is empty on purpose: no format change exists yet), a dry run of the NEW release's migrations before it is installed (that would mean running unapproved code), a confirmation prompt before an automatic migration at start.

## 0.63.0

- Air-gapped update check (spec 12.35 / 12.63 / 5.1, `src/airgap-update.js`, `src/zip-read.js`): `vsa-idle update-check FILE.zip [--sha256 HASH] [--allow-downgrade] [--json]` examines a release zip you brought by hand BEFORE anything is installed. It shows the SHA-256 (and compares it with the one you got from the release channel when you pass `--sha256`; without it the result is "origin not proven"), reads the zip strictly (no symbolic links, no paths that leave the folder, no encryption / zip64 / odd methods, no duplicate names, checksums and sizes checked, zip-bomb limits), unpacks it into a private staging folder, compares every file with the release's own integrity manifest, compares the version with the installed one (older, same-number-but-different and non-`x.y.z` versions are refused; `--allow-downgrade` is explicit), lists new / changed / removed files by part, modules and dependency changes, and COMPILES every source file without running it. The new code is never started by this command.
- It installs nothing and uses no network. It prints the install line for `deploy/deploy.sh` with the checked hash pinned (`VSA_EXPECT_SHA256=...`); deploy.sh stops when the file's SHA-256 differs from the pin (new, optional). Exit code 3 when the file is refused. The report is saved as `last-update-check.json` (no secrets) and an audit entry is written. The check runs inside a journal transaction; a cut-off check leaves nothing to clean by hand (the journal removes the staging folder at the next start).
- NOT done: signatures / TUF-style roles (the manifest comes from the same place as the zip, so it proves completeness, not authorship), a data-migration simulator (12.30), module-compatibility checks for modules you installed yourself, bringing `node_modules` for machines with no network.

## 0.62.0

- Control plane / data plane seam (spec 12.12, `src/control-plane.js`, `docs/CONTROL-PLANE.md`): the web panel now reaches the engine only through a narrow, versioned interface (version 1): a contract of allowed methods, arguments checked for type, range and size (no `__proto__` / `constructor` keys), answers copied and cleaned of values shaped like Steam tokens, sealed secrets or API tokens (counted and audited), errors reduced to message + status + code, time limits on slow calls (504, the engine call is not cancelled) and a bound on slow calls in flight (503). Methods are resolved at call time; the interface object is read only.
- `vsa-idle control-api [--json]` and `GET /api/control-api` (administrators) show the contract and the live counters.
- Tests: the panel code may not require the Vault or the store directly; every engine member the panel uses must be in the contract; the list of program files reachable from the panel code is written down and must not grow unnoticed.
- Not a process boundary: panel and engine still run in one process (stated in the docs, the CLI text and the status table).

## 0.61.0

- Disaster Recovery Plan (spec 12.31): `vsa-idle recovery-plan [--json]` lists what the program can see (recent backup, backup on another disk, recovery copy that covers the current keys, keys apart from the data, program files that match the manifest, no cut-off operation, approved baseline) and, for seven scenarios (lost machine, damaged files, lost key, failed update, damaged Vault, taken-over panel, compromised module), whether you are ready and the steps. What only you can know (where the recovery key and the audit anchor are kept) is shown as "?", never as fine. Exit code 3 when something is missing.
- Clean Room (`vsa-idle clean-room start | status | release`): with the service stopped and the program files verified, revokes every API token, replaces the panel access token, optionally removes all saved Steam logins (`--drop-logins`) and the panel user name and password (`--drop-panel-login`), writes an incident record and an audit entry. While it is on, only modules shipped with the program start; modules you installed stay off until `clean-room release`. A damaged state file counts as ON. `doctor` shows a "Clean room" row.
- `docs/DISASTER-RECOVERY.md` explains the scenarios and the limits.

## 0.60.0

- Host hardening check (spec 12.13, `src/host-hardening.js`): `vsa-idle hardening [--json]` shows what the operating system really enforces, read from the kernel's own view of the process and not from a unit file: running as a non-root user, no-new-privileges, Linux capabilities, system-call filter (seccomp), AppArmor profile, read-only system folders, memory / process / CPU limits of the control group, started by systemd, container detection. Windows: data-folder ACL (DPAPI and firewall are reported as unavailable / not tested). macOS: Keychain unavailable. Each control is Enforced / Partial / Not applied / Unavailable / Not tested / Failed, with the evidence; an unreadable source is "Not tested", never "fine".
- The service writes what it sees at its start (`runtime-hardening.json`), so that a command typed in an SSH shell shows the SERVICE's state and says that the shell's own state is a different thing. A warning is logged at start when a control failed (for example running as root). Doctor has a "Host hardening" row.
- `deploy/systemd/vsa-idle.service`: `RestrictNamespaces=true` was forbidding the namespaces that the module sandbox (bubblewrap) needs; it now allows `user mnt pid net ipc uts` only. Added `ProtectHostname`, `SystemCallArchitectures=native`, `TasksMax=512`, `LimitNOFILE=4096` and a commented `MemoryMax`. NOT tested on a real server: run `vsa-idle sandbox check` while the service runs.
- `docker-compose.yml`: `cpus: 1.0` and `user: node` added to the existing read-only root, dropped capabilities, no-new-privileges, memory and process limits. Tests read both files and fail when a hardening line is removed.

## 0.59.0

- Transaction journal (spec 12.28, `src/journal.js`, file `journal.jsonl`): an operation that changes several files writes each step down BEFORE doing it (flushed to disk). After a crash, a killed process or a power cut, the next start of the service, `vsa-idle restore` and `vsa-idle journal recover` look at every operation that never ended: a `restore` is put back as it was (every moved file returns, temporary files and files that did not exist before are removed); an operation whose steps were all done is closed as committed; anything the program cannot undo is marked `interrupted`, never repeated, and shown in `doctor` and `vsa-idle journal open` (exit 3) until you resolve it with `journal resolve ID NOTE`. An operation of a process that is still alive is never touched. The restore does not start when the journal cannot be written.
- `vsa-idle restore` uses the journal. An older `.before-restore` copy from an earlier restore is no longer overwritten (the new copy gets a suffix).
- Durable atomic writes (`src/atomic-write.js`): file flushed, renamed, folder flushed; used for the main data files, lockdown, quarantine, baseline and the resource profile.
- `vsa-idle db-check [--json] [--clean-old-temp]` and doctor rows: reads every state file (whole / sealed / damaged / last line cut off), finds temporary files left by cut-off writes, kept `.damaged` / `.prev` / `.before-restore` copies and loose permissions. It changes nothing; `--clean-old-temp` (service stopped) deletes only temporary files older than an hour.

## 0.58.0

- Resource governor (spec 12.34, `src/resource-governor.js`): profiles Conservative / Balanced (default) / Performance, set with `vsa-idle resources profile NAME` or `POST /api/resources/profile` (administrators); `vsa-idle resources` and `GET /api/resources` show the limits and the state. When memory use, the load per core or the free disk space cross the profile's limit, NEW work is held: the next account sign-in and new Network Broker requests. The work resumes only below a lower limit (no flapping). Nothing that already runs is stopped or touched. A read error never holds work. Doctor has a "Resources" row.
- Account sign-ins use the profile's gap between two starts (1 s / 2 s / 5 s) and wait while the machine is under pressure.
- Network Broker (spec 12.33/12.34): a circuit breaker per host (5 network, timeout or 5xx failures in a minute open it; one probe after the pause; a failed probe doubles the pause up to 15 min), a request budget per minute for all endpoints together (10 / 20 / 40), and a short cache of identical public answers (2 to 30 min depending on the endpoint) that costs neither budget nor network. A 429 still pauses the endpoint as before; the program never retries faster to get around a limit.
- `src/circuit-breaker.js` is generic and tested; it is used by the broker for now.

## 0.57.0

- Account Operation Safety Engine (spec 12.8, `src/account-ops.js`): sensitive account actions now go through one place that refuses conflicts, limits the rate, and never repeats an action whose result is unknown. Routed through it: 2FA begin and finish, Forget, and removing an account.
  - Conflicts: destructive actions (forget, decommission, remove) clash with everything on the same account; login, 2FA begin and 2FA finish clash with each other; the same kind never runs twice at once. A clash is refused as "busy" (HTTP 429) unless the caller asks to wait (queue of at most 5, wait limit 60 s).
  - Idempotency key: the same key within 30 s returns the first result instead of running again.
  - Limits per account and kind, plus one global budget for network operations.
  - Retry only when the call was marked safe to repeat and the error says it is retryable.
  - A timeout or an unclear answer on an action with side effects is recorded as status `unknown` and is never repeated by the program. It shows in `doctor` and `vsa-idle ops unknown` (exit code 3) until you check by hand and run `vsa-idle ops checked ID [NOTE]`.
  - Quarantine and lockdown refuse new operations (destructive ones stay possible under quarantine).
  - History file `account-ops.jsonl` (private, masked account names, no secrets). An operation cut off by a restart is recovered as unknown (if it had side effects) or cancelled.
- Panel: `GET /api/operations` and `POST /api/operations/ID/cancel` (administrators; only a queued operation can be cancelled).
- CLI: `vsa-idle ops [list [N] | unknown | checked ID [NOTE]]`.

## 0.56.0

- Account Quarantine (spec 12.9): `vsa-idle quarantine add LABEL [--reason TEXT] | release LABEL | list`, and a Quarantine / Release button on each account in the panel (owner and administrators). The account's work stops and cannot be resumed (not by the panel, the active hours or an hour limit), its settings cannot be changed, modules and the 2FA page do not see it at all (status, farm data, names, counters, sessions), its data stays for diagnosis. Release leaves it paused: you resume it by hand after checking. The state is a file that the running service applies within about a second; a damaged file never releases anyone.
- Account Decommission: `vsa-idle decommission ACCOUNT [--export-stats FILE] [--keep LIST] [--yes]` (service stopped): shows the scope and what the program cannot remove, asks you to type DECOMMISSION, optionally writes the account's counters first, deletes through the Forget categories, checks again, and writes `incidents/decommission-*.json` (masked name and results, no secret).
- Both are recorded in the audit log.

## 0.55.0

- Tamper-evident audit log (spec 12.20): `vsa-idle audit verify | anchor | list | export FILE`. Security operations (module install/approve/revoke/remove, API tokens, panel people and password, recovery key, seal-config, key rotation, restore, lockdown, baseline) are chained with an HMAC of the Vault key (plain SHA-256 when there is no key), numbered, with a checkpoint every 50 entries. A changed, removed, inserted or reordered line is found; a cut-off end is found only against an anchor you kept elsewhere. No token, password, code or cookie is ever written. Details and limits: `docs/SECURITY-EVIDENCE.md`.
- Runtime Integrity Monitor (spec 12.14): `npm run manifest` writes `integrity-manifest.json` (SHA-256 of every file that runs; packed releases carry it). `vsa-idle integrity` and `doctor` compare; at start and every 10 minutes the program does too. A module whose files differ is not started (a running one is stopped); a core difference is reported with its meaning and recorded. The manifest is not signed yet.
- Security Baseline / Degradation Monitor (spec 12.15): `vsa-idle baseline` lists controls with a status that names the evidence (Enforced, Partial, Unavailable, Not tested, Failed) and compares the settings with the ones you approved (`baseline approve`); changes that lower protection are marked, `doctor` shows a row and the program warns at start.
- `doctor` gained rows for the program files, the audit log and the baseline.

## 0.54.0

- Emergency Lockdown (spec 12.1): `vsa-idle lockdown [--reason TEXT]` (or the owner's button in the panel) closes the panel and the API at once (every request answers 423), ends every module process and withdraws its permissions, cancels the one-time consents, revokes every API token and signs every panel session out. Each step is reported as confirmed, unconfirmed, failed or nothing-to-do; an incident record (`incidents/lockdown-*.json`, times and results only) is written. Nothing is deleted: the Vault, the Steam logins and your data stay. Only `vsa-idle lockdown release` on the machine ends it (there is no panel button for that); a service that starts while it is on starts no module. Accounts that already idle keep idling.
- Safe Mode (spec 12.2): `vsa-idle safe-mode` checks config, keys, backups (listed, not opened), modules and lockdown without starting anything; `--restore-config` puts back the previous config (the broken file is kept); `--disable-module KEY` switches a module off. `vsa-idle run --safe` starts the panel only: no module, no account, no outside connection, no automatic backup. It never creates a key, and `run --safe` refuses to start when sealed data exists but its key is missing.
- QR login protection (spec 12.11): the QR code is only accepted when it points to a Steam host over https (no credentials, no port); the panel and the command line show which host it belongs to; no code, host or token stays in the state after the login ends.
- Fail-safe matrix (spec 12.16): `docs/FAIL-SAFE.md` says per part what happens when it breaks and how sure we are; a test fails if the table names a test file that does not exist.
- The doc table `docs/MASTER-IMPLEMENTATION-MATRIX.md` now shows the state of 12.1 to 12.6, 12.10, 12.11 and 12.16.

## 0.53.0

- Panel roles (spec 12.10): besides the owner (the `web-password` user) there can be administrators, operators, viewers and auditors, each with a name, a password, their own session and an account scope. Add them on the machine: `vsa-idle web-user add NAME --role viewer --accounts "al***,bo***"`, then `web-user list | set | remove`. Needs the panel password to be set.
  - administrator: runs the program (settings, accounts, backups, Modules page); no API tokens, no Forget account, no module pages (they hold 2FA and session data).
  - operator: sees and pauses/resumes only the accounts given to them. viewer: sees only those accounts (no logs, no statistics of others). auditor: logs, the anonymised report and the audit trail only.
  - A route that is not listed for a role is closed: a new route is owner only until it is added on purpose.
- Audit trail (`web-audit.jsonl`, panel `/api/audit`): every sign-in, every state-changing request and every refusal, with person, role, route and status. No request body, no address, no password.
- Changing a person's password, role or accounts, or removing them, ends their sessions within seconds.
- The panel shows who is signed in and hides pages the role cannot use (the server is what refuses).
- Fixed: `users.update` edited a copy, so a role change did not apply (found by the new test).

## 0.52.0

- Strict Offline (spec 12.35): `"strictOffline": true` in config.json, or `vsa-idle run --offline`. The program and every module process refuse any connection to something outside the machine (sockets, `fetch`, name lookups, UDP); loopback and the module channel keep working. No account is started, and Telegram, the free-games check, Rep4Rep and the Network Broker are off. The panel, statistics, backups to a folder, the Vault and diagnostics work. `doctor` shows the mode. It is a guard inside Node, not a firewall: a native addon or a separate program is not stopped by it.
- Recovery Key (spec Vault requirements, `src/recovery-key.js`): `vsa-idle vault recovery create` writes a recovery file with both Vault keys locked by a random recovery key that is shown once and never stored. `vault recovery check FILE` tests it without writing anything, `vault recovery restore FILE [--force]` puts the key files back on a new machine (a different existing key is never overwritten without `--force`, and is then kept next to it), `vault recovery status` and `doctor` say whether a copy exists and whether a later key rotation made it out of date. There is no hidden master key: lose the key folder and the recovery file or the recovery key, and the sealed secrets are gone.
- New document `docs/RECOVERY.md`.

## 0.51.0

- Information Flow Control (spec 12.6, `src/flow.js`): data has a class (Public, Internal, Private, Sensitive, Secret) and each door accepts only up to a class. The Network Broker lets only Public data leave the machine, so a search term that carries a SteamID, an IP address, a token or a known login is refused before any request (403 FLOW_BLOCKED), whatever the host. A capability answer that carries such data is withheld from a module that has no `sessions`/`twofa`/`profileNames` capability, and the local API (`/api/v1`) refuses to answer with it. Logs name the class, never the data.
- `vsa-idle data-flow` prints the table: what each class allows for reading, processing, export, logging, retention and transmission. The same table is in `docs/DATA-FLOW.md`.
- The classes are found by pattern (the shapes the log redactor knows plus the logins and names the program has seen). That is a second line behind the structural rules, not a proof.
- Test fix: the sealed-value test no longer fails by chance when the random text contains "XYZ".

## 0.50.0

- Consent receipts (spec 12.3): approving or adding a module writes a receipt to `module-consents.jsonl` (module, version, hash of the exact files, permissions asked and granted, declared hosts, what its manifest says about author and data, program version, the OS user who approved). Receipts form a hash chain: `vsa-idle module receipts [ID]` lists them and reports a changed or removed receipt. The check cannot see receipts cut off at the end, and the OS user name is not proof of identity.
- A permission list in config.json wider than the one you approved no longer starts the module: `vsa-idle module approve ID --grant LIST` is needed. `vsa-idle module revoke ID [--grant LIST]` narrows permissions without touching the approved files.
- Just-in-time consent (spec 12.4, `src/jit.js`): the 2FA operations `begin`, `finish` and `code` need a single-use consent for that account, issued only while a signed-in panel user's request is being handled and valid for 30 s at most. A module that calls them by itself gets 403. Memory only; a restart drops every consent.
- Instant revocation (spec 12.5): Modules page, **Withdraw permissions** (and `POST /api/modules/ID/revoke`). The module loses the permissions, its single-use consents are cancelled, running calls lose their answers, and the process is asked to stop and killed if it does not. The result lists the stages separately (withdrawn, next calls refused, consents cancelled, process ended, no access left) and says "no access left" only when all of them are proven.

## 0.49.0

- Panel sign-in (spec 4.10): failed API-token attempts are now counted per source address (20 a minute) and per presented token (5 a minute, by hash, never stored or logged), plus a high global guard, so one bad address or one guessed token cannot lock out everyone else.
- Password rules: common passwords, passwords of one or two repeated characters, counting/keyboard runs and passwords containing the user name are refused with the reason. `vsa-idle web-password` also prints advice (for example, a longer password).
- Changing or removing the panel password now signs out every open panel session within a few seconds, without a restart.

## 0.48.0

- Forget account (spec 4.13): a preview of everything this machine holds for one account (saved login, rotation state, settings, statistics, goals, module history, Steam Guard secret, Rep4Rep switch, picture cache, log lines), removed only after confirmation. Panel: **Forget data** next to an account (type FORGET). Command line, with the program stopped: `vsa-idle forget ACCOUNT [--yes] [--keep LIST]`.
- Removing a saved login, a rotation state or a Guard secret no longer leaves the secret in a safety copy (`.prev`).
- The list of what the program cannot remove (backups, Telegram, Steam, snapshots, SSD blocks, the system journal) is shown each time; it never says everything is erased.
- Two accounts with the same masked name keep their statistics and goals.

## 0.47.0

- Central redactor (`src/redact.js`, spec 4.12): every log line and the panel's log buffer pass it. It hides logins and profile names the program has seen, SteamIDs, tokens, cookies and key=value secrets, Guard codes, IP addresses, home folders and URL paths/queries, and cuts each entry to one line of 1000 characters.
- `vsa-idle doctor --report`: the diagnostic result anonymized, with a certainty per line (detected / suspected / cannot check) and no "everything is secure" claim. Nothing is sent.
- Log page: **Anonymized report** shows a preview and copies it only when you press Copy report.

## 0.46.0

- 2FA moved into the program (spec 4.5): `src/twofa-service.js` holds the login tokens, the Steam Guard secrets, the set-up with Steam and the code generation. The 2FA page's process gets only the narrow `twofa` capability (state, codes, code, begin, finish, cancel) and no token, secret or profile-name reader.
- The capabilities `tokens` and `guard` were removed (host, child process, scanner). A module that asks for them is blocked ("no longer exists"); an old `config.json` that lists them still loads (for the built-in 2FA page they mean `twofa`, for anything else nothing).
- `twofa` cannot be held by a module from outside (scanner, loader and host all refuse it).
- Starting a Steam Guard set-up now asks for confirmation in the panel and says what happens; at most 20 codes a minute.
- Existing secret files are untouched: the same files, the same format, no migration.

## 0.45.1

- Sandbox self-test: no longer reports "the sandbox can see /home or /root" when node itself is installed under a home folder; it allows only the bound node folder and its parents and still fails on any other file below /home or /root.
- The self-test no longer needs a file-descriptor-3 channel (the module protocol uses standard input/output since 0.45.0).

## 0.45.0 - 2026-11-30

Ninth stage of the hardening specification (4.8, formal protocol between the program and a module's process). **Checked here:** `npm test` (633 cases, all pass; includes property tests, fuzzing, and a real module process that breaks the protocol in eight ways) and `npm run check`; a bundled module started through the real process with the new channel. **Not run:** the bubblewrap launch path (no bubblewrap here), Windows.

- **New transport.** A module's standard input and output carry length-prefixed frames (`src/ipc-protocol.js`, `docs/IPC-PROTOCOL.md`). The length is checked before anything is buffered (1 MiB; a started frame must finish within 10 s), so a module cannot make the program hold or parse a huge message. The Node message channel, which has no such limit, is no longer used.
- **Versioned, strict messages** in both directions (exact keys, types, ranges, JSON depth/size limits). A module that breaks the rules (oversized or malformed frame, wrong version, repeated or older call id, an answer to nothing, a flood) is stopped alone; the reason is logged as a fixed text.
- **Limits:** 4 requests running and 32 held per module (429 beyond), 8 capability calls at once, 400 per capability per 10 s, 60 s per capability call, 90 s per request (the module is told to `cancel`, a late answer is dropped), 3000 messages per 10 s, answers up to 1 MiB, `stop` for a controlled close. A module's console output becomes a log line.
- **Logs** hold only the module, the capability name, the status and the time. Never arguments or answers, and never the text of a bad capability name.
- Module authors: nothing to change; `create()` receives the same objects. Do not write to file descriptor 1 yourself.
- **Not done:** the bubblewrap path of the new channel is untested; the sandbox self-test still checks a descriptor-3 channel that is no longer needed; a single timed-out request does not kill a module stuck in a loop.


## 0.44.0 - 2026-11-30

Eighth stage of the hardening specification (4.7, Network Broker). **Checked here:** `npm test` (all pass, includes a real HTTPS transport against a local server with a throw-away certificate) and `npm run check`; one ad hoc run of a bundled module in its real sandboxed process with a private DNS answer (refused, nothing sent). **Not run:** a request to the real Steam hosts (no outside network here), IPv6-only networks.

- **Network modules no longer connect by themselves.** Steam Store Explorer, Steam News Watch and Card Market Watch ask the program for one endpoint of a fixed catalog (`news.app`, `store.search`, `store.details`, `market.priceoverview`) with a few validated parameters. They cannot send an address, header, cookie, proxy or port. The old `modules/_shared/http.js` is gone.
- **The program does the request** (`src/network-broker.js`): HTTPS port 443 only, certificate checked for the host name, every DNS answer must be a public address (loopback, private, link-local, metadata, multicast, reserved, IPv6 unique-local, and IPv4 wrapped in IPv6 are refused), connection to the checked address with the socket address checked again, no redirects, limits for time, size, rate and parallelism, no compression, content type / JSON / shape checks. The log keeps module, endpoint, status and time only.
- **Modules from outside have no network** through the program (`network: deny`): they cannot ask for the `network` capability and the safety check blocks `network.endpoints` in their `module.json`.
- Manifests of the three modules now say `"needs": ["network"]` and list `network.endpoints`; the safety check and Modules page show them. New page: `docs/NETWORK-BROKER.md` (catalog, what is sent, limits).
- **Still true:** the broker cannot stop a module that opens a socket by itself; only the system sandbox does that and the bundled modules do not run in it yet.


## 0.43.0 - 2026-11-30

Seventh stage of the hardening specification (4.6, module pages in sandboxed frames). **Checked here:** `npm test` and `npm run check` (see the status of the release message), plus an ad hoc Playwright run against a hostile view script (cookie, storage, parent DOM, top navigation, `fetch`, XHR and `../` paths were all refused). **Not run:** the 2FA page in a browser, Firefox/Safari.

- **A module's page no longer runs inside the panel page.** It is a document of its own in `<iframe sandbox="allow-scripts">` (no `allow-same-origin`), served from `/modules/<id>/frame?n=<nonce>` after sign-in, with its own content policy by hash and `connect-src 'none'`. The panel's policy only gained `frame-src 'self'`.
- **One message channel** per module; the first message must carry the module id and a one-time nonce. Every message is checked in the panel: known type, size, rate, number in flight, request paths, download types, picture size. A module that floods the channel or never answers is stopped alone.
- **Module API changes for module authors:** `api.confirm(text)` (promise) replaces `window.confirm` (the Presets page was changed); `fetch`, storage, cookies, `alert`/`confirm`/`prompt` and the panel DOM are not reachable from a view. `api.get/post/art/badge/download/copy/lineChart/barChart/t/onLanguageChange/visible` keep working.
- The route `/modules/<id>/view.js` was removed.
- New tests: `test/module-frame.test.js` (CSP hashes match the inline blocks, escaping, id/nonce validation, no network/storage in the kit, no `allow-same-origin` in the panel).
- **Not done:** per-module resource limits; an automated browser test inside `npm test`.

## 0.42.0 - 2026-11-30

Sixth stage of the hardening specification (4.5, capabilities). **Checked here: `test/capabilities-boundary.test.js` (6 cases, a hostile module that sends raw messages to the host) and the whole suite on Linux with Node 22. NOT RUN: a real bubblewrap, the live panel.**

- **A module from outside can hold only three read-only views** (`farmRead`, `statsRead`, `accountStatusRead`). `tokens`, `guard`, `sessions` and `profileNames` do not exist for it, whatever its `module.json` asks for and whatever `grant` says; a module that asks for them does not start.
- **The host answers only named methods.** Before, a call such as `farmRead.constructor` or a name the object happened to have was passed on. Now each capability has a list of methods on the host side (`CAPABILITY_METHODS`); anything else is 404. Arguments are limited to 4 values and 4 KB, answers to 512 KB.
- **Account ids per module** for modules from outside, derived from the same secret with the module's id, so two such modules cannot match accounts. The modules that ship with the program keep their old id (their saved history uses it). **Labels are neutral** (`Account xxxx`, and `Account 1`, `Account 2` in the statistics) for modules from outside; the public profile name is shared only with `"sharePersonaNames": true` in that module's entry in `config.json`. The bundled modules still show profile names as before.
- **Not done in this step:** the 2FA page still receives the sign-in token and the Guard operations inside its own process; moving them into the program itself (one click per code, confirmation for set-up and removal) is the next part of 4.5.

## 0.41.0 - 2026-11-30

Fifth stage of the hardening specification (4.4, the system-level sandbox). **Checked here: `test/sandbox-provider.test.js` (8 cases) and the whole suite, with a fake runner and a fake backend. NOT RUN: a real bubblewrap (the build machine has none), Windows, macOS.**

- **Modules from outside start only inside a system sandbox.** New `src/sandbox-provider.js`. On Linux it uses bubblewrap and, before it is trusted, runs a self-test on your machine: no network interface, no other processes visible, no `/home` or `/root`, no `/etc/shadow`, `/usr` read-only, a private `/tmp` and a working message channel to the service. Only if every point holds is the level "supported". Otherwise (no bubblewrap, user namespaces off, a failed point, Windows, macOS) such a module is **not started** and the panel and the log say why; there is no weaker fallback. The module runs with no network at all, an empty environment, a private home, its own folder read-only and its own data folder writable.
- **What does not change:** the modules that ship with this program (the eight official ones and the 2FA page) keep running under the Node permission model, as before. They are not "safe because they are bundled"; they are simply not part of this step.
- `vsa-idle sandbox check` and a "Module sandbox" line in `doctor` show the level.
- **On your server:** a module you added yourself (`module add`) will stay off until `sudo apt install bubblewrap` is done and `vsa-idle sandbox check` says "supported". If it says otherwise, the reason is printed. Nothing is deleted or changed.

## 0.40.0 - 2026-11-30

Fourth stage of the hardening specification (4.11, backup and restore). **Checked here: `test/backup-v2.test.js` (14 cases) and the whole suite on Linux with Node 22; the restore and verify commands were also driven through a terminal by hand (restore under a running service refused, restore with the service stopped, verify). NOT RUN: Docker volumes, a real power cut in the middle of a restore, live Telegram, Windows and macOS.**

- **Backup format 2.** Scrypt N=2^17 (was 2^15), the file header (version, key settings, salt, nonce) is part of what the encryption authenticates, the key settings are checked against limits *before* any work is done (a crafted file cannot ask for gigabytes or minutes), every file has its size and SHA-256 inside, Base64 must be canonical, unknown fields, duplicate or unknown names, too many files and decompression bombs are refused. **New backups need a passphrase of at least 16 characters** (was 8). Format 1 files still open. **If your `backup.password` is shorter than 16 characters, the automatic and the Telegram backup stop until you lengthen it** (the log, the panel and `doctor` say so); an existing short password was not silently weakened or replaced.
- **Safer restore.** A link (symbolic or hard) anywhere on the way to a target, a target that is not a regular file, or a link that appears between the plan and the write is refused. Every file is first written next to its target under a temporary name; then the old files are moved to `.before-restore` and the new ones put in place. If any step fails, all of it is undone (tested with interruptions at every step). `restore` refuses while the service is running (new lock file `.service.lock`; a second service on the same data folder is refused too, a lock of a dead process is replaced). `restore` and `backup-verify` list what is never in a backup: module code and approvals, the panel token and local API tokens, caches and leftovers.
- **Telegram backup without the passphrase in the chat.** The random passphrase in a spoiler is gone: the file is encrypted with your `backup.password`, which is never sent. Without it the Telegram backup is off and says why. `backupWithPassphrase` is ignored. Not done: encryption to a public key (age).
- `doctor` has a "Backup passphrase" line (missing, too short, ok); the service logs the same at start.
- Docs: `docs/MASTER-IMPLEMENTATION-MATRIX.md` lists every other section of the master specification with its honest state.

## 0.39.0 - 2026-11-30

Third stage of the hardening specification (4.9, Vault and secrets). **Checked here: 12 new tests in `test/vault-secrets.test.js` plus the full suite (Linux, Node 22). NOT RUN: Windows (key-file access rules), a live service, your server.**

- **Secrets in `config.json` can be sealed.** The Telegram bot token and the backup password are no longer required to sit in the file as plain text. `vsa-idle vault seal-config [--dry-run]` seals them with the `sessions` key (each value is bound to its own setting: a sealed value moved to another setting is refused). Before it writes, it keeps a copy `config.json.before-seal-<time>` (mode 600) and reads the result back; **that copy holds the plain text, so delete it once the service works.** The program opens the values when it loads the config; if a sealed value cannot be opened (key missing) it stops with a clear message instead of running with a blank secret. `doctor` and the start-up log warn while plain secrets remain. `vault seal` (all files) does not touch `config.json` on its own.
- **Backups and sealed config.** A backup holds the config with its secrets opened (the backup is encrypted by its own password); a restore seals them again with the keys of the machine it is restored to.
- **Key rotation.** `vsa-idle vault rotate sessions|guard [--dry-run] --service-stopped`, plus `--resume` after an interruption and `--abandon` to drop an unfinished rotation. Everything is opened and re-sealed in memory first; nothing is written if any file fails. Then the new key is stored, every file is rewritten, old `.prev` copies are removed and the old key is kept as `<domain>.key.before-rotate-<time>` (delete it when you no longer need old backups of sealed files). Only keys that come from a key file can be rotated. **Not covered:** the session columns in `steamprofiles.db`; rotate the `sessions` key only after checking that nothing there is sealed (see `docs/VERIFY.md`).
- **Key file checks.** The key file is opened without following links; a symbolic link, a hard link, a file owned by another user, a file readable by group/others (unless it is a systemd credential), a file over 4 KB or one that is not 64 hex characters is refused. New key files are written through a temporary file, flushed and renamed; a symbolic-link key folder is refused.
- **Node support check** in `doctor`: 22.13 or newer from an LTS line is fine, odd (Current) lines warn, older fail.

## 0.38.0 - 2026-11-30

Second stage of the hardening specification (`docs/HARDENING-STATUS.md`). **Checked here: 556 tests (Linux, Node 22). NOT RUN: Docker (the files were not built or started), Windows, macOS, a live Steam account, your server.**

- **One path resolver** (`src/paths.js`, `resolveDirs`). Backup, restore, `doctor`, the vault check, the module sandbox and the Vault key folder now take their folders from it. Before, the R4R secrets folder was *guessed* as `<parent of the data folder>/r4r`; with `VSA_IDLE_DIR=/data` that was `/r4r`, not the folder the 2FA code writes to. It is now `R4R_2FA_DIR` or `~/.config/r4r`, exactly as the 2FA code does. **On your Debian server nothing changes** (same folders). The `R4R_2FA_FILE` variable (a 2FA file outside the folder) is still not covered by backups.
- **Docker files.** Separate folders for each kind of data (`/data/vsa-idle`, `/data/r4r-secrets`, `/data/r4r-control`, `/data/r4r-data`) in the volume `vsa-core-data`, and the Vault keys in their own volume `vsa-core-keys` (`/keys`), so a copy of the data volume does not hold the keys. All five folders are set explicitly in the image and in `docker-compose.yml`. Added `init`, a process limit (200), a memory limit (768 MB) and a health check. Kept: read-only root, no capabilities, `no-new-privileges`, port on 127.0.0.1, no Docker socket. **Breaking for Docker users of 0.36 and older:** the files that were in `/data` have to be moved into `/data/vsa-idle` (see README, Docker). **The Docker files have never been built or run; the restart/restore acceptance steps of the specification are NOT RUN.**
- **Backups** can name a control folder that lies outside the secrets folder (`r4r-control/…` in the file; old backups open unchanged). Keys are still never in a backup.
- **Panel sessions.** A session now also ends after **8 hours without use** (the 7-day limit stays); **Settings → Sessions → "Sign out everywhere"** ends all sessions; a new sign-in always gets a new session id. (The `__Host-` cookie prefix on HTTPS and `no-store` were already in place.) Still missing: lifetime limits for the API tokens' failed requests per source.
- Tests: `test/paths-docker.test.js`, new cases in `test/web.test.js`.

## 0.37.0 - 2026-11-30

First stage of the hardening specification "VSA Core final hardening" (`docs/HARDENING-STATUS.md` lists every item with its state; most items are **not done yet** and are marked so). **Checked here: 549 tests on Node 22.23.5 (Linux). NOT RUN: Node 24 and 26, Windows, macOS, Docker, a live Steam account, your server.**

- **Node.js versions.** `engines.node` is now `^22.13.0 || ^24.0.0 || >=26.0.0` (Node 20 is end of life). `vsa-idle doctor` fails on Node below 22.13 and warns on odd "Current" lines. The CI workflow runs the tests on Node 22, 24 and 26 (Ubuntu only; **Windows and macOS runs are not set up**).
- **No unisolated modules.** The loader no longer has an "isolate off" mode: a module always runs in its own sandboxed process. An old `"isolateModules": false` in `config.json` still loads, but then **no module starts** (including the 2FA page) and the log says why and what to remove. The advice to turn isolation off was removed from `docs/VERIFY.md`. Running a module inside the panel process exists only inside `node --test` (`unsafeInProcessForTests`; outside the tests it throws). If the Node.js has no permission model the module is not started; there is no fallback. **This is still only the Node permission model: the specification asks for a real system-level sandbox and a network broker, which are NOT built yet (see the status file).**
- **Panel password.** New hashes use scrypt N=2^17 (128 MiB). Hashing runs asynchronously, one at a time (at most 4 waiting; more get "busy, try again"), so a sign-in does not freeze the panel. Old hashes (N=2^14) still work and are replaced by a new one after the next correct sign-in. Only those two costs are read from a stored hash. Failed sign-ins are counted **per source address** (10 a minute) with a larger global guard, so one wrong address no longer locks everybody out; `X-Forwarded-For` is read only behind a local TLS proxy. Sessions still last 7 days with no idle timeout and no "sign out everywhere" (not done yet). A sign-in now takes about half a second on a small server.
- **Modules you add yourself can no longer ask for `sessions`** (the real Steam IDs and the power to renew web sessions); it was only a warning before. Shipped modules are unchanged. `tokens` and `guard` were already blocked for them.
- Tests: `test/hardening-037.test.js`, new cases in `test/web-auth.test.js` and `test/module-scan.test.js`.

## 0.36.0 - 2026-11-30

Module manager, modules of your own, a safety check before every module starts, and a read-only API. **Verified here: the test suite (539 tests, the new ones use fake data) and screenshots of the new pages in Chromium. Not verified: any of it on your server, the Polish and other translations by a native speaker, the scanner against modules written by other people.**

- **Why the modules were not running:** they are opt-in by design. Only Resource History was switched on. The new **Module manager** page lists them all with a switch (restart applies it); the command line still works (`vsa-idle module list`, `module enable NAME`).
- **Safety check before every start** (`src/module-scan.js`, static): a module that asks for login tokens or Steam Guard secrets, runs programs, evaluates strings, loads native code, names secret files, uses undeclared hosts or plain http is **blocked** and does not start. It is not a proof of safety, and the sandbox does not restrict the network.
- **Your own modules:** `vsa-idle module scan|add|approve|remove` (on the machine only; the panel never takes module code). A module you added runs only with the exact files you approved. **Breaking:** custom modules listed by path in `config.json` now need `module add`/`approve`.
- **API:** `/api/v1` (status, accounts, farming, stats summary, OpenAPI), tokens of its own made on the API page or `vsa-idle api token ...`, stored as hashes, read only.
- **Fixes:** the statistics chart axis no longer overprints its day labels; the "library check" line at the end of a library check is `info` (not `warn`) when a retry is coming; the Resource History form lines up.
- Includes 0.35.3 and 0.35.4 (planning documents, "Username" spelling).

## 0.35.4 - 2026-11-30

The sign-in form wrote "User name" (two words) in the field label, the hint under the form and the wrong-password message; it is "Username" now, in all six languages' keys. Text only.

## 0.35.3 - 2026-11-30

Documents only; no change to the program.

- **`docs/planning/`** holds the two planning documents you sent (the security and community roadmap, and the eight module specifications), unchanged, with a short note on where each stands. The roadmap's audit has **not** been started; nothing in it is implemented.

## 0.35.2 - 2026-11-30

Two fixes found on the first live run of 0.35.1. **Not tried against live Steam: the 429 fix is checked with a fake Steam only.**

- **Joining the group gave "HTTP error 429".** That is Steam limiting requests from the server's address, on the anonymous read that turns the group name (`VSACore`) into its ID. Now, if that read is refused, it is repeated once with the web session of the first chosen account; the ID is kept in memory (not on disk) so the next join does not ask again; and if Steam still refuses, the message says what it is: "Steam is limiting requests from this server right now (HTTP 429). Wait a few minutes and try again." Nothing is joined in that case. A group link in the form `https://steamcommunity.com/gid/<ID>` skips the read altogether. Two new tests in `test/project-group.test.js`.
- **Module pages now match the glass look.** The tiles and number boxes of the module pages (Resource History, Stats Studio, Rotation Presets and the others that use `mkpi` and `mini-tile`) were flat dark boxes; they use the same card surface as the rest of the panel now. Only colours, edge and radius changed; no layout.

## 0.35.1 - 2026-11-30

A new project icon: a bold **V** with the "core" dot resting in its notch, in the colours of the panel. The dot hops: it drops into the V, bounces three times with a small squash on each landing, and goes back up, then rests for most of a 4 s loop. **Seen only in Chromium (frames of the animation, 96, 38 and 16 px); the tab icon is not checked in Firefox, Safari or on a phone.**

- `src/web/public/icon.svg` is the new icon. The animation is plain SVG (`<animate>`), no script and no style block, so it also runs where the panel's content security policy forbids inline styles. It plays in the panel logo (sign-in card, side menu, avatar), because those are `<img>` elements. For the browser tab, Firefox animates an SVG tab icon; as far as I know Chrome and Safari show it still (the resting pose). SVG has no way to read "reduce motion" without a style block, so the loop is kept quiet on purpose: the dot moves for about 1.8 s out of every 4 s.
- A tab icon of your own (`icon.png`, `icon.jpg`, `icon.webp`, `icon.ico` in the data folder) still wins over the built-in one.
- New test in `test/icon.test.js`: the built-in icon has the animation, and no script, style, link or external reference.

## 0.35.0 - 2026-11-30

New look (glass, from your four reference videos), a new sign-in with a welcome animation, a phone bar with a moving marker, and a **Steam group** page. **Seen only in Chromium with test data (screenshots at phone and desktop widths); not yet on a real iPhone or Android phone, and the group join has never been tried against live Steam**: see docs/VERIFY.md section 11.

- **Glass look again, without the wobble of the old one.** Translucent layers with a light edge over a quiet blue and teal page, a brighter accent, buttons with a soft glow; dark by default, light theme kept. Blur behind panels is allowed in one marked block of `style.css` only, and that block applies to a wide screen with a mouse (1061 px and up), to four fixed or sticky parts: the side menu, the top bar, the sign-in card and the save bar. **On a phone and a tablet nothing is blurred**, so nothing is repainted while you scroll (the cause of the "floating" found in 0.34.0). `test/panel-layout.test.js` pins this.
- **Sign-in.** A glass card on a blue ribbon scene (the style of the *Glassy Login* video). It still asks for the access token, or for the user name and password if you set them.
- **Welcome moment.** After a successful sign-in, small particles gather into "Welcome back to VSA Core" (translated in all six languages) over a dark scene, hold for a moment, and scatter; about 2.6 seconds, the panel loads behind it, any key or tap ends it, and with "reduce motion" on the words just fade in and out. It is not played when you reload the page while still signed in. Drawn on a canvas by `src/web/public/welcome.js`; no request, no storage.
- **Phone bar.** The bar is a rounded glass pill inset from the edges with five places (Overview, Games, Farming, Statistics, More), each with its name under the icon. A round marker lifts out of the bar over the open page and slides to the next one on a tap (the style of the fourth bar of the *Glassy Navigation Tabs* video); "More" holds the marker while its sheet is open or when the open page is inside it. The page keeps room under the content, so the bar never covers the last card.
- **Steam group page.** A new page *Steam group* (in the menu, and under "More" on a phone): pick the accounts and press **Join the group**. The group link is set once on the machine with `vsa-idle group set https://steamcommunity.com/groups/NAME` (`group show`, `group clear`; no restart). The panel cannot set or change it. For each ticked account the program makes one join request with the account's web session (in memory, never stored), then reads the account's public profile; it says *In the group* only when the profile lists the group, and *Steam accepted the request, but this cannot be confirmed from here* when the profile is private or Steam does not list it yet. Accounts go one after another with a 4 s pause; accounts that are signed out cannot be ticked. Nothing is stored but the link.
- **A promise was changed, on purpose.** Until 0.34.0 the README, `docs/ROADMAP.md` and `test/guarantees.test.js` said the program never joins Steam groups. Now it joins **only the group you set, only for accounts you pick, only when you press the button**. The tests were rewritten to pin exactly that: `joinGroup` may be called in one file and once, nothing leaves groups, invites, or joins on a timer, and the page asks for a join from one button. README, SECURITY.md and ROADMAP say so.
- New texts in all six languages (15). New files: `src/project-group.js`, `src/web/public/welcome.js`, `test/project-group.test.js`, `test/welcome.test.js`.

## 0.34.0 - 2026-11-30

The panel looks and behaves differently, on a computer and on a phone. **Seen only in Chromium with test data (screenshots at phone, tablet and desktop widths, light and dark); not yet on a real iPhone or Android phone**: see docs/VERIFY.md section 10.

- **New look.** Solid surfaces instead of frosted glass, one colour system for the dark and the light theme, system fonts only (nothing is loaded, so no shift when a font arrives). Every account tile has a coloured rail on its left edge: green online, amber paused or reconnecting, red signed out. Same class names as before, so the module pages keep working.
- **A page that does not float on a phone.** Causes found in the old styles and removed: the two animated blurred colour orbs and the fixed background (the latter is not supported on iOS), blur behind every panel and card (stacked, heavy for a phone), `content-visibility` with a wrong size guess (the page grew by itself while scrolling: measured 2382 px to 2399 px), `vh` units instead of `dvh`, the connection banner that pushed the content down (now an overlay), and fields smaller than 16px (iOS zooms the page in when one gets focus). The scroll bar space is reserved (`scrollbar-gutter`) and there is no rubber band under the page. `test/panel-layout.test.js` keeps these causes from coming back.
- **Phone menu.** Four pages in the bottom bar (Overview, Games, Farming, Statistics) and **More** for the rest, including the add-on pages, in a sheet. The bar respects the notch and home indicator (safe area). Targets are at least 44 px on touch screens.
- **Tablet.** Between 761 and 1060 px the menu is icons with tooltips.
- **Charts of the module pages** had bold axis labels and thick bars (an icon rule leaked into the SVG text); fixed.
- Not changed: all texts and the six languages (one new word, "More"), the strict content policy, no external resources, and all panel logic.

## 0.33.0 - 2026-11-30

Eight optional panel modules, all off until `vsa-idle module enable NAME`, and three read-only capabilities for them. **Not tried in a browser or against live Steam by the author**: the tests use fakes; see docs/VERIFY.md section 9.

- **Modules** (folder `modules/`, each in the sandbox with only what its `module.json` asks for; each can be removed without touching the core):
  - `rotation-presets`: a library of rotation presets (6 examples included); export, import, diff against the current settings, a `config.json` snippet to copy. It never changes `config.json` itself.
  - `steam-store-explorer`: search Steam's public store by name, details of a game, tags of your own (test, rotation, do-not-run, cards); only `store.steampowered.com`.
  - `farm-insights`: drops left over time per account, estimates and anomalies (`farmRead`).
  - `stats-studio`: reports and charts from the statistics, periods 7 to 90 days, compare day, week and month, CSV and JSON export (`statsRead`).
  - `account-diary`: a timeline of account states with honest gaps ("not observed" is not "offline") (`accountStatusRead`).
  - `resource-history`: memory, CPU and load of this machine, with limits you set; needs no capability.
  - `steam-news-watch`: news and update posts of games you list; only `api.steampowered.com`, links only to Steam pages.
  - `card-market-watch`: **experimental**, lowest price of a few cards from the public Market price overview (unofficial, undocumented limits); read only, nothing is bought, sold or traded.
- **New capabilities, read only:** `farmRead.list`, `statsRead.summary` and `accountStatusRead.list`. They return no login, token, cookie, key or Steam ID: an account is an opaque id (HMAC of the login with a per-module salt file `module-id.salt`, mode 600) and a label (the public profile name, or "Account xxxx"). Not granted = refused, in the sandbox and without it.
- **Module data folder.** `"sandbox": { "data": true }` gives a module `<data dir>/modules/<id>/`: it survives updates, lives outside the program folder, and only that module can read and write it.
- **Panel helpers for modules:** `api.copy`, `api.download`, `api.lineChart`, `api.barChart` (a missing value is a gap, never zero), `api.badge`. Network access of the modules goes through one small shared client (`modules/_shared/http.js`): host allowlist, timeouts, size limit, one request at a time, redirects only within the allowlist, a "429" pauses requests.
- The limit of modules in `config.json` is still 8 (all eight bundled modules fit).
- `npm run check` now also checks the syntax of all module files (`scripts/check-modules.js`).
- **Not done:** the optional `systemRead` capability of the Resource History idea (the module reads `/proc` itself, inside its sandbox) and translations of the module pages other than Polish (the other languages show English).

## 0.32.1 - 2026-11-30

- **2FA is part of the program.** The 2FA page is loaded at start without `vsa-idle module enable twofa`, and sits in the main menu, not under "Modules". `"twofa": { "enabled": false }` in `config.json` switches it off. It still runs in the sandboxed child process (the Guard secrets stay with the main process), and a `modules` entry for it is not needed any more (a leftover one is not loaded twice). Not tried against a live Steam account by the author.
- **Card drops: an unreadable page is not "zero".** A badge row whose drops text is neither "N card drops remaining" nor "No card drops remaining" is marked as not understood (`dropsKnown: false`); a page with no rows, or with only such rows, is shown in the panel as a failed reading with the reason, no longer as "no card drops left". A mix is farmed for the understood rows and the others are logged. The "N card drops remaining" wording is still not confirmed on a live page.
- Docs and CI: the repository now includes `docs/VERIFY.md` (checklist, with the status of each check), the README status line says 0.32.1, setup uses a plain `git clone` of the public repository (deploy key only for private forks), the wording "Private, self-hosted" is now "Privacy-first, self-hosted", and the leftover `npm rebuild sqlite3` step of the CI is removed (SQLite is gone since 0.32.0).

## 0.32.0 - 2026-11-30

The Rep4Rep bot is now part of VSA Core. **Not tried against live Rep4Rep and Steam by the author**: the tests use fakes for both; see docs/VERIFY.md section 8.

- **Built in, not a module.** `src/rep4rep.js` runs inside the main process: no `r4r-bot` timer, no module page to enable, no SQLite database (`sqlite3` is gone from the dependencies). It has its own **Rep4Rep** page in the panel (bot on or off, a switch per account, "Run now", the last pass).
- **One way to add an account: QR login.** Only accounts signed in by QR code (the same login that idles and farms) can be switched on. The bot takes the web session of the running account from memory for each pass. No password, cookie, session file or 2FA secret is stored for the bot; the automatic password re-login (`auto-relogin`) is removed, and so is the "QR bridge" that copied cookies to a file.
- **What is stored:** the Rep4Rep API key (`rep4rep-key`, sealed, set only with `vsa-idle r4r key`; the panel never shows or accepts it) and `rep4rep.json` (sealed; Steam IDs of switched-on accounts and the time of their last comment). Both are in backups (as plain text inside the encrypted backup, sealed again on restore).
- **Commands.** `vsa-idle r4r key [--clear] | status | import-old | purge-old [--yes]`. `import-old` takes over the accounts that were added on the old R4R page and the API key (nothing else: no passwords, cookies or database); `deploy.sh` runs it. `purge-old` lists and with `--yes` deletes the leftovers of the old bot (`steam-passwords.json`, the panel files, `steamprofiles.db`, the old `config.json`); the 2FA secrets are not touched.
- **deploy.sh.** No longer copies the old bot database into the new version (it stays in `apps/vsa-core.old`), switches the old `r4r-bot.timer` off after a good deploy and starts it again on a rollback.
- **Modules.** `r4r` is no longer a bundled module (`vsa-idle module enable r4r` does not exist any more; a leftover entry in `config.json` is reported as a broken module and skipped). The 2FA page no longer reads the old bot database for names: it uses the names of the running accounts, and its sandbox no longer reads that file.
- Fixed: the false warning "key file is inside a data folder" for the key folder itself (0.31.0); `"qrOnly"` of 0.31.1 is not needed any more and does nothing.
- Everything of 0.31.0 and 0.31.1 is included.

## 0.31.1 - 2026-11-30

- **R4R `qrOnly`.** `"qrOnly": true` in the bot's `config.json` stops the bot from signing in a password account again with a stored password and an authenticator code: only accounts signed in by QR in VSA Core (which renews their web session) are used, and an account without a usable session is skipped with a message. With it you can delete `steam-passwords.json` once every account you use is on the R4R page by QR. Default `false`, nothing changes unless you set it. Not tried against live Steam by the author.
- `doctor` and `vault status` no longer warn that the key file is "inside a data folder" for the key folder itself (a false warning of 0.31.0).

## 0.31.0 - 2026-11-30

Security release. It also contains everything of 0.29.2 and 0.30.0 (sequential start with library check, layout fix, library counter log line). **Not tried against a live server by the author**: the points marked "check live" in docs/VERIFY.md section 7 must be run once.

- **Encryption at rest (new `src/vault.js`).** Refresh tokens (`tokens.json`), the panel token (`web-token`), the Rep4Rep passwords (`steam-passwords.json`), the QR web sessions (`qr-sessions.json`), the session columns (`cookies`, `token`) of the bot database and a Rep4Rep `apiToken` written as a sealed value are stored as AES-256-GCM values (`vsa-enc1.<key id>.…`). What a value is (file or column) is authenticated too, so it cannot be moved. Plain files from older versions are read once and sealed in place; their plain `.prev` copy is deleted. Backups of a sealed file (`.prev`) are sealed too.
- **Keys independent of the data.** Two keys, `sessions` and `guard`, live in their own folder (`~/.config/vsa-keys`, mode 700; `%APPDATA%\vsa-keys` on Windows), or come from a systemd credential (`vsa-sessions.key`, `vsa-guard.key`) or a file named by `VSA_SESSIONS_KEY_FILE` / `VSA_GUARD_KEY_FILE`. The Steam Guard secrets (`shared_secret`, `identity_secret`, `revocation_code`, also the pending set-up file) use the `guard` key only, so the theft of one key does not open the other kind of data. A key is never silently replaced: if it is missing but was created before, the program stops with a message. A key file readable by others is refused (POSIX).
- **Backups.** A backup file (`.vsabak`) still holds plain content (it has its own password and must open on another machine); the sealed files are decrypted into it and sealed again with the new machine's keys on restore. The session columns of the bot database stay sealed with the key of the machine that wrote them: restored on another machine they are not opened and the bot signs those accounts in again.
- **Commands.** `vsa-idle vault init | status | seal [--delete-leftovers] | unseal NAME`. `doctor` shows key sources, plain-text secret files and (Windows) folder permissions.
- **Module isolation.** The R4R and 2FA pages (and any module you list) run by default in their own process under the Node permission model (`isolateModules`, default `true`): no reading of the data or key folder, no writing outside the folders their `module.json` lists, no programs, no workers. They get only the capabilities the owner granted (`modules[].grant`; modules that ship with the program get what their manifest asks for): `profileNames`, `sessions` (list, renew, "copy the sessions now"), `tokens` (list, get one), `guard` (flags, code, pending set-up). **Cookies never reach a module any more**: the copy of the QR sessions for the bot is done by the main process (`r4r/src/qr-export.js`). The Guard secrets never reach the 2FA page: it asks for the code. A crashed module is restarted on the next request (at most 5 times in 10 minutes). With `isolateModules: false` the old in-process behaviour remains. Limits: the permission model does not restrict the network, and the 2FA page needs a login token to sign the account in, so granting it `tokens` still lets that module read tokens one by one.
- **Panel over TLS.** A non-loopback `web.host` now needs `web.tls` (`{ "cert": "/abs/fullchain.pem", "key": "/abs/privkey.pem" }`, TLS 1.2+), or `web.behindTlsProxy` (a TLS proxy on this computer that sets `X-Forwarded-Proto: https`; other requests get 403), or the explicit `web.insecureHttp: true`. Over HTTPS the session cookie is `__Host-vsa_idle_session` (`Secure; HttpOnly; SameSite=Strict; Path=/`, no Domain) and every response carries `Strict-Transport-Security`. On plain loopback the ordinary cookie stays (browsers drop `__Host-` there). Docker sets `VSA_IDLE_WEB_INSECURE_HTTP=1` because its published port is limited to 127.0.0.1.
- **Dependency audit gate.** `scripts/audit-gate.js` runs `npm audit --omit=dev` and fails on any high or critical advisory that is not in `audit-allowlist.json` with a reason, a reviewer and an expiry of at most 120 days; an expired entry fails again. CI runs it instead of `npm audit || true`; `deploy.sh` prints it as a warning only. The three current high findings (nth-check, lodash.pick, image-size, all through steamcommunity 3.50.3, no upstream fix) are approved until 2027-02-28 with a written reason.
- **Windows.** `vsa-idle acl check | fix` reads the folder ACL by SID (a Polish or any other language works) and reports Everyone, Users, Authenticated Users, other accounts and a foreign owner; `fix` replaces the ACL with you, SYSTEM and Administrators. `doctor` and the start of `run` check the data and key folders. The ACL logic is tested with captured Windows output; **the real `powershell.exe` and `icacls.exe` calls have not been run by the author.**
- **deploy.sh.** Creates the keys before the swap (`vault init`), takes a short-lived plain copy of the secret files so that a rollback to a version before 0.31.0 works, deletes it as soon as the new version is healthy (or after the rollback), prints the audit result and warns if this Node has no permission model.
- Going back to a version before 0.31.0 after the first healthy deploy is not possible without a backup: those versions cannot read sealed files. Make `vsa-idle backup` before updating.

## 0.30.0 - 2026-11-29

- Accounts now sign in one after another. After a start, the next account is signed in only when the library of the one before is completely loaded and checked, when it failed (login no longer accepted, removed), or after 15 minutes at most, so one account that never answers cannot hold up the others. Until its turn an account shows "Waiting for its turn" in the panel (it is not counted as a problem and is not "stuck"). Reason: 22 libraries arriving at once overloaded a 1 GB machine, and lists came late or not at all.
- Library check: once Steam says the library is cached, every owned app is checked for its app data; apps that came without it are asked for again (up to three rounds, groups of 100). Apps that Steam itself reports as unknown are final. Log: `library checked: complete (N games, K apps Steam has no data for)` or, if some are still missing, `library check: K apps still without data, trying again in 10 min` (three more tries, 10 minutes apart). If the check adds games, the plan is made again.
- What this does not do: it cannot compare with a list outside Steam's own (for example the public games page). "Matches Steam" here means: every app of every license has its app data, or Steam says it has none.
- A start of all 22 accounts now takes longer (each library is loaded before the next account signs in), in return for no lost or late lists.

## 0.29.2 - 2026-11-29

- Fixed: the "Signed in by QR, not in the bot yet" card on the R4R page was cut off (a square of 300 px with hidden overflow). Its CSS class was the same as the one of the QR sign-in picture. It now has its own class and was checked in a headless browser at 380 px and 1200 px wide.
- New log line once per sign-in and account: `library: N owned apps, M games, K without app data.` (counts only). It shows how many apps Steam gave no data for; those cannot be told apart from non-games and are not offered in the game picker.

## 0.29.1 - 2026-11-29

- Found live and reproduced: some accounts (three of 22, always the same ones) never got their game list. The cause is a bug in steam-user 5.3.0 (the newest version): an app that Steam sends without its data made `components/apps.js` throw inside a callback, so the request for the apps of the account's licenses never finished, `ownershipCached` never came and the account stayed on "Nothing to play yet" (signing in again did not help, because the same app was in the library). The log showed it as `Cannot read properties of null (reading 'toString')`, now with the place.
- Fix: `npm install` runs `scripts/patch-steam-user.js` (`postinstall`), which makes steam-user store such an app without its info instead of throwing. It refuses any file that is not exactly steam-user 5.3.0 and says so; the program checks at start that the fix is in place and warns if not. Tests cover the change on the real library (an app without data no longer blocks the request) and that it is repeatable.
- R4R page: the "Signed in by QR, not in the bot yet" list is a card with one row per account (it was cramped).

## 0.29.0 - 2026-11-29

- R4R bot: accounts signed in by QR code in VSA Core can now be used by the bot. They have no password, so the bot could not sign them in itself. On the R4R page a new list "Signed in by QR, not in the bot yet" has an "Add to the bot" button per account. For an added account VSA Core copies its Steam web session into a private file (`~/.config/r4r/panel/qr-sessions.json`, mode 600) and asks Steam for a new session before the old one (about 24 hours) runs out. At the start of every run the bot imports that file as a row with the login `qr:<SteamID64>`, so the cooldown, history, Rep4Rep registration and the on/off switch work as for any account. "Remove from the bot" deletes the entry and, at the next run, the row.
- Only accounts you add are copied; nothing is sent anywhere; the page never receives a cookie. A damaged or missing file never deletes anything. An account that is already a normal bot account is left as it is.
- The Node memory limit drop-in from 0.28.7 stays; the session copy adds one small file write every 10 minutes at most.

## 0.28.7 - 2026-11-29

- Found live: the service died with `JavaScript heap out of memory` six minutes after a start (22 accounts, one with 6519 games). On a 1 GB machine Node's default heap limit is about 494 MB. `deploy.sh` now creates a systemd drop-in (`memory.conf`, `--max-old-space-size=640`) when none exists; a value you set yourself is never overwritten.
- Errors nobody caught are now logged with three stack lines for the first three of each kind, then counted (every 100th is logged), so a burst of the same error no longer floods the log and its cause can be found.

## 0.28.6 - 2026-11-29

### Fixed
- **Signing in again after a log-off:** the new login (after "no game list after N min" and after "no login for 15 min") was started in the same moment as the log-off, and Steam refuses that ("Already logged on, cannot log on again"). The account then stayed down until the 15-minute stuck-login check caught it (seen on the live server: 15 minutes lost). The login now follows 3 seconds after the log-off, and a login that Steam refuses to start is tried again after 10 seconds instead of being dropped.

## 0.28.5 - 2026-11-29

### Changed
- **Cheaper waiting for the game list:** while an account has no game list yet, each retry first only checks whether the list is there. Before, every retry of an account with card farming on read the card drops from steamcommunity.com again (slowly for big libraries), which was needless load right after a restart with many accounts.

## 0.28.4 - 2026-11-29

### Fixed
- **A game list that never arrives:** after a restart some accounts (the ones with big libraries, or when Steam is slow with 20+ logins at once) were still without their game list after 10 minutes and asking again did not help, because Steam had dropped the request. An account that has waited 15 minutes for its list now signs in again to ask for it (at most once every 30 minutes per account).

## 0.28.3 - 2026-11-29

### Changed
- **`deploy.sh` checks the service file first:** if `vsa-idle.service` starts a `vsa-idle.js` that does not exist (the example file copied without editing its paths), the deploy stops before anything is touched and says what to fix; a service file that points elsewhere than the folder being updated gives a warning. Covered by the fake-`systemctl` test.

## 0.28.2 - 2026-11-29

### Changed
- **A different passphrase for every Telegram backup:** each daily backup (and the panel button and `notify-backup`) is encrypted with a new random 24-character passphrase that is shown only in that Telegram message (spoiler) and kept nowhere else. A leaked passphrase opens one file, not all of them. `backup.password` is no longer needed for Telegram backups; it is still used for the local `backup.auto` files and when `backupWithPassphrase` is `false` (then the fixed password is used and the message does not name it). Restore as before: `vsa-idle restore FILE` and paste the passphrase.

## 0.28.1 - 2026-11-29

### Added
- **"On Rep4Rep" badge in the R4R bot page:** each account now shows whether Rep4Rep itself lists it (On Rep4Rep / Not on Rep4Rep yet / Rep4Rep refused it, with Rep4Rep's message as a tooltip / Not checked yet), and how long ago that was checked. The bot writes what `GET /steam-profiles` returned, and what its registration attempts returned, to `~/.config/r4r/panel/rep4rep-status.json` at the start of every run (a dry run too, `R4R_DRY_RUN=1 node index.js --auto` in the `r4r` folder checks without commenting or registering). The panel only reads that file: no API key and no network traffic in the panel. Texts in six languages.

### Note
- The R4R page lists the accounts of the bot database (`steamprofiles.db`). An account signed in by QR in vsa-idle is not in that database until it is added in the bot's menu; the badge then shows the Rep4Rep state for it.

## 0.28.0 - 2026-11-29

### Added
- **Stuck-service restart (systemd watchdog):** `vsa-idle.service` now has `WatchdogSec=180` and `NotifyAccess=all`. The program reports every minute that it is fine (`src/watchdog.js`, through the `systemd-notify` tool) and stops reporting when the event loop is frozen or when no account that should be online has been for 20 minutes; systemd then restarts it. Needs the unit file to be updated on the server (see docs/SETUP.md). Not seen on a real server yet; tested with a fake clock and a fake `systemd-notify`.
- **Auto-recover after systemd gives up:** `deploy/systemd/vsa-idle-recover.service` and `.timer` start the service again every 10 minutes when it is in the failed state, except after exit code 78 (login no longer accepted).
- **Repair of damaged files:** `tokens.json` and `state.json` keep the previous good version as `*.prev`; a file that cannot be read is moved to `*.damaged-TIME` and the previous version is used. `config.json` is copied to `config.json.last-good` after every successful start and put back when the file is broken (`*.broken-TIME` keeps the broken one). Backups skip all of these, `purge` removes the copies of the secret files.
- **Stuck login:** an account that has not been logged in for 15 minutes without an error is logged off and logged in again.
- `deploy.sh` warns when `r4r-bot.service` still points at the old `apps/R4R-bot` folder.

### Fixed
- After a reconnect the games are sent to Steam again, and the game plan is made even when Steam never announces the library again (retry after 30 s, 1, 2 and 5 minutes).
- A bug in one place (an unhandled promise error) is logged and the program carries on instead of stopping all accounts; a fatal error ends the process and systemd starts it again.

### Changed
- The guarantee test now allows one external process: `systemd-notify WATCHDOG=1`, and only from `src/watchdog.js`.

## 0.27.2 - 2026-11-29

### Fixed
- **Accounts stuck on "Online / Nothing to play yet.":** the game plan was made only once, when Steam announced the library. If the list arrived late, was empty at that moment or did not come after a reconnect, the account never played again until a restart. The idler now asks again after 30 s, 1, 2 and 5 minutes, then every 5 minutes, until the games are there. Covered by tests with a fake client; not yet seen on the live server.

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
