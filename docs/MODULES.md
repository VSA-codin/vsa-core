<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Modules

Modules add pages to the panel. Two ship in this repository and both are off until you turn them on with `vsa-idle module enable NAME` (then restart the service): `r4r` (the Rep4Rep comment bot page) and `twofa` (the 2FA page).

## How modules work

A module adds one page to the panel. The R4R page ships in this project; turn it on with one command (it only adds the folder to `config.json`, restart `run` afterwards):

```
vsa-idle module enable r4r      # also: twofa; module disable r4r, module list
```

Any other module folder is listed by absolute path in `config.json` (at most 8):

```json
"modules": [ { "path": "/absolute/path/to/a/module-folder", "options": { } } ]
```

A module folder holds `module.json` (`id`, `title`, `version`, `entry`, `view`), a server script exporting `create({ options, log, dataDir })` that returns `{ handle({ method, route, body }) }`, and a view script that calls `window.vsaCore.registerModule({ id, render(container, api) })`. The panel serves the view from its own address under the same strict content policy and sends API calls to the module only after sign-in. Modules are never downloaded by this program, only loaded from folders you list. **A module runs inside the panel process with the same rights, so the guarantees in this README cover the core only: list folders you trust.** A broken module is skipped with a reason in the log and does not stop the panel. The first module is the R4R bot page (pause, accounts on or off, authenticator status without any secrets), in `r4r/panel-module`.

### 2FA page (opt-in module)

`vsa-idle module enable twofa` (restart `run` afterwards) adds a **2FA** tab to the panel. It does two things:

- **Codes.** One tile per account that has an authenticator stored on this machine, named by its public Steam profile name (never the login). The code is **not shown**: **Copy code** asks the program for the current code of that one account, puts it on the clipboard and forgets it. The code is made on the machine that runs the program from its clock; the secret, the login and the password never go to the page. Anyone signed in to the panel can copy the codes, so keep the panel token and password safe.
- **Set up Steam Guard.** For an account that has a saved login token (signed in on the **Add account** page) and no authenticator, **Set up** signs the account in with that token (no password), asks Steam to add a mobile authenticator, saves the new secret in a *pending* file at once, and finishes when you type the activation code that Steam sends by SMS or e-mail. This one-time activation code is the only thing typed on this page; Steam passwords and the Guard codes used for signing in are still never typed in the panel. Steam needs a phone number or confirmed e-mail on the account.

**Where the secrets live:** in `~/.config/r4r/steam-2fa.json` (mode `600`) of the machine that runs the program, the same file the Rep4Rep bot uses for unattended re-login. On a VPS that is the server, on your own computer it is the computer; the panel only reads and writes the machine it runs on. **Back this file up** (it also holds the revocation code). With the hardened systemd unit, `ReadWritePaths` must include `~/.config/r4r` (the unit in `deploy/systemd` does). Signing the account in for the set-up can briefly knock its idle session off Steam; it reconnects by itself. Accounts that exist only in the Rep4Rep bot (no login token) are not offered here; use `npm run 2fa:enroll` in the `r4r` folder for them. **Not checked against a live Steam account by the author**: the set-up path was tested with fake Steam clients, so try it first on an account you can afford to lock out.
