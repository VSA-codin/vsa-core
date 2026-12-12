<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Fail-safe behaviour (spec 12.16)

What each part does when it breaks. The rule everywhere: **a failure closes access, it never opens it, and it never replaces data or keys with new empty ones.**
"Test" names the file that checks the row (run: `npm test`). "Status" is honest: **checked** means a test in this repository fails if the behaviour is lost; **by design** means the behaviour comes from how the code is built but no test forces it; **not run** means it needs a real machine and nobody ran it.

| Part | What breaks | What happens | Test | Status |
|---|---|---|---|---|
| Vault | a key file is missing or unreadable | opening sealed data fails with an error; no new key is made; Safe Mode refuses to start next to sealed data | `test/vault.test.js`, `test/lockdown-safe.test.js` | checked |
| Vault | a key file is readable by other users | the key is refused | `test/vault.test.js` | checked (POSIX) |
| Sealed value | edited, or moved to another file or key domain | refused (authenticated encryption with the place as extra data) | `test/vault.test.js` | checked |
| Network Broker | host, address or request not allowed | refused before any connection; one non-public DNS answer refuses the name | `test/network-broker.test.js` | checked |
| Network Broker | a request that carries secret-shaped data | refused with `FLOW_BLOCKED` before it leaves | `test/flow.test.js` | checked |
| Module | asks for more than it was approved for | not started (re-approval needed) | `test/capabilities-boundary.test.js`, `test/consent-jit.test.js` | checked |
| Module | crashes, hangs, answers badly | only that module stops; the core and the other modules keep running; a bad answer is withheld | `test/module-host.test.js` | checked |
| Module sandbox | the sandbox cannot be set up | the module is NOT started (no fall back to an unsandboxed process) | `test/sandbox-provider.test.js` | checked; the real bubblewrap start on a server is **not run** |
| Config | `config.json` is invalid | the previous good copy is used and the broken file is kept; if there is none, the program stops with the reason (it does not start with defaults) | `test/lockdown-safe.test.js`, `test/config-store.test.js` | checked |
| Config | a sealed secret cannot be opened | the program stops with the reason; the value is not blanked | `test/vault-secrets.test.js` | checked |
| Panel password file | cannot be read while running | the sessions and the password in use stay as they were; nothing is opened | `test/web-auth.test.js` | by design |
| Panel people file | damaged | people are not recognised (only the owner can sign in); nobody gains a role | `test/fail-safe.test.js` | checked |
| API tokens file | damaged or missing | no token works | `test/api-v1.test.js` | checked |
| Roles | unknown route or role | the owner role is needed; an unknown role has no rights | `test/web-roles.test.js` | checked |
| Quarantine file | damaged or unreadable | nobody is released because of it; a damaged file is never overwritten | `test/quarantine.test.js` | checked |
| Lockdown flag | file unreadable or damaged | counts as ON | `test/lockdown-safe.test.js` | checked |
| Lockdown | one step fails | the other steps still run; the report names it as failed or unconfirmed | `test/lockdown-safe.test.js` | checked |
| Safe Mode | keys missing | reports it, starts nothing, creates nothing | `test/lockdown-safe.test.js` | checked |
| Backup | wrong password, a changed byte, a cut file, a path outside the data folder | nothing is restored | `test/backup-v2.test.js`, `test/fail-safe.test.js` | checked |
| Update | the new version does not become healthy | `deploy.sh` keeps the previous version and the plain rollback copy, and says where it is | `deploy/deploy.sh` | by design; a failed update was **not run** on the server |
| Live Steam login, QR, 2FA, forget | Steam answers unexpectedly | the step stops with the reason and nothing is saved half way | `test/qr-login.test.js` and others | **UNVERIFIED against live Steam** |

## What is not covered

* Accounts that already idle keep idling during a Lockdown (they hold no panel access).
* The Node permission model and the guards in this program are layers inside one process tree, not a firewall or a virtual machine.
* There is no TPM or system key store yet; keys are files (mode 600) in a folder of their own.
