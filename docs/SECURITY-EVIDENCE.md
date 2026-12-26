<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Security evidence: audit log, integrity monitor, baseline

Three tools that answer "what happened", "is this the program I installed" and "is the protection really on". None of them is a wall; they are evidence. Each says what it cannot do.

## Audit log (`vsa-idle audit`)

A local record of security operations in `audit-log.jsonl` (mode 600): module install/approve/revoke/remove, API tokens, panel people and password, Vault operations (recovery create/restore, seal-config, rotation), backup restore, lockdown, baseline approval, integrity differences. Each line has a number, time, event, actor, a small cleaned data object, the mac of the line before it and its own mac.

* With the Vault `sessions` key the mac is an HMAC; without it a plain SHA-256 chain (each line says which). Entries sealed with a key that is unreadable now are reported as **unverified**, never as ok.
* A checkpoint line (count and head) is written every 50 entries.
* `audit verify` finds a changed, removed, inserted or reordered line in the middle. **Cutting lines off the end is not visible in the file itself.** Write the anchor down elsewhere (`audit anchor`) and check with `audit verify --anchor COUNT:HEAD`.
* `audit export FILE` writes the entries with the head and, when the key exists, an HMAC over count, head and time.
* Never written: tokens, passwords, codes, cookies, hashes, keys, session data (keys of that kind are dropped, secret-shaped values are replaced, long text is cut).
* Not logged yet: a backup being made, module updates (only install/approve), panel sign-ins (those are in the panel audit trail `web-audit.jsonl`), and the people management done in the panel (there is none).
* **The administrator of this machine can replace the file and the key together.** An anchor kept elsewhere is the only defence against that.

## Integrity monitor (`vsa-idle integrity`)

`scripts/make-manifest.js` (run when a version is packed) writes `integrity-manifest.json`: SHA-256 of every file in `bin/ src/ modules/ twofa/ deploy/ scripts/` plus `package.json` and `package-lock.json`. At start and every 10 minutes the program compares the files with it.

* A difference is shown with the file, `changed` / `missing` / `extra`, the component and what it means. It is **not** called an attack.
* A module whose folder differs (or any module, when `modules/_shared` differs) is **not started**; one that is running is stopped.
* A difference in the core is reported loudly and recorded; the program cannot stop itself from running code it cannot vouch for, so it tells you to verify or reinstall.
* **The manifest is not signed** and sits next to the files: someone who can change the files can change it too. It finds accidents, half-finished updates and edits by someone who did not also rewrite the manifest. Signed manifests belong to the update chain (stage 3), not done.
* Not covered yet: unexpected child processes, changes of folder permissions or network settings after start (the baseline covers settings at start, not live changes), and modules you added from outside the program folder (they have their own approval hash).

## Security baseline (`vsa-idle baseline`)

Controls and settings are kept apart. A **control** has a status that says what evidence exists: Enforced (checked here), Partial (part works, the limit is named), Unavailable (no mechanism here), Not tested, Failed. A **setting** is a value (where the panel listens, allowed hosts, key folder, Telegram, strict offline, ...). `baseline approve` stores the settings and control statuses as they are; later `baseline` (and `doctor`, and the program at start) shows the difference and marks changes that lower protection.

* Marked as lowering: panel moves off loopback, HTTPS removed on a network panel, plain HTTP on, a host added to the allowed list, panel password removed, module isolation off, sandbox no longer supported, key folder changed, strict offline off, Telegram / backup to chat / free-games check switched on, more API tokens, and any control that gets worse.
* `baseline` runs the bubblewrap self-test (up to 15 s); `--no-sandbox-test` skips it and the control is then "Not tested".
* The approved file holds no secret. It is a record of what you accepted, not a lock: someone who can write the data folder can approve a new baseline.
* The live panel page for these three is not built; they are command-line and `doctor` only.
