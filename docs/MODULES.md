<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Modules

Modules add pages to the panel. The 2FA page and the Rep4Rep bot are built into the program (the 2FA page loads like a module, in its own sandbox); modules you list in `config.json` are loaded in addition.

## How modules work

A module adds one page to the panel. The 2FA page is part of the program since 0.32.1 (see [below](#2fa-page-built-in)); other modules are folders you list in `config.json` (`vsa-idle module list` shows what is built in):

Any other module folder is listed by absolute path in `config.json` (at most 40, including the bundled ones you enable; each running module is a process of its own, so a small machine runs fewer: see the Observatory):

```json
"modules": [ { "path": "/absolute/path/to/a/module-folder", "options": { } } ]
```

A module folder holds `module.json` (`id`, `title`, `version`, `entry`, `view`), a server script exporting `create({ options, log, dataDir })` that returns `{ handle({ method, route, body }) }`, and a view script that calls `window.vsaCore.registerModule({ id, render(container, api) })`. **Since 0.43.0 the view runs in its own sandboxed frame** (`sandbox="allow-scripts"`, no `allow-same-origin`, its own content policy with `connect-src 'none'`): it cannot read the panel page, cookies or storage, cannot call the panel's API itself, cannot move the panel page, and talks to the panel only through one message channel (`api.get`, `api.post`, `api.art`, `api.badge`, `api.download`, `api.copy`, `api.confirm`). `window.confirm`, `alert`, `prompt`, `fetch`, storage and the panel's DOM are not available to a view; use `api.confirm(text)` (returns a promise) instead of `confirm`. The panel serves the frame only after sign-in and sends API calls to the module only after sign-in. Modules are never downloaded by this program, only loaded from folders you list. **Since 0.31.0 a module runs in its own process under the Node permission model, and since 0.37.0 there is no other way to run one** (the old `"isolateModules": false` now switches all modules off with a warning; see [Encryption and isolation](CONFIGURATION.md#encryption-isolation-and-tls)): it cannot read the data folder or the key folder and gets only the capabilities you grant (`"grant": ["guard"]` next to `path`; the bundled modules get what their `module.json` "needs" asks for). It still has the network, and a module granted `tokens` can read login tokens, so the guarantees in this README cover the core only: list folders you trust. A broken module is skipped with a reason in the log and does not stop the panel. The first module is the R4R bot page (pause, accounts on or off, authenticator status without any secrets), in `r4r/panel-module`.

### Bundled optional modules

Eight pages that ship in `modules/`. Each is off until you run `vsa-idle module enable NAME` (and restart `run`); `module disable NAME` removes it again, and deleting its folder from the program does no harm to the core. Each runs in the sandbox (own process, no access to the data or key folder). They get no login token, password, cookie or key; three of them get a read-only view through a capability that you do not have to grant by hand when you use `module enable`.

| Name | What it does | Capability | Network |
|---|---|---|---|
| `rotation-presets` | library of rotation presets, diff, snippet, export and import | none | none |
| `steam-store-explorer` | search the public store, game details, your own tags | none | `store.steampowered.com` |
| `farm-insights` | drops left over time, estimates, anomalies | `farmRead` | none |
| `stats-studio` | reports and charts from the statistics | `statsRead` | none |
| `account-diary` | timeline of account states, gaps shown as gaps | `accountStatusRead` | none |
| `resource-history` | memory, CPU and load of this machine over time | none | none |
| `steam-news-watch` | news and update posts of games you list | none | `api.steampowered.com` |
| `card-market-watch` | experimental price watch of a few cards | none | `steamcommunity.com` |

### Module manager, your own modules and the safety check

The **Module manager** page of the panel lists every module (built in, shipped with the program, added by you), whether it is switched on and running, what it asks for, which hosts it declares and what the safety check found. Switching on or off edits `modules` in `config.json`; a restart applies it. A module is **off until you switch it on** (that is why only the ones you enabled run; on a small server each sandboxed module costs about 40 MB, so enable only what you use).

**What a module from outside can ask for (0.42.0).** Only `farmRead`, `statsRead` and `accountStatusRead` (read-only views). It gets its own account ids, neutral labels (`Account xxxx`; your profile names only with `"sharePersonaNames": true` in its `modules` entry) and never a login, SteamID, token, cookie, Guard secret or a way to renew a session. The host answers only the listed calls.

**System sandbox (0.41.0).** A module that does not ship with this program starts only inside a system-level sandbox: on Linux that is bubblewrap (`sudo apt install bubblewrap`), proved on your machine by a self-test (`vsa-idle sandbox check`). Inside it the module has no network, no view of other processes, no home folder and no keys. Without a working sandbox (also on Windows and macOS for now) such a module stays off and the reason is shown; the Node permission model is only a second layer. The built-in modules are not covered by this step. **The bubblewrap path has not been run by the author yet.**

**Documentation and release gate (0.101.0).** Install guides for every system are in [docs/INSTALLATION/](docs/INSTALLATION/README.md); there is **no Windows or macOS installer** (those need a build machine and a signing certificate), so those systems run from source, and Docker was never built or run by the author. `vsa-idle release-gate` says how far this version may be released; the answer today is in [docs/PUBLIC-READINESS-REPORT.md](docs/PUBLIC-READINESS-REPORT.md) (generated, no score, every NOT RUN item listed). **Delivery to your own address (0.101.0):** `vsa-idle destination add NAME URL --events E --yes` lets a bundled module you granted `deliver` (today only Local Integration Bridge) send signed messages to that address, nothing else; the address is sealed, Strict Offline blocks it. See [docs/MODULES.md](docs/MODULES.md).

**Writing a module (0.100.0).** `vsa-idle module create FOLDER` makes a small project with no permissions, `vsa-idle module-kit check FOLDER --run` tries it against invented accounts, `vsa-idle module pack FOLDER OUT.zip [--key PEM]` builds a zip with a provenance file (and an optional Ed25519 signature) and `vsa-idle module verify-pack FILE.zip --extract DIR` checks a package before you add it. A module added from a folder can ask only for the three read-only views, and a scan or a signature is not a proof that it is safe. The guide is in `docs/MODULE-DEVELOPMENT/` and five tested examples are in `extras/module-examples/` (not installed by Core).

Every module is checked **before it starts**, at every start, by a static scan of its files (`src/module-scan.js`). A module with a blocking finding does not start. Blocked: asking for `tokens` or `guard`, native code, folders outside its own, symbolic links, `node_modules`, minified or unreadable code, computed `require`, `child_process`, `eval`, `Function`, the names of this program's secret files or of Steam secrets, hosts it does not declare, plain `http`, local addresses, and in the page part `fetch`, browser storage, `innerHTML` and direct calls to the panel API. **The scan is not a proof of safety**: it cannot see what code does at run time and a determined author may get past it. The sandbox (own process, permission model) is the second layer and it does **not** restrict the network.

Adding your own module is done on the machine, never in the panel (a stolen panel session must not be able to bring in code):

```
vsa-idle module scan FOLDER          # only shows what the check finds
vsa-idle module add FOLDER [--grant farmRead,statsRead]   # scans, shows, asks for "yes", copies, approves the exact files
vsa-idle module approve NAME         # after you changed the files yourself
vsa-idle module remove NAME [--purge]
```

A module you added starts only while its files are exactly the ones you approved. **Breaking change:** a module that was listed by path in `config.json` before 0.36.0 (and is not one of the program's own) is not started until you run `vsa-idle module approve` for it (it has to be in `modules-installed` first: use `module add`). The limit of 8 modules stays.

### Local API

A read-only API for other programs on the same machine: `GET /api/v1/status`, `/accounts`, `/farming`, `/stats/summary?days=N` and `/openapi.json`, on the panel address, with `Authorization: Bearer vsa_...`. Make tokens on the **API** page or with `vsa-idle api token create LABEL [--days N]` (shown once; only a SHA-256 is stored; 90 days by default, 365 at most, 10 at once; `api token list`, `api token revoke ID`). The panel's own sign-in does not open the API and an API token does not open the panel. No account name, Steam ID, token, cookie or key is in any answer; no CORS headers; 60 requests a minute per token. `vsa-idle api openapi` prints the description. Checked by tests with a fake data source; **not tried against a real program that uses it.**

Modules that keep data use `<data dir>/modules/<id>/` (it is part of nothing else: back it up with the rest of the data folder if you want it). The sandbox limits files, not the network: a module can reach the internet, which is why the modules above talk only to the hosts in the table, through one shared client with an allowlist. The Steam sources of the store, news and market modules are public but unofficial or unverified; each of those pages has a **Check the source** button that shows what really comes back. The module pages are translated into Polish; other languages show English.

### 2FA page (built in)

The **2FA** tab is part of the panel. It does two things:

- **Codes.** One tile per account that has an authenticator stored on this machine, named by its public Steam profile name (never the login). The code is **not shown**: **Copy code** asks the program for the current code of that one account, puts it on the clipboard and forgets it. The code is made on the machine that runs the program from its clock; the secret, the login and the password never go to the page. Anyone signed in to the panel can copy the codes, so keep the panel token and password safe.
- **Set up Steam Guard.** For an account that has a saved login token (signed in on the **Add account** page) and no authenticator, **Set up** signs the account in with that token (no password), asks Steam to add a mobile authenticator, saves the new secret in a *pending* file at once, and finishes when you type the activation code that Steam sends by SMS or e-mail. This one-time activation code is the only thing typed on this page; Steam passwords and the Guard codes used for signing in are still never typed in the panel. Steam needs a phone number or confirmed e-mail on the account.

**Where the secrets live:** in `~/.config/r4r/steam-2fa.json` (mode `600`) of the machine that runs the program, the same file the Rep4Rep bot uses for unattended re-login. On a VPS that is the server, on your own computer it is the computer; the panel only reads and writes the machine it runs on. **Back this file up** (it also holds the revocation code). With the hardened systemd unit, `ReadWritePaths` must include `~/.config/r4r` (the unit in `deploy/systemd` does). Signing the account in for the set-up can briefly knock its idle session off Steam; it reconnects by itself. Accounts that exist only in the Rep4Rep bot (no login token) are not offered here; use `npm run 2fa:enroll` in the `r4r` folder for them. **Not checked against a live Steam account by the author**: the set-up path was tested with fake Steam clients, so try it first on an account you can afford to lock out.
