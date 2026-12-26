<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Threat model (spec 15, VSA Threat Model Center)

Status: **written from the code as it is in this version; no external review.** Each row names the control and where it is tested. "Not covered" means exactly that.

## What is protected (assets)
| Asset | Where | Notes |
|---|---|---|
| Steam login tokens | `tokens.json`, sealed with the Vault key when a key is set | no password is stored |
| Steam Guard secrets of the optional 2FA page | sealed files of the `twofa` module | modules never see the secret, only the current code through one narrow capability |
| Vault key and recovery code | key file / recovery file | `docs/RECOVERY.md` |
| `config.json` | data folder | Telegram/channel addresses are sealed with `vault seal-config` |
| Panel session and API tokens | `web-auth.json`, `api-tokens.js` | tokens are shown once, kept as hashes |
| Backups | zip files | sealed with a password, restored only after checks |
| Audit log | `audit-log.jsonl` | hash chain; evidence, not protection |

## Who could attack, and what stops them
| Actor | Threat | Control | Tested in |
|---|---|---|---|
| Someone on the network | guessing the panel token, cross-site requests, reading the panel over plain HTTP | token login, same-origin checks, TLS options, rate limits, host allow-list | `test/web-auth.test.js`, `test/web-hardening.test.js`, `test/web-tls.test.js` |
| A module (yours or from outside) | reading secrets, other modules' data, the network | separate process with Node's permission model, capability grants, a system sandbox for modules from outside, Network Broker with a fixed catalog of hosts | `test/module-host.test.js`, `test/network-broker.test.js`, conformance contracts `capability-limit`, `broker-blocks-hosts` (`vsa-idle conformance`) |
| A hostile backup or update archive | path tricks, huge files, rollbacks | canonical-path checks, size and count limits, rollback and freeze checks | `test/airgap-update.test.js`, `test/self-healing.test.js`, `test/trusted-time.test.js`, contracts `backup-rejects-hostile`, `update-rejects-rollback` |
| A hostile import file (groups, ASF settings, preset) | injected settings, secrets, huge input | strict schemas, only listed keys, size limits, validation like `config.json` | `test/groups.test.js`, `test/asf-migrate.test.js`, `test/fuzz-lab.test.js` |
| Badly formed data from Steam pages or other sources | wrong numbers shown as truth | parser returns unknown, never zero; data-confidence record | `test/badges.test.js`, `test/farm-history.test.js`, `vsa-idle fuzz` |
| A secret leaking into logs, exports or bundles | tokens in support bundles, logs, audit entries | redaction, secret scanner, privacy lab | `test/privacy-lab.test.js`, `test/privacy-tools.test.js`, contract `privacy-export-masks` |
| A faulty environment | full disk, no network, clock jumps, crashes | atomic writes, circuit breakers, bounded retries, clock-jump detection | `vsa-idle chaos`, `test/chaos-lab.test.js` |
| A tampered release | modified files | manifest, hashes, deterministic build, release log | `test/integrity.test.js`, `test/release-log.test.js` |

## Not covered (boundaries)
- Anyone with administrator/root rights on the machine, physical access, or a compromised kernel: they can read process memory, the Vault key and every file. Local state can be changed by them; the audit log would show it only if the chain is checked against an anchor kept elsewhere.
- Steam itself: its rules, its rate limits and its decisions about accounts. Nothing here can promise an account stays unrestricted.
- Node.js and its dependencies (`steam-user`, `steam-session`, `qrcode-terminal`): they are pinned and listed (`vsa-idle supply`), but not audited line by line here.
- Side channels, timing attacks on the panel beyond constant-time token comparison, denial of service by someone who can already use the panel.
- Limits on CPU, memory and process count enforced by the operating system: the program has timeouts and declared limits; a container or cgroup is the operator's job (`vsa-idle chaos` lists this as NOT RUN).
- Notification services you configure (ntfy, Discord, a webhook, Telegram): they receive the message text you chose to send.
