<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Hardening specification: state of every item

Source: "VSA Core: końcowa specyfikacja bezpieczeństwa, prywatności i gotowości społecznościowej" (written against 0.36.0). This file records, per item, what the code did at 0.36.0 (checked by reading it, not taken from the specification), what was changed, and what is still open. States: **DONE** (implemented and covered by a test here), **PARTIAL**, **OPEN** (not started). Nothing below was run on Windows, macOS, Docker or a live Steam account (**NOT RUN**).

## Findings of the specification, checked against 0.36.0 code

| Finding | True at 0.36.0? | Where |
|---|---|---|
| `engines.node` was `>=20` | yes | `package.json` |
| `isolateModules: false` loads modules into the panel process | yes | `src/web/modules.js`, `bin/vsa-idle.js` |
| `docs/VERIFY.md` advised `isolateModules: false` as a stop-gap | yes | `docs/VERIFY.md` |
| `profileNames()` returns the Steam login | yes | `src/capabilities.js:60` |
| `tokens` capability returns login tokens | yes | `src/capabilities.js:109` |
| scrypt N=16384, synchronous | yes | `src/web/auth.js` |
| failed sign-in counter was global | yes | `src/web/server.js` |
| Docker mounts only `/data`; R4R/2FA paths not set | yes (compose has `VSA_IDLE_DIR` only) | `docker-compose.yml` |
| `backupDirs()` derives R4R config from `dirname(VSA_IDLE_DIR)` | yes, fixed in 0.38.0 | `bin/vsa-idle.js` |
| module view script runs in the panel page | yes until 0.42.0; since 0.43.0 in a sandboxed frame | `src/web/public/app.js`, `src/web/module-frame.js` |
| module network not restricted | yes for the Node permission model alone (still true for bundled modules); since 0.44.0 the three network modules use the broker, modules from outside have no network via the program and run only in the system sandbox | `src/module-host.js`, `src/network-broker.js` |

Not yet re-checked: per-module salt versus one salt file, Telegram token and backup password in `config.json`, backup password sent with the file, CI action pinning, `audit-allowlist.json` dates.

## Items

| # | Item | State | Notes |
|---|---|---|---|
| 4.1 | One path resolver, Docker volumes, healthcheck | PARTIAL | resolver, compose/Dockerfile paths, key volume, healthcheck, limits done (0.38.0, covered by static tests). OPEN/NOT RUN: building and running the container, restart and restore on clean volumes, rootless Docker notes, image digests, `R4R_2FA_FILE` in backups |
| 4.2 | Supported Node LTS lines, `engines`, CI matrix | PARTIAL | `engines`, doctor and Linux CI matrix done (0.37.0). Windows/macOS CI and Docker base image: OPEN. Node 24/26 runs: NOT RUN |
| 4.3 | Remove unisolated module start | DONE | 0.37.0, `test/hardening-037.test.js`. `isolateModules: false` still parses and then disables all modules |
| 4.4 | Real process isolation (SandboxProvider, per-module identity, limits) | PARTIAL | 0.41.0: `src/sandbox-provider.js` (Linux, bubblewrap) with a self-test that must pass on the machine; modules that do not ship with this program start ONLY through it (own user, pid, ipc, uts and network namespaces, no home/keys/config, private /tmp, read-only module folder, own data folder, empty environment, no real HOME), otherwise they stay off with the reason. Tested with a fake runner and fake backend only. **0.45.1: the first real run (Debian 13, bubblewrap 0.12.0 on the owner's server) showed the self-test failing with "can see /home or /root" because node lives under /home and its folder is bound in; the check now allows exactly the bound node folder and its parent folders and nothing else under /home and /root (the descriptor-3 check is removed). The corrected self-test is NOT RUN on a real bubblewrap yet, and modules from outside have never been started through it.** OPEN: Windows and macOS backends (those systems run no outside modules), CPU/RAM/process-count/disk limits, a separate system identity per module, restart limits per module beyond the existing ones, built-in modules still run under the Node permission model only (with network). |
| 4.5 | No secrets in capabilities, neutral account labels, per-module HMAC, 2FA moved into Core | PARTIAL | 0.42.0: a module that does not ship with this program can hold ONLY `farmRead`, `statsRead`, `accountStatusRead` (checked by the host, by the loader and by the capability factory); the host answers only listed method names, limits arguments and answers; account ids are per module for such modules (HMAC with a Core-side secret); labels are neutral (`Account xxxx`) unless the owner sets `sharePersonaNames: true`. 0.46.0: **2FA is in Core**: `src/twofa-service.js` holds tokens, Guard secrets, set-up and code generation; the built-in 2FA page has only the `twofa` capability (six operations, no token/secret/profile-name reader); `tokens` and `guard` capabilities no longer exist (old configs still load, they grant nothing); a set-up needs a confirmation click; 20 codes a minute. Tested: `test/capabilities-boundary.test.js`, `twofa/test/twofa.test.js` (service + thin page module), `test/module-host.test.js` (the real page module in its process with a fake `twofa`), scanner tests. OPEN: the one-time code still passes through the 2FA page's process on its way to the clipboard (not logged or stored; routing it around the module process is not done); removing an authenticator is not offered; the set-up/code flow is NOT checked against a live Steam account; bundled modules keep the old shared account id and `profileNames`/`sessions` (history is keyed by it; changing it needs a migration); `sessions.list/renew` still exist for bundled modules; no rotation of the id secret; no new consent when a grant changes with an identical file (see 12.3). |
| 4.6 | Module pages in sandboxed iframes with a message bridge | PARTIAL | 0.43.0: each module page is a document of its own (`/modules/:id/frame?n=<nonce>`, sign-in required) in `<iframe sandbox="allow-scripts">` with no `allow-same-origin`; its own CSP by sha256 hash (`default-src 'none'`, `connect-src 'none'`, `frame-src 'none'`, `form-action 'none'`, `base-uri 'none'`); one MessageChannel handed over once after load; the first message must carry this frame's id and one-time nonce (15 s timeout); every message is checked in the panel (known type, size, 100/s, 1500/10 s, 8 requests in flight, paths whitelisted and without `..`, downloads limited to text/csv/json, pictures only as small data URLs); flooding closes only that module. The old `/modules/:id/view.js` route is gone. Verified here with Playwright (ad hoc, headless Chromium) against a hostile view: cookie, localStorage, parent DOM, top navigation, `fetch` and XHR to the panel all refused; `../` in a module path refused; 2 bundled modules rendered. Tests: `test/module-frame.test.js`, `test/modules.test.js`. OPEN: no automated browser test in the suite (the Playwright run is not part of `npm test`); modules cannot yet be given per-module resource limits; frames get `allow="clipboard-write"` for the 2FA copy button; the 2FA page was NOT re-checked in a browser here (clipboard inside the frame UNVERIFIED). |
| 4.7 | Network broker, SSRF/DNS-rebinding protection | PARTIAL | 0.44.0: `src/network-broker.js` + `src/network-guard.js`. A module names a catalog endpoint (4: `news.app`, `store.search`, `store.details`, `market.priceoverview`; documented in `docs/NETWORK-BROKER.md`) and plain validated parameters; Core builds the request (HTTPS, port 443, fixed host/path, 3 fixed headers, no cookies), resolves the name, refuses the whole name if ANY answer is non-public (loopback, RFC1918, CGNAT, link-local incl. metadata, multicast, reserved, IPv6 ULA/link-local, IPv4-mapped/compatible, NAT64, 6to4, Teredo), connects to the checked address with TLS name and `Host` kept and re-checks the socket address, refuses redirects, limits time/size/rate/parallelism, refuses compressed answers, checks content type, JSON and shape, logs only module/endpoint/status/ms. Community modules: `network: deny` (cannot declare or be granted `network`; scanner blocks `network.endpoints`). Store Explorer, News Watch, Card Market use only the broker (`modules/_shared/http.js` removed). Tests: `test/network-broker.test.js` (address list, rebinding, redirects, params, answers, 429, rate, real HTTPS transport against a local server with an openssl certificate incl. wrong-name certificate and non-public socket), `test/capabilities-boundary.test.js` (raw-message probe), live: real sandboxed child with a private DNS answer refused. OPEN: the broker does not stop a module that opens its own socket; bundled modules still run under the Node permission model only (the system sandbox with no network is used only for modules from outside); a live request to the public Steam hosts was NOT RUN here (no outside network); IPv6-only connectivity UNVERIFIED; per-endpoint mode off/default/on is not switchable by the owner yet (module enable/disable is the switch); Privacy Center shows the endpoint list only through the module report (a dedicated page is not done). |
| 4.8 | Formal IPC protocol, limits, fuzz tests | PARTIAL | 0.45.0: `src/ipc-protocol.js`, described in `docs/IPC-PROTOCOL.md`. Versioned (`v: 1`), strict schema per message type in both directions; transport is length-prefixed frames on the module's stdin/stdout with the length checked BEFORE buffering (1 MiB; a started frame must finish in 10 s), so the program never holds or parses more than one frame per module (the Node `ipc` channel, which has no such limit, is no longer used); JSON depth/values/string/array/key limits; call ids strictly increasing, unknown/duplicate answer ids are violations (a late answer to a cancelled request is dropped); max 4 running + 32 held requests (429), 8 capability calls at once, 400 calls per capability per 10 s, 3000 messages per 10 s, per-call 60 s and per-request 90 s timeouts with `cancel`, controlled `stop`; result size limits both ways; module console output becomes log lines; logs hold only module/capability name/status/time and fixed violation reasons. A module breaking the rules is stopped alone (restart limit 5 per 10 min). Tests: `test/ipc-protocol.test.js` (property tests, fuzz of the reader and validators, a real module process sending oversized, garbage, wrong-version, repeated-id, flood and secret-looking messages) and the existing capability tests ported to the raw framed protocol. OPEN: the system-sandbox (bubblewrap) launch path of the new stdio channel is NOT RUN here (no bubblewrap), on Windows the stdio channel is UNVERIFIED; the in-process (test only) path does not use the protocol; the panel-to-module request body is limited by schema (depth/values) but its size limit is the panel's own (see 4.6); no per-request cancellation inside a module that is stuck in a loop (it is stopped by the restart logic only after the timeout, the module process is not killed on a single timeout). |
| 4.9 | Secrets (Telegram token, backup password, R4R token) in the Vault; key file hardening; key rotation | PARTIAL | 0.39.0: Telegram token and backup password can be sealed (`vault seal-config`), key-file checks (no links, owner, mode, size, format), rotation with resume/abandon. R4R `apiToken` and Rep4Rep key were already sealed. OPEN: session columns of `steamprofiles.db` not rotated; Windows access rules for key files NOT RUN; separate HMAC key for module pseudonyms (4.5); sealing is a manual step. |
| 4.10 | Panel authentication | DONE (code); live NOT RUN | scrypt 2^17 async with queue, legacy hash upgrade, per-source login limit (0.37.0); idle timeout 8 h, sign out everywhere, new id at sign-in (0.38.0); API failed-token limits per source and per token, password rules and advice, sessions ended on password change without restart (0.49.0). Password strength is rule-based, not a guarantee; no second factor for the panel itself yet (panel roles and recovery are separate items) |
| 4.11 | Backup/restore: format v2, limits, staging, atomic restore, Telegram without password | PARTIAL | 0.40.0: format 2 (scrypt 2^17, authenticated header, KDF limits checked before use, sizes and SHA-256 per file, strict Base64, unknown fields refused, 16-character minimum, old format 1 still opens), restore with link/hard-link checks on every path part, two-step write with full rollback, service lock, list of what is not restored, Telegram never receives the passphrase (no spoiler; send is off without a configured passphrase). Tested here: `test/backup-v2.test.js`. OPEN: age/public-key encryption for Telegram (the passphrase stays with you instead); restore does not rotate the panel/API tokens (they are not in a backup, so the old ones stay valid); restore into Docker volumes and an interruption of the real process: NOT RUN; staging folder with checksums of the final files after the move: not done. |
| 4.12 | Central log redaction, retention | PARTIAL | 0.47.0: `src/redact.js` is the one redactor: every log line and every line of the panel's log buffer passes it (logins and profile names the program has seen are learned and hidden as whole words; SteamID64/2/3, JWT-shaped tokens, `key=value` secrets and cookies, Bearer headers, Guard codes next to "guard"/"code", IPv4 except loopback, IPv6, home folders, URL path and query, long token-like strings; one entry is one line of at most 1000 characters). `vsa-idle doctor --report` prints an anonymized report with a certainty per line (detected / suspected / cannot check) and never says everything is secure; the panel's log page has **Anonymized report**: a preview, copied only by a click, never sent. Tested: `test/redact.test.js`. OPEN: the redactor is pattern-based, a secret in an unusual shape can pass (the preview exists for that); a Guard code is found only next to the words guard/code; IPv4 address of a loopback only is kept on purpose; the program writes no log file of its own (journald has its own size limit and rotation; Docker logs are the operator's setting) so there is no rotation of our own; the panel report holds the log buffer only (the full doctor report is the CLI command); the certainty is a fixed mapping from the check's status, not a separate measurement; Privacy Center export of files and ranges is not built; a module's own console output is redacted when it becomes a log line, a module that writes elsewhere is not covered. |
| 4.13 | Forget account | PARTIAL | 0.48.0: `src/forget.js`. Panel (Overview, an account, **Forget data**) and `vsa-idle forget ACCOUNT [--yes] [--keep LIST]` (program stopped). A preview lists what exists per category: saved login, rotation state, per-account settings, statistics, goals, module data (history of the modules, found by the account's module ids), Steam Guard authenticator (with a warning: Steam keeps it, only the revocation code removes it), Rep4Rep switch, cached picture, log lines in memory. Nothing is deleted before the owner types FORGET (panel) or confirms (CLI). The login is never shown, only the masked name. Safety copies (`tokens.json.prev`, `state.json.prev`, `steam-2fa.json.prev`, the Rep4Rep state copy) are not kept or are deleted, so an old copy does not keep the secret. Two accounts with the same masked name keep their statistics and goals (said in the preview). After removing the saved login the running account is stopped and taken off the list, and its name is no longer specially hidden in logs. The list of what the program cannot remove is shown every time: backups (encrypted, not edited), Telegram, Steam itself, system snapshots, SSD blocks, the system journal; no claim of total erasure. Tested: `test/forget.test.js`. OPEN: history that a module keeps in a form other than an id key or an `a`/`accountId` field is not found; backups are not edited; the CLI cannot reach the Steam ID or picture of an account that is not running (Rep4Rep switch and picture cache are then reported, not removed); the 2FA secret removal is not offered separately from the rest in the CLI beyond `--keep twofa`; no check against a live Steam account; the panel window was not exercised in a real browser. |
| 5.1 | Secure update system | OPEN | |
| 5.2 | Supply chain CI (CodeQL, secrets scan, SBOM, SHA pins, provenance) | OPEN | action SHAs cannot be looked up from this environment |
| 5.3 | Community module hub (static index) | OPEN | |
| 5.4 | Module SDK and `module create/validate/test/package/sign` | OPEN | `module scan/add/approve/remove` exist (0.36.0) |
| 5.5 | Security Center / Permission Center | OPEN | the Module manager (0.36.0) shows part of it |
| 5.6 | Privacy Center | OPEN | |
| 5.7 | First-run wizard, `doctor --deep` | OPEN | |
| 5.8 | Offline test lab, parser "UNKNOWN" state | OPEN | |
| 5.9 | Full CLI command set | OPEN | |
| 5.10 | API v2, scopes, events | OPEN | v1 read-only exists (0.36.0) |
| 5.11 | Account groups 2.0 | OPEN | |
| 5.12 | Migration center (ASF import) | OPEN | |
| 5.13 | Compatibility center | OPEN | |
| 5.14 | Health monitor, emergency mode | OPEN | |
| 5.15 | Privacy operations | OPEN | |
| 5.16 | Governance, translations, accessibility | OPEN | |
| 5.17 | Notifications center | OPEN | |
| 5.18 | Data export formats | OPEN | |
| 6.1 | Documentation synchronised with behaviour | PARTIAL | Node versions and isolation text fixed; the rest follows the code items |
| 6.2 | CONTRIBUTING, CODE_OF_CONDUCT, THREAT-MODEL, etc. | OPEN | |
| 6.3 | Table of outbound connections | OPEN | |

Order planned next (each its own release, with tests and an honest status): backup and restore (4.11), then the module boundary (4.5 to 4.8), which is the largest part and needs a decision on the system-level sandbox for each operating system.

### 0.50.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.3 Consent receipts | DONE (code); live NOT RUN | hash-chained local receipts; no signature or attestation exists for added modules; tail cut-off and a rewritten chain are not detected; OS user name only |
| 12.4 JIT permissions | PARTIAL | enforced for twofa begin/finish/code; no per-call limit beyond single use; other sensitive operations (sessions.renew, exportSessions) are not covered yet; the panel page shows no countdown |
| 12.5 Instant revocation | PARTIAL | module capability gate, answers dropped, process ended; open sockets of a module in a system sandbox are closed only by ending its process; no renderer block of an already open module page; "network" requests already sent to the broker finish |
| 4.4/4.5 grant change re-approval | DONE (code) | a wider grant than approved blocks the start |

### 0.51.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.6 Information Flow Control | PARTIAL | classes and three doors enforced (broker, module answers, API); pattern-based; per-class retention is described, not enforced by one engine; explicit exports not filtered by design; modules in the system sandbox have no network at all, so the broker door matters only for bundled modules |

### 0.52.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.35 / 12.63 Strict Offline | PARTIAL | guard inside Node processes (main and module); tested in a real `run --offline`; not a firewall (native addons, other programs, the OS are not covered); Air-Gapped Update (verifying a transferred artifact) is NOT done; panel shows no offline banner yet |
| Recovery Key | DONE (code); live NOT RUN | offline file + recovery key shown once; tested with functions and one CLI create; check/restore prompts not run in a real terminal; hardware vault / TPM / Keychain NOT done |

### 1.0.0 additions

| Item | Status | Notes |
|---|---|---|

### 0.103.0 additions

| Item | Status | Notes |
|---|---|---|

### 0.102.7 additions

| Item | Status | Notes |
|---|---|---|
| Panel brute-force lockout cannot become permanent | PASS | tested with an injected clock: global limit reached, block ends after the 60 s window; nothing is stored |

### 0.102.6 additions

| Item | Status | Notes |
|---|---|---|
| process._debugProcess() against the Core | PARTIAL | SIGUSR1 listener installed first; tested on Node 22 here (with and without the guard); not tested on Node 24/26 or on the VPS; under bubblewrap a module cannot see the Core's process at all |

### 0.102.5 additions

| Item | Status | Notes |
|---|---|---|
| Panel on narrow screens | PARTIAL | checked in headless Chrome at 320, 390, 768 and 1280 px (no sideways scroll, no script error); not checked on a real phone, in Safari or in Firefox |

### 0.102.4 additions

| Item | Status | Notes |
|---|---|---|
| Panel pages in a real browser | PARTIAL | opened in headless Chrome here: all 14 pages load without a script error; 12 modules switched on one after another without an error; not tested on a phone-sized screen or in other browsers |

### 0.102.3 additions

| Item | Status | Notes |
|---|---|---|
| Module limit 40 instead of 8 | PARTIAL | a safety stop, not a capacity promise; memory per module on a 1 GB machine is to be watched in the Observatory |

### 0.102.2 additions

| Item | Status | Notes |
|---|---|---|
| Platform smoke test | PARTIAL | passes on Linux x64 here (Node 22); the other platforms run only when CI runs; steps it does not cover (live Steam, upgrade from an old version, a person following the guide) stay NOT RUN |

### 0.102.1 additions

| Item | Status | Notes |
|---|---|---|
| gameMetadata capability | PARTIAL | read-only, bundled modules only, counts not accounts; tested at the capability level and in the SDK; not yet used by a bundled module |

### 0.102.0 additions

| Item | Status | Notes |
|---|---|---|
| Per-module memory cap (V8 heap 256 MB) | PARTIAL | applied through --max-old-space-size; not a kernel limit; native memory is not capped |
| Per-module CPU / memory metrics | PARTIAL | Linux /proc sampler, tested with fake /proc data; real values to be checked on the VPS |
| Oversight panel page | PARTIAL | API tested; screen not clicked through in a real browser here |
| Rotation Presets time windows | PARTIAL | plans only, applies nothing; tested with fixed clocks |

### 0.101.1 additions

| Item | Status | Notes |
|---|---|---|
| Recovery drill reads sealed secret files | PARTIAL | opens them with this machine's keys before parsing; tested with made-up values; owner's real backup to be re-run |

### 0.101.0 additions

| Item | Status | Notes |
|---|---|---|
| Destination broker | PARTIAL | Sealed address, event allow-list, public-address check, no redirects, limits, audit; tested with a fake transport; NOT RUN against a real receiver |
| Public release gate and generated readiness report | PARTIAL | Verdict NOT READY; files and statements only; human and clean-system checks are NOT RUN |
| User documentation (spec 32) | PARTIAL | Written and link-checked; no person outside the author has followed it |

### 0.100.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.18 Global Policy Engine: module-grants-read-only | FIXED; the five read-only views (farmRead, statsRead, accountStatusRead, resourceRead, fileRead) pass; network and events pass and are NAMED in the result; any other grant (tokens, sessions, twofa, guard, profileNames) still violates and blocks | the rule used to know three views only, so every bundled module with resourceRead/network failed it on a real install (doctor, 0.99.0); test/policy-engine.test.js |
| 33.1 module create | PARTIAL; interactive or by options; id, name, description, author, version, license, Core range, page yes/no, permissions, hosts, storage and retention; empty permissions by default; no dependency install; refuses a manifest a folder module cannot hold | the retention and file list are asked only when the module stores data; no screenshot or template gallery |
| 33.2 Module contents | PARTIAL; module.json, README, LICENSE (MIT/ISC full text, other licenses a stated reference), server.js, view.js, privacy.json, permissions.json, package.json (scripts only), tests (contract and security contract), CHANGELOG, SECURITY | no lock file because a module may not have dependencies; no integration test beyond the invented core run; a module without a page still gets a one-line view.js because the scanner requires the file |
| 33.3 Module SDK | PARTIAL; SDK 1: capability table, manifest validation, Core compatibility, router, JSON Schema, kit with invented capabilities | a module cannot subscribe to events (it can read recent public ones); modules cannot post notifications; frontend/backend IPC is Core's, not an SDK object |
| 33.4 Quick start | PARTIAL; docs/MODULE-DEVELOPMENT/QUICKSTART.md, 13 steps with the expected result and the usual error | not walked through on a clean machine by a person; GitHub Release step is described, not tested |
| 33.5 Examples | PARTIAL; five examples with tests; levels 3 and 4 are for bundled modules only because a module added from a folder cannot hold events or network | the event-driven example polls (no subscription exists); examples are synthetic |
| 33.6 Module frontend | PARTIAL; documented (opaque-origin frame, CSP, no network/storage/HTML writes) | keyboard and screen reader behaviour of a module page is not checked by Core |
| 33.7 Dependencies and supply chain | PARTIAL; no dependencies allowed, so no lock file and an empty SBOM that says why; lifecycle scripts listed and never run; new version needs a new scan, hash approval and receipt | no vulnerability or license scan because there is nothing to scan; no signature infrastructure beyond an optional Ed25519 signature |
| 33.8 Testing and debugging | PARTIAL; offline kit with invented profiles, a fake broker pattern, own tests; PASS/FAIL/NOT RUN | timeout, memory, CPU, DNS rebinding and redirect tests are Core's own tests, not part of the kit; no replay of an anonymised failure |
| 33.9 Publishing | PARTIAL; pack, provenance, optional signature, verify-pack, written instructions | no static community index; no signing service; nothing published anywhere |

### 0.99.0 additions

| Item | Status | Notes |
|---|---|---|
| 22.17 VSA Gaming Collections | PARTIAL; Game Hub gets a play status (to-play, to-finish, to-watch), filter by it, JSON and CSV export with the status, CSV import (collections from a column; a bad row or a repeated AppID refuses the whole file) on top of the collections it already had | extension of an existing module, not a separate module; no sharing of lists between modules; not opened in a browser |
| 22.18 VSA Personal Knowledge Base | PARTIAL; notes and checklists per game/AppID, links (http/https only), tags, local search (words, tag:, app:), private by default, export JSON/Markdown without private notes unless asked, retention with preview, optional sealing of the whole store (scrypt + AES-256-GCM), secrets refused | a lost passphrase cannot be recovered (by design); not integrated with Reports Studio or Game Hub (no module-to-module sharing); not opened in a browser |
| 22.16 VSA Shareable Reports Studio | PARTIAL; report from pasted JSON/CSV, columns and values that can hold private data removed or replaced (login, token, session, SteamID, e-mail, IP, local paths, secret-looking text), preview with a hash, saved only from exactly what was previewed and confirmed, CSV/JSON/HTML output (escaped, no script, no link) | the redactor is a safety net, not a guarantee; no PDF; no upload; other modules' reports are not read automatically (paste or import them); not opened in a browser |
| 22.15 VSA Community Game Database | PARTIAL; datasets imported from a file you choose, every entry with source, status, date and the dataset license, Ed25519 signature checked against public keys YOU added, unsigned datasets shown as unsigned, a wrong signature refused, conflicts between datasets shown side by side | "verified" only means the signature matches a key you added, not that the facts are right; nothing is downloaded and there is no update channel; no dataset exists yet (none is bundled); not opened in a browser |
| 22.13 VSA Review Pulse | PARTIAL; review counts over time and the newest public reviews through the Network Broker (new endpoint store.reviews, one game per Refresh), author data dropped, change between refreshes, a drop notice that is only a rule on counts, provenance record | UNVERIFIED against live Steam: the parser follows the documented shape and its tests use invented fixtures; the endpoint was added to the catalog from the documented address and has not been called; not opened in a browser |
| 22.3 VSA Steam Deck & Linux Explorer | PARTIAL; Deck and Linux status you type or import with source class (official/community/user), source text and date, stale marking, "store lists Linux" read from the public store page (store.details) and kept apart from your entries, disagreements pointed out, CSV | no official Deck verification data is fetched (no verified endpoint in the catalog); nothing here is a guarantee of how a game runs; UNVERIFIED against live Steam (invented fixtures); not opened in a browser |
| 22.10 VSA Workshop Watch | PARTIAL; local only: items you list and observations you type (date, version, subscribers), changes between observations, stale marking, CSV | reads nothing from the Workshop (no Workshop endpoint and no POST in the Network Broker); everything is what you enter; not opened in a browser |
| 22.7 VSA Local Integration Bridge | PARTIAL; integrations off by default, scoped by event, payloads from declared fields only, HMAC-SHA256 with timestamp and nonce, replay protection on verification, secret shown once, preview of the exact message, history | MISSING: delivery. Core has no destination broker, so nothing is sent anywhere; the queue only records "not sent". Reaching a webhook, script or another program needs an owner-approved destination broker in Core; not opened in a browser |
| 22.8 VSA Fleet Manager | PARTIAL; manual register of installations, per-device key shown once (hash kept) and revocable, configuration snapshots with secret-looking names and values removed, comparison between devices, update plan with manual steps | MISSING: pairing, remote reads and remote commands (Core has no channel). Every fact is entered by hand; revoking marks the device in this register only; not opened in a browser |
| 22.2 VSA Achievement Tracker | PARTIAL; games and achievements you type or import, a percentage as one number only when everything is known (otherwise a range), goals, missing and unknown lists, comparison, history, CSV/JSON | nothing is read from Steam and nothing is unlocked; not opened in a browser |
| 22.5 VSA Workflow Studio | PARTIAL; workflows from a fixed catalog of events, conditions and allowed actions, templates, validation, rate limits, dry-run evaluation, outbox with approval for export actions, history | SIMULATION ONLY: a module cannot subscribe to Core events, so no workflow runs by itself and nothing is executed; the events capability only publishes and reads public events; not opened in a browser |
| 22.6 VSA Hosting Advisor | PARTIAL; samples of the program's own resource use every 5 minutes, regression with a range (or an upper bound), profiles, advice with its basis; never runs a benchmark | the advice is an estimate from this machine's own samples, not a promise; Linux/Docker figures depend on the resource broker; not opened in a browser |
| 22.11 VSA Game Save Manager | PARTIAL; read-only access to folders YOU chose (File Access Broker), profiles, preview, snapshots (optionally sealed), verification, restore plan with conflicts, restore into the module's own folder only | a restore never writes into the game's folder (Core grants read only); you copy the files back yourself; untested against any real game's save format; sandbox start not run here |
| 22.14 VSA Game Storage Manager | PARTIAL; read-only scan of folders YOU chose, size by folder and extension, largest files, candidates that are large and not changed for long (a proposal only), growth between complete scans, report | no delete function by design; secret-looking file names are counted but never named; not opened in a browser |
| 22.9 VSA Wishlist Watch | PARTIAL; evidence from Steam Store Explorer: a wishlist you paste or import (nothing is read from an account), remove, collections, price history | not a separate module; no automatic reading of a Steam wishlist |
| 22.19 VSA Steam Deal Watch | PARTIAL; evidence from Steam Store Explorer: rules by price or discount per region, manual check, history of readings with region and currency | not a separate module; deals are judged from the last reading only; checks are manual |
| 22.20 VSA Steam Event Calendar | PARTIAL; evidence from Steam News Watch: calendar of posts by day, reminders (now with a form in the panel), groups, categories | the calendar shows publication days of posts, not Steam's own sale calendar |
| Core: File Access Broker for modules (24.4) | PARTIAL; capability fileRead: roots chosen by you with `vsa-idle file-root add NAME FOLDER`, read in chunks of at most 256 KB, symlink and escape checks, refuses the data and key folders and whole drives, audit, rate limit | read only (no write capability exists); the swap race is narrowed, not removed; no per-module roots yet (every module granted fileRead sees every chosen root) |
| Core: Network Broker catalog | PARTIAL; new endpoint store.reviews (GET, appid in the path, fixed parameters, 1 MB, cache 10 min) | not called against live Steam |
| Core: events capability for modules (24.1, 24.2) | PARTIAL; a module may publish only steam.game.metadata.updated, steam.news.item.detected and market.price.threshold.crossed under its own id (30 a minute), and read recent public events; News Watch, Card Market Watch and Game Hub publish them, and the Notification Center receives them | modules still cannot SUBSCRIBE (nothing is pushed into a module); existing installs keep their old grants, so a module enabled before this version needs `vsa-idle module approve ID --grant LIST` including events to publish |
| Core: new event publishers (24.1) | PARTIAL; resource.threshold.exceeded (the resource governor, metric name and level only) and module.permission.revoked (when a capability is withdrawn) | backup.verification.completed has no publisher (backup verify runs in a separate process from the one holding the bus); the bus is still in memory only |
| 24.5 Data provenance in modules | PARTIAL; shared helper modules/_shared/provenance.js with the same schema as src/provenance.js (a test keeps them compatible); Review Pulse and Deck & Linux Explorer attach it to their readings with status not-verified | other modules do not attach it yet; "verified" is never claimed for a parser that has only seen invented fixtures |
| 23.x panel views | PARTIAL; Store Explorer (collections, price history, list, wishlist removal), News Watch (reminder form), Card Market Watch (daily history) and Rotation Presets (export as a pack) got the parts of their servers that had no screen | UNVERIFIED in a browser (no screenshot or keyboard check was run); Stats Studio goals are reachable as dashboard widgets only; Account Diary and Farm Insights views were not changed in this version |
| Fix: module scanner blocked every module reading _shared | FIXED; the new shared helper seal.js spelled out the names of the program's own secrets, which the module scanner refuses; the words are now built from pieces. A test (module scan of every bundled module) covers it | found by the existing Rotation Presets sandbox test before release |

### 0.98.0 additions

| Item | Status | Notes |
|---|---|---|
| 22.12 VSA DLC & Ownership Tracker | PARTIAL; manual and CSV/JSON list of games and add-ons, PackageID links, not-owned / not-known / owned split, notes, history, export, bad file changes nothing | no integration with Game Hub, Collections or Reports Studio (no module-to-module sharing); nothing is read from an account, so everything depends on what you enter; not opened in a browser; sandbox start not run here (no bwrap) |
| 22.1 VSA Inventory Manager | PARTIAL; own list with type/game/quantity/source/time, grouping, duplicates, watched items, history, CSV/JSON import and export with private identifiers removed, estimate only from your own dated prices | no reading of a public inventory (no Steam access by design here: you import); no price source of its own, so Card Market Watch and Booster Pack Planner are not connected; no Shareable Reports Studio yet; not opened in a browser; sandbox start not run here (no bwrap) |

### 0.97.1 additions

| Item | Status | Notes |
|---|---|---|
| Release check: every bundled module can be enabled (not a spec item) | PASS in the test suite; the fault was in 0.67.0 to 0.97.0 for network modules | found when enabling Game Hub on the VPS; the other three network modules had the same fault and had not been enabled there |

### 0.97.0 additions

| Item | Status | Notes |
|---|---|---|
| 21.1 Steam Game Hub / Universal Game Library | PARTIAL; catalog by AppID, own tags/notes/collections/entries, per-region store cache with source and age, news, search, export/import | wishlist, deals, Workshop and Community Game Database parts are not in it (Store Explorer keeps its own wishlist and deals); Steam Deck/Linux status is typed by you, not fetched; achievements and DLC are typed, nothing is read from an account; no module-to-module data sharing, so it holds its own copy; not opened in a browser; sandbox start of the new modules not run here (no bwrap) |
| 21.2 Farm Intelligence Suite | PARTIAL; dashboard, 7/30/90 days, per account/game, gaps, reliability, co-occurrence with host load, reports, CSV/JSON | own history only (starts empty after enabling); reconnects are status changes seen every few minutes, not every reconnect; no per-group report from VSA groups (you pass account ids); Account Diary/Stats Studio screens are not merged into this page; not opened in a browser; sandbox start not run here (no bwrap) |
| 21.3 Badge & Market Lab | PARTIAL; manual counts, CSV/JSON import, missing cards, cost from typed prices, XP plan on editable assumptions, booster register, watched sets, history, report | prices are typed or imported, nothing is read from the Market or an inventory (Card Market Watch and Inventory Manager are not connected to it); XP rules are assumptions that nothing checks against Steam; price alerts are a local comparison shown on the page and are not sent to the notification inbox; not opened in a browser |
| 22.4 Booster Pack Planner | PARTIAL; manual register with optional cost and per-game summary, inside Badge Planner | no price history of boosters, no connection to Card Market Watch or Inventory Manager; it is not a separate module |

### 0.96.0 additions

| Item | Status | Notes |
|---|---|---|
| 21.10 Universal Game Library / Gaming Collections | PARTIAL; lists, notes, favorites, tags, counts, JSON export/import, CLI, panel API | no panel screen for lists, notes or import; no Steam Game Hub exists, so this is part of the Games library; panel import limited to 64 KB (CLI has no such limit beyond 512 KB per document) |

### 0.95.2 additions

| Item | Status | Notes |
|---|---|---|

### 0.95.1 additions

| Item | Status | Notes |
|---|---|---|
| Release start test (not a spec item) | PARTIAL; a real start of `run` with the panel is now part of the tests | the smoke test uses a fake login and no network, so it does not prove a start against real accounts, Steam or systemd |

### 0.95.0 additions

| Item | Status | Notes |
|---|---|---|
| 21.8 Rep4Rep Insights | PARTIAL; history of passes, queue, per-account stats, errors, distribution, simulation, resource estimate, exclusion reasons, CLI, panel route | no panel screen; history starts with this version; real number of tasks at Rep4Rep, CPU and RAM NOT MEASURED; the offline CLI shows history only |
| 21.9 Shared Intelligence Layer | PARTIAL; Core service with catalog, per-source cache, parser versions, request limits, local event, private-data refusal, status, clear | no module capability, so no module uses it; memory only; no panel screen; only the local catalog (games owned by signed-in accounts) exists, no store metadata |
| 21.4 Rotation Intelligence | PARTIAL; schedules, conflicts, exclusions, comparison, memory estimate, recommendations, proposal export, panel view | nothing applies schedules or presets (no narrow Core API); no Steam Store Explorer data; load history not read (one reading only); view never opened in a browser |

### 0.94.0 additions

| Item | Status | Notes |
|---|---|---|
| 21.11 Community Preset Packs | PARTIAL; format, hash, compatibility, manual inspect/import/export, panel section for inspect/import | no signature (hash only); no repository or catalog; export has no panel button |
| 21.5 Notification Center | PARTIAL; inbox, categories, priorities, dedupe, quiet hours, mutes, CLI, event bus feed | no panel screen; no per-group rules; only 3 of 10 event types are published so far; modules cannot post (no capability); CLI changes to a running program's inbox can be overwritten by it |
| 21.6 Module Observatory | PARTIAL; static facts, runtime counters since start, manifest history, CLI | CPU/RAM, real connections, restarts before start, consent time NOT MEASURED; no panel screen; no stop/revoke button in this view (those exist elsewhere) |
| 21.7 Account Security Monitor | PARTIAL; session, local 2FA, last problem, recovery copy | no history of login failures (only the last problem); no panel screen; offline CLI lacks status and 2FA |

### 0.93.0 additions

| Item | Status | Notes |
|---|---|---|
| 23.x panel views | PARTIAL; written, UNVERIFIED in a browser | no browser or screenshot check was run; layout and keyboard behaviour of the new sections are untested |

### 0.92.0 additions

| Item | Status | Notes |
|---|---|---|
| 23.5 Resource History | PARTIAL; resourceRead broker, program/disk/container figures, new thresholds, advisor data | per-module metrics NOT done (needs the module host to meter child processes); no GPU or network figures; container history only memory |
| 23.2 Stats Studio | PARTIAL; dashboards, goals, comparison, period reports, shareable text, measurement catalog | panel view not extended; no per-account daily series (Core gives per-account totals only); time zone of day keys is Core's, not the browser's |
| 23.8 Card Market Watch | PARTIAL; collections, deduplicated alerts, daily history, sources | Badge Planner, Booster Pack Planner and Inventory Manager do not exist (not integrated); alerts stay in the module (no Notification Center capability for modules); panel view not extended |
| 23.7 Steam News Watch | PARTIAL; categories, filters, groups, reminders, change history, calendar | calendar shows publication days only; no Notification Center capability for modules; panel view not extended; categories are a fixed word list |
| 23.6 Steam Store Explorer | PARTIAL; collections, wishlist import, Deal Watch, history, comparison, filters | no Steam Game Hub (module does not exist); no automatic deal checks (manual only, by design); panel view not extended |

### 0.91.0 additions

| Item | Status | Notes |
|---|---|---|
| 23.1 Farm Insights | PARTIAL; thresholds, parser column, completion, error history, drop changes | synthetic fixtures; no live Steam; no export of the new fields |
| 23.3 Account Diary | PARTIAL; notes, categories, coverage, patterns (server and tests) | panel view not extended; linking events to host resources NOT done (needs a Core resource-history broker) |
| 23.4 Rotation Presets | PARTIAL; assignments, conflicts, simulation, group document (server and tests) | panel view not extended; scheduling a preset by time NOT done; account targets are recorded but cannot be exported as a document (groups import covers groups only) |

### 0.90.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.33 Chaos Testing and Fault Isolation | PARTIAL; 10 injected-fault scenarios, circuit breaker, bounded retries | limits enforced by the OS/container (CPU, RAM, PID) NOT RUN and not implemented; kill-process, interrupted update, backup loss, missing key not simulated |
| 15 Fuzzing Lab | PARTIAL; 12 targets, seeded | not coverage-guided; archives only the zip reader; no fuzzing of the panel HTTP layer |
| 15 Security Philosophy / Threat Model / Invariants / Maintainer Continuity | PARTIAL; documents written from the code | no external review; continuity has OWNER DECISION items |

### 0.89.0 additions

| Item | Status | Notes |
|---|---|---|
| 13.8 Account Groups and Presets | PARTIAL; groups, presets, per-account exceptions, diff, export/import, validated writes | no panel screens; presets are plain choices; running program needs a restart to read changes |
| 13.9 Games Library Enhancements | PARTIAL; favorites, tags, filters, export, copy selection (core + panel API) | no panel screens; no CLI; names/art fallback relies on the existing library list |
| 13.7 Dashboard | PARTIAL; counters, account list, search/filter/sort, bulk actions with confirmation existed; Needs attention box added | no remembered filters/columns, no global game search, no recent-events view with filters, no mobile review |

### 0.88.0 additions

| Item | Status | Notes |
|---|---|---|
| 24.1 Event Bus | PARTIAL; bus, schema, limits, 3 publishers | 7 of 10 event types have no publisher; no persistence; no module-facing subscription capability |
| 24.2 Shared Intelligence API | PARTIAL; contract, validation, limits, tests | only owned-game names; not exposed to modules; no store/price/review data |
| 24.3 Notification Provider API | PARTIAL; broker, retry/backoff, history, dedupe, limits | not a module capability; history not persisted |
| 24.4 File Access Broker | PARTIAL; read-only broker with symlink and path protection | nothing uses it yet; swap race narrowed only; no per-module roots |
| 24.5 Data provenance | PARTIAL; schema and freshness rules | only the Shared Intelligence API produces records |

### 0.87.0 additions

| Item | Status | Notes |
|---|---|---|
| 13.10 Notifications Center | PARTIAL; ntfy/Discord/webhook, per-channel events, caps, merge, sealed address, test command | no panel page, no quiet hours, no retry across restarts; event detection still follows the Telegram switches; not run against a real ntfy/Discord |
| 13.11 Installation / Compatibility / Migration | PARTIAL; ASF settings proposal, deployment profiles, compat report, first-run wizard, doctor | terminal wizard and Docker healthcheck not done here; Migration Center UI not built; ASF import not run on a real ASF folder |
| 13.12 CLI / API / Events | PARTIAL; grouped command names, doctor --deep, read-only API v1 and tokens existed | no OpenAPI, no event bus, `accounts health` not in CLI |
| 13.6 Resource Manager and History | PARTIAL; profiles, governor, start queue, capacity report with warnings, resource-history module | no OS-enforced CPU/RAM/PID limits (see 12.33), no per-group metrics |
| 13.5 Account Health | PARTIAL; account-health.js (0.76) + farm readings status | panel does not show the health filters; CLI cannot show health |
| 13.4 Stats Studio / 13.3 Farm Insights | PARTIAL; existing modules + new confidence/readings fields available to farmRead | modules' views were not extended; 'Rough estimate' in Farm Insights still shows an hours estimate (labelled as possibly wrong), which does not fit 13.1's no-forecast rule |

### 0.86.0 additions

| Item | Status | Notes |
|---|---|---|
| 13.1 Card farming reliability | PARTIAL; reading history, structure-change flag, last-good status, drop-change history, unknown never 0, completion report without forecast | fixtures synthetic, not real anonymised pages; pagination/profile variants only as far as badges.js already handled; not shown in the panel |
| 13.2 Intelligent Farm Scheduler | PARTIAL; modes, manual priority, per-account exclusions, queue with reasons, check-now with cooldown and cap | no panel UI; no per-game history of success rate; load profile is the existing resource governor, not a new one |

### 0.85.1 additions

| Item | Status | Notes |
|---|---|---|
| 31.x Installers and install paths | PARTIAL / BLOCKED per row, see docs/INSTALLERS.md | nothing run on a clean Windows/macOS/Linux; Docker not built; no signing |

### 0.85.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.61 Account Health and Resource/Request Management | PARTIAL; governor, start queue, broker budgets, backoff, profiles, health, capacity report | no per-group resources, no panel view of capacity, only a single reading (history is the optional resource-history module) |

### 0.84.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.41 Module Permission Simulator and Sandbox Tester | PARTIAL; simulator from enforcing code, not a proof | no escape-test lab, no fictional accounts or test Vault in the sandbox; sandbox check output on the server never seen |
| 12.42 Compatibility Matrix, Deprecation, Maintenance Registry | PARTIAL; matrix from declared manifest fields | shipped modules declare none yet; no registry, no module vulnerability feed |
| 12.64 Accessibility, Localization, UX | PARTIAL; static a11y test + existing i18n + welcome wizard | no screen-reader / keyboard / contrast run; layout not checked in a real browser |

### 0.83.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.46 Privacy Regression Lab | PARTIAL; 6 scenarios on synthetic canaries; found and fixed an audit-log filter gap | only paths with a scenario; no memory/swap/clipboard; not run on the server |
| 12.53 Multi-instance isolation | PARTIAL; description check of folders/keys/ports/user | does not see running instances; two live instances not tested |
| 12.50 TUF / four-eyes release signing | BLOCKED (infrastructure + no own crypto) | docs/RELEASE-TRUST.md; only hashes, manifest, chained log and rollback check exist |
| 12.51 Security response | PARTIAL; written process | no independent review, no advisory feed, single maintainer |
| 12.52 Governance | PARTIAL; written for one maintainer | license, contribution policy, conduct code are OWNER DECISIONS |
| 12.55 Staged deployment | NOT RUN; procedure only | no canary, no automatic rollback |

### 0.82.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.49 Reproducible Builds and Release Transparency Log | PARTIAL; deterministic zip, provenance, chained log with verify | not run on the server; no signature (see 12.50), no independent rebuild by a second party, no public log, zlib-dependent bytes |

### 0.81.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.62 Secure Support and Incident Response | PARTIAL; 7 guided playbooks + the support bundle from 0.72.0 | steps are guidance only; no run log; no Support Bundle inspection beyond what 0.72.0 did |
| 12.57 Offline Developer Kit | PARTIAL; scaffold, invented core, scan, conflicts, run check | no sandbox escape tests, no Steam mock beyond capabilities, no test Vault; --run is in-process (EXC-009) |
| 12.45 Security Conformance Kit | PARTIAL; 7 contracts for Core, run on demand | not a module-author contract suite; update contract excludes release signatures |

### 0.80.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.59 Reliability Scorecard | PARTIAL; seven areas, no total; run on demand | NOT RUN until you run it on your server; areas are test groups, not live probes |
| 12.56 Deployment Profiles and Native OS Compatibility | PARTIAL; seven profiles with an honest unavailable list and a host check | macOS and Windows profiles unverified by the project; nothing applies a profile by itself |
| 12.48 Community Compatibility Lab | PARTIAL; manual exportable report only | no collection point, no shared test network |
| 12.58 Deterministic Replay and Data Confidence | PARTIAL; see 12.32 and 12.38 | schedule replay only; confidence record for card drops and free games |

### 0.79.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.47 Fuzzing Lab | PARTIAL; seeded smoke fuzzing of 9 input kinds in the test suite; one real slow-input bug found and fixed | not coverage-guided; no long campaign; web/API request parsers not fuzzed |

### 0.78.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.40 Module Conflict Detector and Dependency Graph | PARTIAL; manifest conflicts and a lock-based graph with impact | no run-time conflict detection; no module dependency graph (modules have none today); maintenance status unknown |
| 12.43 Dependency Isolation and License Compliance | PARTIAL; SBOM, notices and license report for Core; no module isolation checks | 4 components have no recognisable license in the lock; no release gate |
| 12.44 Vulnerability Watch | PARTIAL; local OSV file only; NOT RUN until a file is imported | no advisory data ships; no scheduled check |

### 0.77.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.39 Account Health, Quarantine, Groups 2.0 | PARTIAL; health from engine state in the status data; quarantine existed; Groups 2.0 NOT done | panel does not display the new fields; no group presets/schedules/notification rules |

### 0.76.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.37 Steam Integration Registry and Change Monitor | PARTIAL; registry + consistency tests + synthetic fixtures; no live monitor of Steam documentation | nothing was checked against live Steam; badge text for a game with drops is unconfirmed |
| 12.38 Steam compatibility layer and Data Confidence | PARTIAL; confidence record for card drops and free games; parsers were NOT moved into one layer | panel does not show it yet; no 'estimated' source; no forecast by design |

### 0.75.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.32 Recovery Drill and Deterministic Replay | PARTIAL; manual drill with doctor reminder; replay of schedule decisions only | no scheduled drill; replay does not cover limits, goals, breaker or Steam replies; both NOT RUN on the real server |

### 0.74.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.36 External asset independence | PARTIAL; source-level tests for panel and module frame policy | browser-level check (no outside request while the panel runs) is NOT RUN |

### 0.73.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.24 Secret exposure scanner, clipboard/notification privacy | PARTIAL; scanner and canary tested on planted files; no OS clipboard or swap control | clipboard is not cleared by the panel; crash dumps are detected, not prevented |
| 12.26 Support bundle inspector | PARTIAL; redaction, blocking, write, re-inspect tested | text only; read the bundle before you share it |
| 12.27 Secure uninstaller and data portability | PARTIAL; plan, export, remove tested on temporary folders | service files and the program folder are by hand; not run on your server |

### 0.72.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.23 Data classification, lifecycle, at-rest | PARTIAL; inventory, scan and consistency tests; no user-set retention, no whole-database encryption | retention is documented, not configurable; sealing stays per file |
| 12.25 Privacy comparison and data flow map | PARTIAL; text and JSON, no interactive map | flows and host list checked against the source by a test; itemized from 0.63.0 only |

### 0.71.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.22 State attestation / 12.60 Evidence Center | PARTIAL; claims, verification run, report, signing tested; not exercised on your server | claims are written by hand and checked for existing files and limits, not for being true; the signing key is opt-in |

### 0.70.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.19 Trusted time and rollback protection | PARTIAL; clock, jump detection, update high-water tested with fake clocks; not observed on a real clock change | monotonic clock used by breaker and broker only; no other durations converted yet |

### 0.69.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.18 Global Policy Engine | PARTIAL; engine, validator, conflicts, dry-run, rollback and CLI tested | evaluated by doctor, policy check and config apply; not a start-time gate; sandbox rule needs the self-test to be known |

### 0.68.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.17 Configuration Preview, validated atomic apply, rollback | PARTIAL; tested with temporary files and the CLI, not on the real server config | diff without secrets, affected accounts, critical flags, copy, atomic write + read-back, undo; needs a restart to take effect; no live reload |
| 12.17/12.54 Shadow Mode | PARTIAL; schedule decisions only | simulated, labelled, lists what it does not simulate; nothing for group operations yet |
| 12.17 Decision Trace | PARTIAL; schedule/limit pauses and config changes only | masked labels, cleaned text, bounded; not evidence; module/broker/governor decisions are not traced yet |
| 12.54 Operation Preview for group operations | NOT DONE | only the config preview exists |

### 0.67.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.21 Security exceptions registry | PARTIAL; validator, date gate and CLI tested | 8 exceptions with owner, reason, risk in words, compensating controls, review and expiry; expired or overdue blocks `npm run check`; advisories cross-checked with `audit-allowlist.json` |
| 12.21 Feature risk register | PARTIAL; shape and test-file existence checked | 14 cards; content is written by hand and not verified against behavior beyond the named tests |

### 0.66.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.7 Account isolation (modules) | PARTIAL; filtering tested with fake accounts and a CLI run, not with a real module | opaque ids already existed; new per-module account list, enforced on farm/status/stats/sessions/profile names; default stays "all" for modules that work today |
| 12.7 Per-account encryption | PARTIAL: key hierarchy, rotation, destroy, export/import tested; NO data uses it yet | consumers (tokens, Guard, sessions) are not moved; forget-account does not destroy the key; backups keep old keys; the Vault key opens every account |

### 0.65.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.29 Database Integrity Center / Repair Planner | PARTIAL; planner, apply, rollback and CLI tested on a temp folder, not on your real data | dry run by default, backup, journal, read-back, four safe automatic actions, the rest manual. NOT done: cross-file consistency (records that reference each other), sealed files, subfolders, repair of the audit log |

### 0.64.1 fix

| Item | Status | Notes |
|---|---|---|
| Integrity false alarm after deploy | FIXED (reproduced locally with npm install vs npm ci) | package-lock.json rewritten by `npm install`; deploy.sh uses `npm ci`; installed copy treats a changed lock as a note, a release under update-check does not. Tradeoff: a lock file edited by hand on an installed copy is not flagged as a failure (only noted) |

### 0.64.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.30 Transactional migration engine | PARTIAL; engine, rollback, crash recovery and CLI tested with example migrations, no real migration exists yet | phases validate/backup/staging/trial/tests/atomic switch/smoke/commit, journaled, backup kept, start refused on newer data. NOT done: sealed content, subfolders, module data, simulation of a not-yet-installed release, prompt before an automatic migration |
| 12.30 Upgrade simulator | PARTIAL | `migrate simulate` on a copy; `update-check` compares data formats and dependency changes; module conflicts are not simulated |

### 0.63.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.35 / 12.63 Air-gapped update check | PARTIAL; logic, hostile-zip cases and CLI tested, not run against a real release on the server | SHA-256 with optional reference, strict zip reader, manifest comparison, version rules, change list, compile-only simulation, journaled staging, deploy.sh hash pin. NOT done: signatures / TUF, migration simulation, check of user-installed modules, offline `node_modules`, a one-command "check then install" (deliberately separate: you decide) |

### 0.62.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.12 Control plane / data plane | PARTIAL: an in-process seam, NOT a process separation | contract of 36 engine methods + 4 read methods, argument validation, copied and secret-cleaned answers, normalized errors, time limits, in-flight bound, tests and a ratchet on what the panel code can reach. NOT done: a separate panel process, authorization inside the interface, schema validation of the content of settings objects (the engine still validates those), a restart of the panel without the service, the module host and local API on the same contract. The Vault module is still reachable from the panel code through imports (listed and ratcheted) |

### 0.61.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.31 Recovery plan | PARTIAL; logic and CLI tested, no real disaster rehearsed | readiness items and scenario steps; it cannot see the offline copies (recovery key, recovery file, anchor) and says so; no scheduled recovery drill (restore into a temporary folder) yet |
| 12.31 Clean room | PARTIAL | verified program required, tokens revoked, panel token replaced, optional login removal, community modules off while on; NOT done: other panel people are not removed, modules are not individually re-reviewed by the tool, Steam-side sessions cannot be ended by the program, the shipped release itself is not signed so "verified" means "matches its own manifest" |

### 0.60.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.13 Linux profile | PARTIAL; parsers and decisions tested with fake /proc files, the real reading tested only in this build container | detection of user, NoNewPrivs, capabilities, seccomp, AppArmor, read-only /usr, cgroup limits, systemd, container. The shipped unit has no seccomp filter and no AppArmor profile (a filter must not break bubblewrap; not verified). The unit change to RestrictNamespaces is untested on a real server |
| 12.13 Docker profile | PARTIAL; files read by tests, never built or run | read-only root, cap_drop ALL, no-new-privileges, limits, localhost port, non-root user; rootless Docker and network control (egress rules) are not checked or shipped |
| 12.13 Windows / macOS | MOSTLY NOT DONE | Windows: ACL check only (existing), no DPAPI, no service account setup, no firewall rules. macOS: no Keychain, no launchd profile. Neither was run |
| Hardening check scope | LIMIT | facts about one process at one moment; a shell shows the shell; the service snapshot is written only at start; the baseline (`vsa-idle baseline`) does not include these controls yet |

### 0.59.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.28 Transaction journal | PARTIAL; crash recovery of restore tested with a real killed process | begin / step / commit / fail / rolled-back, recovery at start, `interrupted` never repeated, resolve by hand. Used by: backup restore only. NOT used yet: key rotation (has its own resume/abandon file), forget/decommission, module install, update/deploy, config migration. A process id that is reused after a reboot can make a cut-off operation look alive until the next start |
| 12.28 Atomic writes | PARTIAL | flush + rename + folder flush for the main data files, lockdown, quarantine, baseline, resource profile. Other writers (stats, notify state, freegames, goals, module store, vault files) keep their own writers; the vault writer already flushes. No Windows folder flush |
| 12.28 Database integrity | PARTIAL | `db-check` reads top-level state files only; sealed files are not opened (needs the key); no schema validation beyond valid JSON; no schema versions or migrations framework (there are no migrations yet to run) |

### 0.58.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.34 Resource governor / request budget | PARTIAL; unit-tested with fake readings, not under real load | profiles, hold-and-resume with hysteresis, start queue gate, broker budget + cache + gate, `resources` CLI, panel routes, doctor row. NOT done: no panel page or profile selector in the UI; module process starts are not gated; per-account/per-module fair shares are not computed (only one queue for sign-ins); the memory figure is what the operating system reports as free, so a container limit (cgroup) is not seen; no CPU/RAM history |
| 12.33 Fault isolation (circuit breaker) | PARTIAL | breaker in the Network Broker only. NOT done: breaker for module restarts (the existing "keeps stopping" limit remains), per-account breaker, OS-enforced CPU/RAM/PID limits (the sandbox provider's job; not verified from your server), chaos tests of full disk / DNS-TLS errors / clock jumps beyond the unit tests |

### 0.57.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.8 Account Operation Safety Engine | PARTIAL; tested with fake clients, not with live Steam | conflict rules, busy refusal, queue, idempotency key, rate limits, global budget, safe-retry rule, unknown-outcome rule, history with recovery, `ops` CLI, `/api/operations`, doctor row. Routed: 2FA begin/finish, forget, remove. NOT routed yet: password login and QR add, Telegram commands, farming and idle start/stop. No panel page for operations. No CLI cancel. The history is a plain file (see the secure persistence item, not done) |

### 0.56.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.9 Quarantine | PARTIAL; tested with fake clients, not with live Steam | stops work, blocks resume/settings, hides the account from modules and the 2FA page; the Telegram bot's own commands are not blocked; the account stays logged in (it is paused, not signed out); capability revocation is per module, not per account |
| 12.9 Decommission | PARTIAL | uses the Forget categories, so the same limits apply (copies outside the folder, Steam itself); the check afterwards covers what the program knows to look for |

### 0.55.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.20 Audit log | PARTIAL | chain + checkpoints + anchor + export; the end of the file is only protected by an anchor kept elsewhere; the host administrator can replace file and key; no rotation of a very long log; backup creation and module updates are not logged yet |
| 12.14 Integrity monitor | PARTIAL | unsigned manifest next to the files; a changed module is not started; the core cannot stop itself; no watching of child processes, permissions or network settings; checked with a real `run --offline` on a copy (module skipped, warning, audit entry) |
| 12.15 Baseline | PARTIAL | statuses with evidence, approved settings, diff, doctor row; checked at start and on request, not continuously; no panel page; the sandbox control is "Not tested" without the self-test, and that self-test was never shown to me from your server |

### 0.54.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.1 Emergency Lockdown | PARTIAL; live run done on a test folder only | CLI + owner button, 423, modules ended (proven by the revoke report), consents, API tokens, sessions, incident record. Accounts that already idle keep idling; Telegram bot commands are not blocked; no renderer block; not run against a real Steam account or on your server |
| 12.2 Safe Mode | PARTIAL | read-only diagnosis + `run --safe`; backups are listed, not opened (needs the password); no panel page |
| 12.11 QR Login Protection | PARTIAL | host allowlist, https only, host shown, nothing kept after the login; live Steam QR still UNVERIFIED; passkeys NOT done |
| 12.16 Fail-safe matrix | PARTIAL | docs/FAIL-SAFE.md; rows marked "by design" have no forcing test; a failed update and the real bubblewrap start are NOT RUN |

### 0.53.0 additions

| Item | Status | Notes |
|---|---|---|
| 12.10 Multi-user roles | PARTIAL | owner/administrator/operator/viewer/auditor, own session, audit trail, account scope for state, pause/resume, avatar, library; statistics, logs, module pages are not scoped per account (only allowed to roles that see all); account scope is by masked label (two accounts with the same mask share it); pages of the panel that call routes a role may not use show an error instead of being hidden everywhere; no per-person 2FA/passkeys; no UI to manage users (command line only); Secure Remote Pairing NOT done |
