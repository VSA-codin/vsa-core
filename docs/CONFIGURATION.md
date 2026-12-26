<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Configuration

Settings live in `config.json` in the data folder. The file is optional: without it the defaults apply. A complete example is [config.example.json](../config.example.json); every key is explained in the README, section "Configuration".

Top-level groups: `persona`, `accounts`, `idle`, `farm`, `web`, `ui`, `accountSettings`, `notify`, `backup`, `freeGames`, `modules`.

## Change it safely

1. Edit a copy.
2. `vsa-idle config preview FILE` shows what would change.
3. `vsa-idle config apply FILE` validates, writes atomically and keeps an undo.
4. `vsa-idle config history`, `vsa-idle config rollback [ID]`.

A change to most settings applies after a restart; the panel says so where it matters.

## Environment variables that matter

| Variable | Effect |
|---|---|
| `VSA_IDLE_DIR` | data folder |
| `VSA_KEY_DIR` | folder of the Vault keys |
| `VSA_IDLE_WEB`, `VSA_IDLE_WEB_HOST` | turn the panel on, and its address (Docker uses them) |
| `VSA_STRICT_OFFLINE=1` | the same as `--offline` or `"strictOffline": true`: no connection to anything outside the machine, in the program and in modules |

## Fewer modules running at once: `"lazyModules": true`

Every module runs in its own process, about 38 MB each (about 36 MB of that is Node itself). On a small server that adds up.
With `"lazyModules": true` (off by default) a module's process starts at the first request to it (opening its page), and is ended after
10 minutes without requests. The next request starts it again. Modules that do work between requests (they set a timer: for example
Account Diary, Resource History, Farm Insights, Card Market Watch, Steam News Watch, Farm Intelligence, Hosting Advisor) are
recognised by their code and always keep running, because stopping them would change what they do. Isolation is the same either way.
The Oversight page shows "Not running." for a module that is waiting. Restart the Core after changing the setting.

## Things that are not in `config.json`

- Where modules may deliver messages: `vsa-idle destination` (address sealed; see [MODULES.md](MODULES.md)).
- Folders modules may read: `vsa-idle file-root`.
- Which module may do what: `vsa-idle module` and the panel's module page (grants are per module, hash-approved).
