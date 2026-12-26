<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Master implementation matrix

Status of the master specification (`VSA-ULTIMATE-MASTER-SPEC-FOR-CLAUDE.md`, 4286 lines), written for 0.40.0. **This is an inventory, not a claim of completeness.** Parts I, items 4 to 6 (the hardening and the P1/P2 items) are tracked one by one in [`HARDENING-STATUS.md`](HARDENING-STATUS.md). The rows below cover every other numbered section of the specification.

States used: `IMPLEMENTED, NOT VERIFIED AGAINST THIS SPEC` (the feature exists and has tests, but nobody compared it with the acceptance criteria of the section), `PARTIAL`, `MISSING` (nothing written yet; not audited in more detail than the section title), `BLOCKED` (needs a decision of the maintainer; none so far).

Nothing in this table is a security claim. A row marked `MISSING` is exactly that: the section was read for its title and its place in the order of work, not yet analysed against the code.

| Section | Title | State | Notes | Spec line |
|---|---|---|---|---|
| 12.1 | VSA Emergency Lockdown | PARTIAL | v0.54.0: `vsa-idle lockdown`/`status`/`release`, panel button (owner), 423 for panel and API, modules ended, one-time consents and API tokens revoked, sessions ended, incident record without secrets, per-step confirmed/unconfirmed; tested live with `run --offline`. NOT done: stopping accounts that already idle (by design, see docs/FAIL-SAFE.md), Telegram commands are not blocked, no renderer block | 1116 |
| 12.2 | VSA Safe Mode | PARTIAL | v0.54.0: `vsa-idle safe-mode` (config, keys, backups listed, modules, lockdown; `--restore-config`, `--disable-module`) and `run --safe` (no modules, no accounts, no outside connection, no automatic backup); never creates a key next to sealed data. NOT done: opening a backup to verify it (needs the password), a panel for Safe Mode | 1131 |
| 12.3 | VSA Module Consent Receipts | PARTIAL | v0.50.0: hash-chained consent receipts, `module receipts`; re-approval on a wider grant | 1144 |
| 12.4 | VSA Just-in-Time Permissions | PARTIAL | v0.50.0: just-in-time consents (30 s, single use) for the three 2FA operations only; other sensitive operations NOT covered | 1157 |
| 12.5 | VSA Instant Permission Revocation | PARTIAL | v0.50.0: `module revoke` and panel button with a staged report; no renderer block | 1170 |
| 12.6 | Information Flow Control | PARTIAL | v0.51.0: data classes, checks at the broker, module results and the API; pattern based, not a proof | 1184 |
| 12.7 | Account Isolation Engine i Per-Account Encryption | PARTIAL | v0.66.0: opaque ids (earlier) + per-module account scope enforced in capabilities (`scope` CLI); per-account key hierarchy with rotate/destroy/export/import (`account-keys` CLI). NOT done: no stored data uses the per-account keys yet, forget-account does not destroy the key, scope is not an OS boundary | 1198 |
| 12.8 | Account Operation Safety Engine | PARTIAL | v0.57.0: `src/account-ops.js` (conflicts, busy/queue, idempotency key, limits + global budget, safe-retry only, unknown outcome never repeated, history + recovery); routed: 2FA begin/finish, forget, remove; `ops` CLI, `/api/operations`, doctor row. NOT done: login/QR add, Telegram, farming not routed; no panel page; no CLI cancel; fake clients only | 1212 |
| 12.9 | Account Quarantine i Account Decommission Center | PARTIAL | v0.56.0: `quarantine add/release/list` (file + panel button): work stopped, no resume by panel/schedule/limit, no settings change, invisible to modules and to the 2FA page, data kept, released by hand and left paused; `decommission ACCOUNT` (scope shown, DECOMMISSION confirmation, optional stats export, delete via Forget, check again, report). NOT done: per-account capability revoke (capabilities are per module, not per account), quarantine from the panel for operators, Telegram commands for a quarantined account are not blocked, not run against a live Steam account | 1228 |
| 12.10 | Multi-User Access Control i Secure Remote Pairing | PARTIAL | v0.53.0: roles, audit trail, account scope; see HARDENING-STATUS for the gaps; Secure Remote Pairing NOT done | 1234 |
| 12.11 | Passkeys / WebAuthn i QR Login Protection | PARTIAL | v0.54.0: QR login accepts only Steam hosts over https, shows the host, no code or token in the state after done/cancel; passkeys/WebAuthn NOT done | 1248 |
| 12.12 | Control Plane / Data Plane Separation | PARTIAL | v0.62.0: `src/control-plane.js` versioned contract between panel and engine (arg validation, copied + secret-cleaned answers, normalized errors, time limits, in-flight bound), `control-api` CLI, `/api/control-api`, tests + reachability ratchet, docs/CONTROL-PLANE.md. NOT done: separate panel process, authorization in the interface, panel restart without the service | 1263 |
| 12.13 | Native OS Hardening i Least-Privilege Runtime | PARTIAL | v0.60.0: `hardening` CLI + doctor row reading kernel facts (user, NoNewPrivs, caps, seccomp, AppArmor, read-only fs, cgroup limits, container), service snapshot at start, systemd unit fixed for bubblewrap + limits, compose limits. NOT done: seccomp/AppArmor profiles, Windows service account/DPAPI/firewall, macOS Keychain/launchd, rootless Docker + egress control, baseline integration; nothing run on a real server | 1272 |
| 12.14 | VSA Runtime Integrity Monitor | PARTIAL | v0.55.0: manifest of SHA-256 hashes (`scripts/make-manifest.js`), `vsa-idle integrity`, a changed module is not started, a running one is stopped, core differences reported with meaning. NOT done: signature of the manifest (stage 3), child-process and permission watching, live panel page | 1283 |
| 12.15 | Security Degradation Monitor i Security Baseline | PARTIAL | v0.55.0: `vsa-idle baseline` with Enforced/Partial/Unavailable/Not tested/Failed, approved settings and a diff that marks protection-lowering changes, doctor row, warning at start. NOT done: live monitoring after start, panel page | 1296 |
| 12.16 | VSA Security Invariants i Fail-Safe Behavior Matrix | PARTIAL | v0.54.0: docs/FAIL-SAFE.md table (each row says checked / by design / not run) kept honest by test/fail-safe.test.js; rows marked "by design" have no forcing test yet | 1308 |
| 12.17 | Configuration Preview, Shadow Mode i Decision Trace | PARTIAL | `src/config-preview.js`, `src/shadow.js`, `src/decision-trace.js`, `vsa-idle config/shadow/trace`, `test/config-preview.test.js`; preview+apply+rollback of config, schedule simulation, trace of schedule/config decisions only | 1324 |
| 12.18 | VSA Global Policy Engine | PARTIAL | `src/policy-engine.js`, `vsa-idle policy`, `test/policy-engine.test.js`; declarative modes, built-in guarantees with evidence files, conflicts, dry-run, rollback; not enforced at service start | 1332 |
| 12.19 | VSA Trusted Time & Rollback Protection | PARTIAL | `src/trusted-time.js`, `vsa-idle time`, update-check `rollback` check, `test/trusted-time.test.js`; monotonic clock in breaker/broker; jump and behind-high-water detection; update high-water | 1347 |
| 12.20 | VSA Tamper-Evident Audit Log | PARTIAL | v0.55.0: hash/HMAC chain, numbering, schema version, checkpoints every 50, anchor, signed export, `vsa-idle audit`. NOT done: rotation of a long log, independent external checkpoint (the administrator can replace file and key), more event sources (backup creation, module update) | 1351 |
| 12.21 | VSA Security Exceptions Registry i Feature Risk Register | PARTIAL | `security-exceptions.json`, `feature-risks.json`, `src/security-exceptions.js`, `scripts/check-exceptions.js`, `vsa-idle exceptions/risks`, `test/security-exceptions.test.js`; hand-written content, no verification of controls | 1355 |
| 12.22 | VSA Security Evidence Center / State Attestation | PARTIAL | `src/evidence.js`, `evidence-claims.json`, `vsa-idle evidence report/key/check-report`, `test/evidence.test.js`; unsigned or Ed25519-signed report without secrets | 1361 |
| 12.23 | Data Classification, Data Lifecycle i Data-at-Rest Security | PARTIAL | `data-inventory.json`, `src/data-governance.js`, `vsa-idle data map/check`, `test/data-governance.test.js`; no configurable retention | 1367 |
| 12.24 | Secret Exposure Scanner i Clipboard/Notification Privacy | PARTIAL | `src/secret-scan.js`, `vsa-idle scan-secrets`, `test/privacy-tools.test.js`; plain-text patterns, crash dumps, canary values; clipboard policy documented, not enforced | 1373 |
| 12.25 | Privacy Comparison i Data Flow Map | PARTIAL | `data-flows.json`, `privacy-changes.json`, `vsa-idle data flows/changes`; hosts checked against the source; no interactive map | 1379 |
| 12.26 | Support Bundle Inspector | PARTIAL | `src/support-bundle.js`, `vsa-idle support-bundle` (preview, show, write, inspect), `test/privacy-tools.test.js` | 1385 |
| 12.27 | Secure Uninstaller i Data Portability | PARTIAL | `src/uninstall-plan.js`, `vsa-idle uninstall plan/export/remove`, `test/privacy-tools.test.js`; data folder removal and export only | 1389 |
| 12.28 | Secure Persistence Engine i Transaction Journal | PARTIAL | v0.59.0: journal (Pending/Running → Committed/Failed/Rolled-back/Interrupted) with crash recovery used by restore (tested with a killed process), `journal` CLI, durable atomic writes for main files, `db-check`. NOT done: journal for rotation/forget/module install/update/migrations, schema versioning, concurrency locks beyond the run lock, validation after write | 1395 |
| 12.29 | Database Integrity Center i Consistency & Repair Planner | PARTIAL | v0.65.0: `db-check` (read only) + `db-repair` plan/dry-run/apply with backup, journal, read-back, rollback; 4 safe automatic actions, rest manual. NOT done: cross-file consistency, sealed files, subfolders | 1401 |
| 12.30 | Transactional Migration Engine i Upgrade Simulator | PARTIAL | v0.64.0: `src/migration-engine.js` (validate, backup, staging, trial, tests, atomic switch, smoke, commit, rollback, journal), `migrate` CLI, data-format marker, start refuses newer data, update-check compares formats. Registry empty (no format change yet); no sealed/subfolder/module data; no module-conflict simulation | 1405 |
| 12.31 | Clean Room Recovery, Administrative Recovery i Disaster Recovery Plan | PARTIAL | v0.61.0: `recovery-plan` (readiness + 7 scenarios), `clean-room start/status/release` (verified program, tokens revoked, panel token replaced, optional login removal, community modules off), docs/DISASTER-RECOVERY.md. NOT done: signed release verification, scheduled recovery drill (12.32), other panel users removal, module-by-module re-approval flow, live rehearsal on a new VPS | 1411 |
| 12.32 | Recovery Drill i Deterministic Replay | PARTIAL | `src/recovery-drill.js`, `src/replay.js`, `vsa-idle drill`, `vsa-idle replay`, `test/recovery-drill.test.js`; no scheduled drill, replay limited to schedule | 1417 |
| 12.33 | Chaos Testing i Fault Isolation | PARTIAL | `src/chaos-lab.js`, `src/circuit-breaker.js`; OS-enforced limits not done | 1421 |
| 12.34 | Resource Fair Scheduler i Request Budget Manager | PARTIAL | v0.58.0: profiles Conservative/Balanced/Performance, hold new work under memory/load/disk pressure with hysteresis (running work untouched), start-queue gate + profile gap, broker budget per minute + cache + gate, `resources` CLI, `/api/resources`, doctor row. NOT done: panel page, module-start gating, per-account/module fair shares, cgroup-aware memory, resource history | 1427 |
| 12.35 | Strict Offline i Air-Gapped Update | PARTIAL | `update-check` (hash, strict zip, manifest, version, changes, compile-only), deploy.sh pin; no signatures, no migration simulation | 1433 |
| 12.36 | External Asset Independence | PARTIAL | `test/asset-independence.test.js`; panel CSP and frame CSP checked from source; no browser run | 1439 |
| 12.37 | VSA Steam Integration Registry i Steam Change Monitor | PARTIAL | `steam-integrations.json`, `src/steam-registry.js`, `vsa-idle steam registry`, `test/steam-registry.test.js`, `test/fixtures/steam/`; no automatic documentation monitor, fixtures synthetic | 1443 |
| 12.38 | Steam Response Compatibility Layer i Data Confidence Engine | PARTIAL | `src/data-confidence.js`, `farm.confidence` in the idler status; badge and specials parsers tested on changed/missing/bad input; parsers not unified into one layer, panel does not display it | 1449 |
| 12.39 | Account Health, Account Quarantine i Account Groups 2.0 | PARTIAL | `src/account-health.js`, `health` in idler status, `test/account-health.test.js`; quarantine from 0.5x; Groups 2.0 not done, panel not updated | 1455 |
| 12.40 | VSA Module Conflict Detector i Module Dependency Graph | PARTIAL | `src/module-conflicts.js`, `src/supply-chain.js` impact, `vsa-idle module-conflicts|supply`, `test/supply-chain.test.js`; manifest-level only | 1463 |
| 12.41 | Module Permission Simulator i Module Sandbox Tester | PARTIAL | `src/module-sim.js`, `vsa-idle module-sim`, `docs/MODULE-SIMULATOR.md`, `test/module-sim.test.js`; no escape lab | 1469 |
| 12.42 | Module Compatibility Matrix, Deprecation Manager i Maintenance Registry | PARTIAL | `src/module-matrix.js`, `vsa-idle module-matrix`, `test/module-matrix.test.js`; declared fields only | 1473 |
| 12.43 | Dependency Isolation i License Compliance Center | PARTIAL | `src/supply-chain.js` (SBOM CycloneDX 1.5, notices, license report); no module SBOM, no per-module lockfile, no release gate | 1477 |
| 12.44 | VSA Vulnerability Watch | PARTIAL | `src/vuln-watch.js`, `vsa-idle vuln import|check`; user-imported OSV file only; NOT RUN on real data | 1483 |
| 12.45 | VSA Security Conformance Kit i Contract Tests | PARTIAL | `conformance.json`, `src/conformance.js`, `vsa-idle conformance`, `test/conformance.test.js`; Core contracts only | 1487 |
| 12.46 | VSA Privacy Regression Lab | PARTIAL | `src/privacy-lab.js`, `vsa-idle privacy-lab`, `test/privacy-lab.test.js` | 1493 |
| 12.47 | VSA Fuzzing Lab | PARTIAL | `test/fuzz-lab.test.js` (seeded, repeatable); found and fixed a quadratic badge-page pattern; no coverage-guided or long runs | 1497 |
| 12.48 | VSA Community Compatibility Lab / Test Network | PARTIAL | `src/compat-report.js`, `vsa-idle compat-report`, `test/compat-report.test.js`; manual export, no network of testers | 1501 |
| 12.49 | VSA Reproducible Builds i Release Transparency Log | PARTIAL | `src/release-log.js`, `scripts/build-release.js`, `vsa-idle release-log verify`, `test/release-log.test.js`; unsigned; no public log | 1505 |
| 12.50 | TUF / Trusted Update Framework i Four-Eyes Release Approval | BLOCKED | `docs/RELEASE-TRUST.md`; needs owner infrastructure; recommended tuf-js | 1509 |
| 12.51 | Security Response Program i Independent Security Review | PARTIAL | `docs/SECURITY-RESPONSE.md`; no independent review | 1515 |
| 12.52 | Maintainer Continuity i Community Governance | PARTIAL | `docs/GOVERNANCE.md`; owner decisions open | 1519 |
| 12.53 | VSA Multi-Instance Isolation | PARTIAL | `src/instance-isolation.js`, `vsa-idle isolation`, `docs/MULTI-INSTANCE.md`, `test/instance-isolation.test.js` | 1523 |
| 12.54 | VSA Shadow Mode i Operation Preview | PARTIAL | Shadow Mode for the schedule and config preview exist (see 12.17); NO preview for group operations on accounts yet | 1527 |
| 12.55 | VSA Staged Deployment | NOT RUN | `docs/STAGED-DEPLOYMENT.md`; procedure only | 1531 |
| 12.56 | VSA Deployment Profiles i Native OS Compatibility | PARTIAL | `deployment-profiles.json`, `src/deployment-profiles.js`, `vsa-idle profile`, `test/deployment-profiles.test.js`; macOS/Windows not verified | 1535 |
| 12.57 | VSA Offline Developer Kit | PARTIAL | `src/module-kit.js`, `vsa-idle module-kit`, `test/module-kit.test.js`; EXC-009; no sandbox tests | 1539 |
| 12.58 | VSA Deterministic Replay i Data Confidence | PARTIAL | `src/replay.js` (12.32) and `src/data-confidence.js` (12.38); schedule replay only | 1543 |
| 12.59 | VSA Reliability Scorecard | PARTIAL | `scorecard.json`, `src/scorecard.js`, `vsa-idle scorecard`, `test/scorecard.test.js`; on-demand, no total | 1547 |
| 12.60 | VSA Security Evidence Center | PARTIAL | `vsa-idle evidence list/show/verify`: mechanism, tests, last result with source and time, limits for 12 claims; `test/evidence.test.js` | 1551 |
| 12.61 | VSA Account Health i Resource/Request Management | PARTIAL | `src/capacity.js`, `vsa-idle capacity`, `test/capacity.test.js` + governor/start-queue/broker/account-health; no per-group figures | 1555 |
| 12.62 | VSA Secure Support i Incident Response | PARTIAL | `incident-playbooks.json`, `src/incident.js`, `vsa-idle incident`, `test/incident.test.js`; guidance only | 1559 |
| 12.63 | VSA Strict Offline, Offline-First i Air-Gapped Operations | PARTIAL | the update part only (see 12.35); no global "strict offline" switch | 1563 |
| 12.64 | VSA Accessibility, Localization i User Experience | PARTIAL | `test/accessibility.test.js`, `test/i18n.test.js`, `src/web/public/welcome.js`; static only | 1567 |
| 13.1 | Wiarygodność farmienia kart | PARTIAL | `src/farm-history.js`, `vsa-idle farm`, `test/farm-history.test.js`; fixtures synthetic; no panel view | 1575 |
| 13.2 | Intelligent Farm Scheduler | PARTIAL | `src/farm-scheduler.js`, `test/farm-scheduler.test.js`, `test/farm-scheduler-idler.test.js`, `/api/accounts/<id>/farm-check`; no panel UI | 1586 |
| 13.3 | Farm Insights | PARTIAL | existing `farm-insights` module + farm history/readings available; module view not extended | 1597 |
| 13.4 | Stats Studio | PARTIAL | existing `stats-studio` module + `stats.json`; not extended | 1607 |
| 13.5 | Account Health | PARTIAL | `src/account-health.js`, farm readings; no panel filters | 1618 |
| 13.6 | Resource Manager i Resource History | PARTIAL | `src/capacity.js` + governor/start queue/profiles; no OS-enforced limits | 1629 |
| 13.7 | Dashboard | PARTIAL | `src/web/public/app.js` renderAttention + existing overview tools; remembered filters/global game search missing | 1640 |
| 13.8 | Account Groups i Rotation Presets | PARTIAL | `src/groups.js`, `vsa-idle groups`, `test/groups.test.js`; no panel screens | 1653 |
| 13.9 | Games Library Enhancements | PARTIAL | `src/library-meta.js`, `test/library-meta.test.js`, `test/library-routes.test.js`; API only | 1662 |
| 13.10 | Notifications Center | PARTIAL | `src/notify-channels.js`, `docs/NOTIFICATIONS.md`, `test/notify-channels.test.js`; no panel page | 1672 |
| 13.11 | Installation / Compatibility / Migration | PARTIAL | `src/asf-migrate.js`, `vsa-idle migrate-asf`, deployment profiles, compat report, wizard; not run on real ASF | 1682 |
| 13.12 | CLI / API / Events | PARTIAL | grouped commands, `doctor --deep`, API v1 read-only; no OpenAPI/event bus | 1692 |
| 14.1 | Farm Insights | IMPLEMENTED, NOT VERIFIED AGAINST THIS SPEC |  | 1705 |
| 14.2 | Stats Studio | IMPLEMENTED, NOT VERIFIED AGAINST THIS SPEC |  | 1715 |
| 14.3 | Account Diary | IMPLEMENTED, NOT VERIFIED AGAINST THIS SPEC |  | 1723 |
| 14.4 | Rotation Presets | IMPLEMENTED, NOT VERIFIED AGAINST THIS SPEC |  | 1731 |
| 14.5 | Resource History | IMPLEMENTED, NOT VERIFIED AGAINST THIS SPEC |  | 1740 |
| 14.6 | Steam Store Explorer | IMPLEMENTED, NOT VERIFIED AGAINST THIS SPEC |  | 1748 |
| 14.7 | Steam News Watch | IMPLEMENTED, NOT VERIFIED AGAINST THIS SPEC |  | 1756 |
| 14.8 | Card Market Watch | IMPLEMENTED, NOT VERIFIED AGAINST THIS SPEC |  | 1764 |
| 15 | Dodatkowe narzędzia, rejestry i programy społecznościowe | PARTIAL | Fuzzing Lab, Chaos Testing, philosophy/threat model/invariants/continuity documents added in 0.90.0; many other listed items exist since 0.7x-0.85 (baseline, exceptions, evidence, scorecard, decision trace, simulators, vuln watch, release log); missing: dependency graph, deprecation manager, maintenance score, community compatibility lab/test network | 1772 |
| 20.1 | Nie twórz drugich wersji tych samych funkcji | PARTIAL | docs/MODULE-ECOSYSTEM.md; base modules kept; no shared metadata API, so three modules cache store.details each | 2729 |
| 20.2 | Trzy typy rozszerzeń | PARTIAL | docs/MODULE-ECOSYSTEM.md; suites show their own data, none merges other modules' data | 2744 |
| 20.3 | Wspólne wymagania dla każdego nowego modułu | PARTIAL | docs/MODULE-ECOSYSTEM.md rule by rule; bundled manifests lack sdk/core range; no memory/CPU limit per module | 2753 |
| 20.4 | Model danych i dostępu | PARTIAL | docs/MODULE-ECOSYSTEM.md; provenance on two modules only; no currency conversion | 2770 |
| 20.5 | Moduły, które mogą być połączone, ale nie powinny być sklejone w jeden monolit | PARTIAL | docs/MODULE-ECOSYSTEM.md; no module requires another | 2783 |
| 21.1 | VSA Steam Game Hub / Universal Game Library | PARTIAL | modules/game-hub, test/mod-game-hub.test.js | 2791 |
| 21.2 | VSA Farm Intelligence Suite | PARTIAL | modules/farm-intelligence, test/mod-farm-intelligence.test.js | 2821 |
| 21.3 | VSA Badge & Market Lab | PARTIAL | modules/badge-planner, test/mod-badge-planner.test.js | 2843 |
| 21.4 | VSA Rotation Intelligence | PARTIAL | `modules/rotation-intelligence/*`, test/mod-rotation-intelligence.test.js | 2864 |
| 21.5 | VSA Notification Center | PARTIAL | inbox, dedupe, quiet hours, mutes, CLI, event bus feed; Oversight page in the panel (inbox actions, observatory with memory and CPU, account security view), opened in a real browser in 0.102.4; modules cannot post | 2883 |
| 21.6 | VSA Module Observatory | PARTIAL | static facts, runtime counters, manifest history, CLI in 0.94.0; CPU/RAM and real connections NOT MEASURED; no panel screen | 2902 |
| 21.7 | VSA Account Security Monitor | PARTIAL | session, local 2FA, last problem, recovery copy in 0.94.0; no panel screen; no failure history | 2922 |
| 21.8 | VSA Rep4Rep Insights | PARTIAL | `src/rep4rep-insights.js`, `r4r insights`, /api/rep4rep/insights, test/rep4rep-insights.test.js | 2930 |
| 21.9 | VSA Shared Intelligence Layer | PARTIAL | `src/shared-intelligence.js` (started in bin, /api/shared-intelligence), test/shared-intelligence.test.js | 2938 |
| 21.10 | VSA Universal Game Library / Gaming Collections | PARTIAL | `src/library-meta.js` (lists, notes, collections, export/import), `vsa-idle collections`, test/library-meta.test.js | 2956 |
| 21.11 | Community Preset Packs | PARTIAL | format, hash (no signature), manual inspect/import/export, panel inspect/import in 0.94.0; no catalog | 2962 |
| 22.1 | VSA Inventory Manager | PARTIAL | modules/inventory-manager, test/mod-inventory-manager.test.js | 2974 |
| 22.2 | VSA Achievement Tracker | PARTIAL | modules/achievement-tracker, test/mod-achievement-tracker.test.js | 2994 |
| 22.3 | VSA Steam Deck & Linux Explorer | PARTIAL | modules/deck-linux-explorer, test/mod-deck-linux-explorer.test.js | 3004 |
| 22.4 | VSA Booster Pack Planner | PARTIAL | modules/badge-planner (booster register), test/mod-badge-planner.test.js | 3012 |
| 22.5 | VSA Workflow Studio | PARTIAL | modules/workflow-studio (simulation only), test/mod-workflow-studio.test.js | 3022 |
| 22.6 | VSA Hosting Advisor | PARTIAL | modules/hosting-advisor, test/mod-hosting-advisor.test.js | 3032 |
| 22.7 | VSA Local Integration Bridge | PARTIAL | modules/integration-bridge signs, verifies and delivers through the `deliver` capability to an owner-added destination (src/destination-broker.js); NOT RUN against a real receiver; no scripts or programs are started | 3040 |
| 22.8 | VSA Fleet Manager | PARTIAL | modules/fleet-manager (manual register), test/mod-fleet-manager.test.js | 3048 |
| 22.9 | VSA Wishlist Watch | PARTIAL | modules/steam-store-explorer (wishlist import and removal, collections, history), test/mod-store-explorer.test.js | 3056 |
| 22.10 | VSA Workshop Watch | PARTIAL | modules/workshop-watch (local only), test/mod-workshop-watch.test.js | 3064 |
| 22.11 | VSA Game Save Manager | PARTIAL | modules/game-save-manager (read only, restore into its own folder), test/mod-game-save-manager.test.js, test/file-read-capability.test.js | 3072 |
| 22.12 | VSA DLC & Ownership Tracker | PARTIAL | modules/dlc-tracker, test/mod-dlc-tracker.test.js | 3089 |
| 22.13 | VSA Review Pulse | PARTIAL | modules/review-pulse, src/network-broker.js store.reviews, test/mod-review-pulse.test.js | 3097 |
| 22.14 | VSA Game Storage Manager | PARTIAL | modules/game-storage-manager (read only), test/mod-game-storage-manager.test.js | 3105 |
| 22.15 | VSA Community Game Database | PARTIAL | modules/community-game-db, test/mod-community-game-db.test.js | 3113 |
| 22.16 | VSA Shareable Reports Studio | PARTIAL | modules/reports-studio, test/mod-reports-studio.test.js | 3123 |
| 22.17 | VSA Gaming Collections | PARTIAL | modules/game-hub (play status, CSV import and export), test/mod-game-hub.test.js | 3131 |
| 22.18 | VSA Personal Knowledge Base | PARTIAL | modules/knowledge-base, test/mod-knowledge-base.test.js | 3139 |
| 22.19 | VSA Steam Deal Watch | PARTIAL | modules/steam-store-explorer (Deal Watch), test/mod-store-explorer.test.js | 3147 |
| 22.20 | VSA Steam Event Calendar | PARTIAL | modules/steam-news-watch (calendar, reminders), test/mod-news-watch.test.js | 3153 |
| 23.1 | Farm Insights | PARTIAL | thresholds, parser column, completion, error history, drop changes in 0.91.0; synthetic fixtures | 3163 |
| 23.2 | Stats Studio | PARTIAL | dashboards, goals as widgets, comparison, period reports, shareable text, measurement catalog; view covers dashboards | 3167 |
| 23.3 | Account Diary | PARTIAL | notes, categories, coverage, patterns in module server with tests; panel view not extended; host-resource link not done | 3171 |
| 23.4 | Rotation Presets | PARTIAL | assignments, conflicts, simulation, group document, pack import and export; time windows with time zones in 0.102.0 (plan only, nothing is applied) | 3175 |
| 23.5 | Resource History | PARTIAL | resourceRead broker, program/disk/container figures, thresholds, advisor data in 0.92.0; per-module metrics not done | 3179 |
| 23.6 | Steam Store Explorer | PARTIAL | collections, wishlist import and removal, Deal Watch, history, comparison, filters, list; view now covers collections, history and list; integration with Game Hub only by documents (no sharing) | 3183 |
| 23.7 | Steam News Watch | PARTIAL | categories, filters, groups, reminders (form in the view), change history, calendar; publishes steam.news.item.detected to the Notification Center | 3187 |
| 23.8 | Card Market Watch | PARTIAL | collections, deduplicated alerts, daily history (view), sources; publishes market.price.threshold.crossed to the Notification Center; Badge Planner and Inventory Manager are not integrated (no module-to-module sharing) | 3191 |
| 24.1 | Event Bus | PARTIAL | bus and schema; publishers: account status, farm progress, farm read failures, module crash, resource governor, automatic backup read-back (0.101.0), chaos drill; modules do not yet subscribe | 3199 |
| 24.2 | Shared Intelligence API | PARTIAL | contract, validation, limits, tests; modules can read recent public events (events capability) and public game names plus an owner COUNT through the read-only gameMetadata capability (0.102.1); no bundled module uses it yet | 3216 |
| 24.3 | Notification Provider API | PARTIAL | broker with retry/backoff, dedupe, rate limit, history; module events reach it through the Notification Center; not a direct module capability; history not persisted | 3229 |
| 24.4 | File Access Broker | PARTIAL | read-only broker with symlink and path protection, now used by modules through the fileRead capability (Game Save Manager, Game Storage Manager); no per-module roots | 3233 |
| 24.5 | Data provenance i freshness | PARTIAL | schema and freshness rules; shared module helper; Review Pulse and Deck & Linux Explorer attach records | 3237 |
| 25.1 | Zestawy i zależności | PARTIAL | docs/MODULE-DEPENDENCIES.md | 3259 |
| 25.2 | Zalecana kolejność implementacji | PARTIAL | docs/MODULE-DEPENDENCIES.md; every stage has something; the gaps are listed | 3272 |
| 26 | Macierz nowych modułów — wymagania akceptacyjne | PARTIAL | docs/NEW-MODULES-MATRIX.md generated from the manifests (test/modules-matrix.test.js); Notification Center, Observatory, Account Security Monitor, Rep4Rep Insights, Shared Intelligence and preset packs are Core features and are not rows | 3288 |
| 31.1 | Dwa podstawowe tryby instalacji | PARTIAL | `deploy/deploy.sh`, `Dockerfile`, `docker-compose.yml`; see docs/INSTALLERS.md | 3438 |
| 31.2 | Zasada wykrywania i automatycznego przygotowania zależności | PARTIAL | `doctor`; dependencies are installed by the user | 3462 |
| 31.3 | Node.js i pozostałe zależności trybu natywnego | PARTIAL | `engines` in package.json; Node is not installed for the user | 3493 |
| 31.4 | Windows — oficjalny instalator | BLOCKED | needs a Windows build host and a signing certificate | 3509 |
| 31.5 | macOS — oficjalny instalator | BLOCKED | needs a Mac build host, signing and notarisation | 3531 |
| 31.6 | Linux — pakiety dystrybucyjne i instalator serwerowy | PARTIAL | deploy.sh + systemd; distribution packages BLOCKED | 3549 |
| 31.7 | VPS / instalacja headless — osobna ścieżka dla początkujących | PARTIAL | deploy.sh, first-run wizard, doctor | 3576 |
| 31.8 | Docker — wymagania instalatora i obrazu | PARTIAL | Dockerfile + compose exist; NOT RUN here | 3596 |
| 31.9 | Bezpieczeństwo instalatora i pobieranych zależności | PARTIAL | manifest, expected hash, strict zip, lock/SBOM/licenses | 3613 |
| 31.10 | Podpisy instalatorów i artefakty wydania | BLOCKED | see docs/RELEASE-TRUST.md | 3633 |
| 31.11 | Aktualizowanie, naprawianie i odinstalowanie | PARTIAL | airgap-update, db-repair, recovery, uninstall plan | 3656 |
| 31.12 | Kryteria akceptacji instalatorów | MISSING |  | 3670 |
| 32.1 | Obowiązkowa struktura dokumentacji | PARTIAL | docs/INSTALLATION/ (10 files) and docs/BACKUP-RESTORE, CONFIGURATION, MODULES, FAQ, GLOSSARY, SUPPORTED-PLATFORMS, RELEASE-VERIFICATION, RELEASE-POLICY; test/install-docs.test.js | 3696 |
| 32.2 | Wspólny format każdego przewodnika instalacji | PARTIAL | guides share a layout but do not all follow the section template of 32.2; installer-based steps cannot exist yet | 3727 |
| 32.3 | Windows — przewodnik dla zwykłego użytkownika | PARTIAL | docs/INSTALLATION/WINDOWS.md: runs from source, no installer (BLOCKED), not run on Windows | 3752 |
| 32.4 | macOS — przewodnik dla Intel i Apple Silicon | PARTIAL | docs/INSTALLATION/MACOS.md: runs from source, no installer (BLOCKED), not run on macOS | 3770 |
| 32.5 | Linux desktop — przewodnik dla wspieranych dystrybucji | PARTIAL | docs/INSTALLATION/LINUX.md; same code as the VPS path; other distributions untested | 3785 |
| 32.6 | VPS — przewodnik od zera dla osoby początkującej | PARTIAL | docs/INSTALLATION/VPS.md: the path the owner uses; not followed by a beginner | 3801 |
| 32.7 | Docker — przewodnik dla początkujących | PARTIAL | docs/INSTALLATION/DOCKER.md: Dockerfile and compose never built or run | 3826 |
| 32.8 | Dokumentacja szybkiego startu i FAQ | PARTIAL | docs/INSTALLATION/README.md, docs/FAQ.md, docs/INSTALLATION/TROUBLESHOOTING.md | 3842 |
| 32.9 | Dokumentacja jako część testów | PARTIAL | test/install-docs.test.js checks links, paths, commands and honest statements; commands are not executed; no clean-system walkthrough | 3866 |
| 33.1 | `vsa module create` — generator projektu | PARTIAL | src/module-create.js, `vsa-idle module create`, test/module-sdk.test.js | 3883 |
| 33.2 | Obowiązkowa zawartość modułu | PARTIAL | generated files; no lock file (no dependencies allowed) | 3901 |
| 33.3 | Oficjalny Module SDK | PARTIAL | src/module-sdk.js, docs/module-manifest.schema.json, docs/MODULE-DEVELOPMENT/API.md; no event subscription | 3920 |
| 33.4 | Przewodnik krok po kroku — pierwszy moduł | PARTIAL | docs/MODULE-DEVELOPMENT/QUICKSTART.md; not walked through on a clean machine | 3936 |
| 33.5 | Moduły — poziomy zaawansowania | PARTIAL | extras/module-examples (5) | 3956 |
| 33.6 | Frontend modułu | PARTIAL | docs/MODULE-DEVELOPMENT/SECURITY.md; accessibility not checked | 3967 |
| 33.7 | Zależności i łańcuch dostaw modułu | PARTIAL | src/module-pack.js; no dependencies allowed | 3979 |
| 33.8 | Testowanie i debugowanie modułu | PARTIAL | src/module-kit.js (invented events, resources, maintainer scan); sandbox escape tests stay NOT RUN in the kit | 3989 |
| 33.9 | Publikowanie modułu dla społeczności | PARTIAL | src/module-pack.js, docs/MODULE-DEVELOPMENT/PUBLISHING.md; no catalog | 3999 |
| 34.1 | Release channels | PARTIAL | docs/RELEASE-POLICY.md; the program has no auto-update and no channel switch; the policy is proposed for the owner to confirm | 4034 |
| 34.2 | Bramka bezpieczeństwa | PARTIAL | security items in src/release-gate.js; signing and independent review FAIL / NOT RUN | 4045 |
| 34.3 | Bramka instalatorów i platform | BLOCKED | needs clean machines per platform and installers; every PLAT-* item is NOT RUN | 4062 |
| 34.4 | Bramka dokumentacji dla publiczności | PARTIAL | documentation items in src/release-gate.js; docs/openapi.json generated; DOC-WALKTHROUGH NOT RUN | 4082 |
| 34.5 | Bramka jakości i stabilności | PARTIAL | QA items in src/release-gate.js; CI on Linux only; long-run, load and live Steam NOT RUN | 4101 |
| 34.6 | Bramka formalna i społecznościowa | PARTIAL | LICENSE, CONTRIBUTING.md, draft CODE_OF_CONDUCT.md, GOVERNANCE, SECURITY, templates; owner decisions open; asset review NOT VERIFIED | 4113 |
| 34.7 | Release candidate checklist | PARTIAL | docs/RELEASE-CHECKLIST.md generated with the spec columns; the human columns are empty until a person fills them | 4124 |
| 34.8 | Public release verdict | PARTIAL | `vsa-idle release-gate` computes the channel; the current verdict is NOT READY (secret scan of git history NOT VERIFIED) | 4135 |
| 35.1 | Automatyczny instalator — scenariusz użytkownika | BLOCKED | no installer; needs build machines and certificates | 4170 |
| 35.2 | Źródła techniczne i polityka aktualizacji instrukcji | MISSING |  | 4188 |
| 36 | Rozszerzenie globalnej macierzy wdrożenia | MISSING |  | 4210 |
| 37 | Ostateczne kryteria gotowości dla początkującego użytkownika | PARTIAL | BEG-* items in the gate: 3 PASS, FAIL for download, verification, wizard and installing missing parts | 4236 |
| 38 | Ostateczne kryteria gotowości dla autora modułu | PARTIAL | MOD-* items in the gate: all PASS except Community Hub (no such service) and an outside author trying it | 4254 |
| 39 | Końcowy werdykt o publicznej gotowości — obowiązkowy raport | PARTIAL | docs/PUBLIC-READINESS-REPORT.md generated by scripts/make-readiness-report.js with a verdict per area | 4272 |

## Order of work (specification section 16)

1. Stage 1, data and trust boundaries (P0): items 4.1 to 4.13, then the Part II items that sit on the same boundary (consent receipts, just-in-time permissions, revocation, network broker, information-flow control, strict offline, recovery key, roles, QR-login protection, fail-safe matrix, lockdown, safe mode).
2. Stage 2, architecture and operations.
3. Stage 3, updates, supply chain and testing.
4. Stage 4, product features.
5. Stage 5, modules and community.

Done so far (0.36.0 to 0.40.0): see the CHANGELOG. Next: the module boundary (4.4 to 4.8), which needs a decision on the system-level sandbox for each operating system, and 4.12, 4.13.

## Spec section 36: installation, documentation and release items

Added in 0.102.1. These are the identifiers the specification uses for installers, guides and the release gate. Same rules as above: an inventory, not a claim. Native installers need build machines, signing certificates and clean test machines, so they are not written.

| ID | Title | State | Notes |
|---|---|---|---|
| VSA-INSTALL-001 | Windows native installer | MISSING | not written: needs a Windows build machine and a signing certificate; docs/INSTALLATION/WINDOWS.md describes the from-source route |
| VSA-INSTALL-002 | macOS native installer | MISSING | not written: needs a Mac build machine, signing and notarisation; docs/INSTALLATION/MACOS.md |
| VSA-INSTALL-003 | Linux packages | MISSING | no deb/rpm/AppImage; docs/INSTALLATION/LINUX.md and the systemd unit under deploy/ |
| VSA-INSTALL-004 | VPS/headless installer | PARTIAL | deploy scripts and docs/INSTALLATION/VPS.md exist and were used on a real VPS (0.101.1); no one-command installer |
| VSA-INSTALL-005 | Docker/Compose dependency detection | PARTIAL | Dockerfile, docker-compose.yml and docs/INSTALLATION/DOCKER.md; no automatic detection of a missing Docker |
| VSA-INSTALL-006 | Native runtime provisioning | MISSING | the program needs Node installed by the user; nothing is downloaded or provisioned |
| VSA-INSTALL-007 | Signature/attestation verification | PARTIAL | integrity manifest, SBOM and `verify` exist (docs/RELEASE-VERIFICATION.md); no signing key, so nothing is signed yet |
| VSA-INSTALL-008 | Safe upgrade/rollback | PARTIAL | docs/INSTALLATION/UPGRADE.md, last-good config, backup and `drill`; no automatic program rollback |
| VSA-INSTALL-009 | Safe uninstaller/data retention | PARTIAL | `vsa-idle uninstall` (plan, export, remove with confirmations) and docs/INSTALLATION/UNINSTALL.md; no native uninstaller |
| VSA-DOC-001 | Windows beginner guide | PARTIAL | docs/INSTALLATION/WINDOWS.md written; not tested on a clean machine or by an outside person |
| VSA-DOC-002 | macOS beginner guide | PARTIAL | docs/INSTALLATION/MACOS.md written; not tested on a Mac |
| VSA-DOC-003 | Linux beginner guide | PARTIAL | docs/INSTALLATION/LINUX.md written; not tested on a clean machine |
| VSA-DOC-004 | VPS beginner guide | PARTIAL | docs/INSTALLATION/VPS.md written from a real deployment; not tested by an outside person |
| VSA-DOC-005 | Docker beginner guide | PARTIAL | docs/INSTALLATION/DOCKER.md written; the image was not built or run here |
| VSA-DOC-006 | Source/developer installation guide | PARTIAL | docs/INSTALLATION/FROM-SOURCE.md and CONTRIBUTING.md |
| VSA-DOC-007 | Full module developer handbook | PARTIAL | docs/MODULE-DEVELOPMENT/, docs/MODULES.md, the generated manifest schema and the module simulator; no complete handbook reviewed by an outside developer |
| VSA-DOC-008 | Troubleshooting/FAQ/recovery | PARTIAL | docs/INSTALLATION/TROUBLESHOOTING.md, docs/FAQ.md, docs/RECOVERY.md, docs/DISASTER-RECOVERY.md |
| VSA-RELEASE-001 | Platform release gate | PARTIAL | `vsa-idle release-gate`; the verdict today is NOT READY (git-history secret scan and platform tests not done) |
| VSA-RELEASE-002 | Public stable release checklist | PARTIAL | docs/RELEASE-CHECKLIST.md generated from the gate; items marked NOT RUN stay open |
