<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Module API (SDK 1)

The contract between a module and Core. The code is `src/module-sdk.js`; the JSON Schema of the manifest is `docs/module-manifest.schema.json` and is generated from it (a test fails if they differ). SDK 1 is the first and only version; a module says `"sdk": 1`.

## module.json

| Field | Rule |
|---|---|
| `id` | 2 to 24 characters: lower-case letters, digits, `-`, starting with a letter. The folder name of a package equals it |
| `title` | 1 to 40 characters |
| `version` | semantic version, `1.2.3` or `1.2.3-beta.1` |
| `author` | 1 to 60 characters |
| `description` | 1 to 200 characters (required to pack) |
| `license` | an SPDX identifier such as `MIT` (required to pack) |
| `sdk` | `1` (required to pack) |
| `core` | `{ "min": "0.100.0", "max": "0.100.5" }`; `min` required to pack; a missing range is shown as "not stated", never as "compatible" |
| `entry`, `view` | plain `.js` file names in the module folder; default `server.js`, `view.js` |
| `needs` | the permissions you ask for; empty by default |
| `sandbox` | `{ "read": [], "write": [], "data": true }`; `data: true` gives you your own data folder. A module added from a folder may not use `write` or read outside its folder |
| `network` | only with `needs: ["network"]`: `{ "hosts": [...], "reason": "...", "endpoints": [...] }`; at most 8 plain host names (no address, wildcard or port), `reason` up to 200 characters |

Unknown extra keys are ignored by Core.

## Permissions (`needs`)

| Name | Kind | Community module | What it gives |
|---|---|---|---|
| `accountStatusRead` | read | yes | `list()`: opaque account id, label, status |
| `farmRead` | read | yes | `list()`: per account, mode, games, drops left |
| `statsRead` | read | yes | `summary({ days })`: daily minutes, 1 to 90 days |
| `resourceRead` | read | no | `profile()`, `snapshot()`: memory, load, disk figures |
| `fileRead` | read | no | `roots()`, `list(root, rel)`, `read(root, rel, offset, length)` for folders the owner added with `file-root add` |
| `events` | brokered | no | `publish(type, data)` (three public types, 30 a minute), `recent({ type, limit })` (public types only) |
| `network` | brokered | no | `request(endpoint, params)` for endpoints your manifest declares, hosts the owner granted |
| `deliver` | brokered | no | `list()` names and allowed events of the destinations the owner added; `send(name, { body, headers })` sends a JSON message (8 KB) you built and signed; you get `{ status, ok }` only, never an address or an answer body. Not available to a module from outside the program |

The owner gives each permission separately (`module approve ID --grant LIST`) and can withdraw it (`module revoke`). A module never receives a login name, Steam ID, token, cookie, Guard secret or vault key: there is no permission that gives one.

## server.js

```js
function create({ options, log, moduleData, accountStatusRead, farmRead, statsRead, ... }) {
  return { handle({ method, route, body }) { /* answer plain JSON */ }, stop() {} };
}
module.exports = { create };
```
* Capabilities you did not ask for or were not granted are `null` or absent: keep working without them.
* `handle` is called once per request of the page. `method` is `GET` or `POST`; `route` is a short name; `body` is an object.
* The answer must be plain JSON within the size limits; Core refuses anything else. Throw an error with a `status` (400, 404, 405, 503...) to answer an error.
* `moduleData` is a folder only you can write. Nothing outside it.
* A module may use only the Node modules the scanner lists: `path crypto os util url events stream zlib buffer string_decoder timers assert querystring fs` (and `http`/`https`, which a community module cannot use for the network anyway).

### The helpers (`src/module-sdk.js`)

`router(table)` builds `handle` from `{ GET: { name: fn }, POST: { name: fn } }`: an unknown route is 404 (including `__proto__` and `constructor`), a known route with another method is 405, the body is always an object. `httpError(status, message)` makes an error with a status. `module create` copies both into your folder as `sdk-lite.js`.

## view.js

```js
window.vsaCore.registerModule({ id: 'my-module', render(container, api) { ... } });
```
`api.get(route)`, `api.post(route, body)` talk to your `server.js`; `api.el(tag, class, text)` makes an element; `api.t(text)` translates text if you gave `translations`. Write text with `textContent`.

## Limits Core applies to every module

Request and answer size, request time, requests per minute and events per minute are limited by Core, not by you. A module that is too slow or crashes is stopped and the panel shows it; it cannot take Core down.

## Compatibility

`vsa-idle module verify-pack` compares your `core.min` / `core.max` with the running Core. A module without a range is allowed but flagged. Core removes or changes a permission only in a new minor version and says so in `CHANGELOG.md`; when that happens, raise `sdk` and `core.min` and release a new version, which needs a new approval from the owner (a changed file means "approve again").
