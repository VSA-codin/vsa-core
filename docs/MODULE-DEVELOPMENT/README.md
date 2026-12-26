<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Writing a module for VSA Core

A module is a small folder of plain files that adds a page to the panel and, if you ask for it and the owner agrees, reads a few read-only views of Core. It does not change Core, it does not see secrets, and the owner can switch it off or remove it at any time.

This guide is for someone who knows basic JavaScript. You do not need to know how Core works inside.

| You want to | Read |
|---|---|
| Make a first module today | [QUICKSTART.md](QUICKSTART.md) |
| Know exactly what `module.json`, `server.js` and `view.js` may contain | [API.md](API.md) |
| Understand what a module can never do, and test that | [SECURITY.md](SECURITY.md) |
| Pack, sign and publish a module | [PUBLISHING.md](PUBLISHING.md) |

## The short version

```
vsa-idle module create my-module           # a project with NO permissions
node my-module/test/module.test.js         # your own checks
vsa-idle module-kit check my-module --run  # scan + run against invented accounts
vsa-idle module pack my-module my-module-0.1.0.zip
vsa-idle module verify-pack my-module-0.1.0.zip --extract ../check
vsa-idle module add ../check               # the owner reads the result and types "yes"
```

## What a module is made of

| File | Needed | What it is |
|---|---|---|
| `module.json` | yes | name, version, license, the Core versions it works with, the permissions it asks for, its network hosts |
| `server.js` | yes | the logic; runs in its own process in the system sandbox |
| `view.js` | yes | the page; runs in a sandboxed frame (a module without a page gets a one-line page) |
| `privacy.json` | yes (guide rule) | what it reads, stores, keeps, exports and deletes |
| `permissions.json` | yes (guide rule) | the same permissions as `module.json`, with the reason for each |
| `README.md`, `LICENSE`, `CHANGELOG.md`, `SECURITY.md` | yes (guide rule) | for the people who install it |
| `test/` | yes (guide rule) | your checks |
| `package.json` | optional | scripts only. A module added from a folder may not bring packages, so there is no lock file to keep |

"Guide rule" means `module create` writes it and `module pack` / `module verify-pack` warn when it is missing; the scanner at install time looks at the code and the manifest.

## Three kinds of module, and what you can really publish

* **Community module** (a folder the owner adds with `module add`): may hold only `farmRead`, `statsRead` and `accountStatusRead`. No network, no file access, no events, no extra write folder. This is what you can publish for other people today.
* **Bundled module** (ships inside Core): may also hold `resourceRead`, `fileRead`, `events`, `network` and `deliver`, and uses the Network Broker for hosts the owner grants. Only the maintainer can add one, by a change to Core. The examples for levels 3 and 4 are of this kind; `module create --maintainer` writes them, and they run in the kit.
* **Core service**: not a module. A shared mechanism in Core (event bus, brokers).

## Examples

`extras/module-examples/` has five complete, tested examples, from nothing to a module with a local file and export:

1. `hello-module`: a page and one route, no permissions.
2. `read-only-stats`: two read-only views.
3. `event-driven`: reads recent public events and publishes one (bundled-only).
4. `network-enabled`: one Network Broker endpoint for one declared host (bundled-only).
5. `local-storage`: a small local file with export, import and wipe.

They are not installed or started by Core. They use only invented data.

## Honest limits

* A scan, a hash approval or a green test does not mean a module is safe. Read the code before you install someone else's module.
* `module-kit check --run` runs your code in the kit's own process, **not** in the system sandbox. Escape tests are Core's own (`vsa-idle sandbox check`, `test/module-host.test.js`).
* Nothing has been tested here against a real Steam account. Examples use invented accounts.
* A module cannot be pushed an event. It can ask for the newest public ones (bundled-only).
