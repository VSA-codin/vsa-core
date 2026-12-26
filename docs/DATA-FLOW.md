<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Data flow (spec 12.6)

Run `vsa-idle data-flow` for the current table. Source: `src/flow.js`.

| Class | Examples | Modules | Leaves the machine | Log |
|---|---|---|---|---|
| Public | game names, appids, public store data | yes | only through the Network Broker catalog | yes |
| Internal | local statistics of this installation | read-only capabilities | no | counts only |
| Private | masked labels, profile names, account history and settings | masked labels and opaque ids | no (the broker refuses it) | redacted |
| Sensitive | SteamIDs, account ids, logins, IP addresses, session data | bundled modules with `sessions` only | no | redacted |
| Secret | tokens, cookies, keys, Steam Guard secrets and codes | never | no | never |

Doors (sinks) and the highest class each accepts: `broker` = Public, `module-result` = Private, `api` = Private.
`sessions`, `twofa` and `profileNames` are exempt from the module-result door: they exist for the modules that ship with the program and never reach the broker door.

What this is not: the class of a value is found by pattern. A secret in a shape nobody listed passes. The structural rules (no capability returns a secret to a module; the broker takes only catalog parameters; a module from outside has no network at all) are the first line. Explicit exports (backup, anonymised report) are functions you start yourself and are not filtered by these doors.
