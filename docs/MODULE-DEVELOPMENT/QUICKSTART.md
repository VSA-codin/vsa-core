<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Quick start: your first module

Time: about 15 minutes. You need Node.js (the version in `package.json` "engines" of VSA Core) and a copy of VSA Core. Nothing here uses a real Steam account or a real token. Replace `vsa-idle` with `node bin/vsa-idle.js` if the command is not on your PATH.

Each step says what you should see and what usually goes wrong.

## 1. Check Node

```
node --version
```
Expect a version number at or above the one VSA Core requires. If the command is not found, install Node from nodejs.org and open a new terminal.

## 2. Make the project

```
vsa-idle module create hello-vsa --id hello-vsa --name "Hello VSA" --description "My first module" --author "Your Name" --core-min 0.100.0
```
(Leave out the options in a terminal and the command asks the same questions.)
Expect: `Made .../hello-vsa: module.json, server.js, ...` and `The module has NO permissions.`
Wrong: `"id" must be 2 to 24 characters...` means the id has a capital letter, a space or is too long. `The folder is not empty` means the folder already exists with files in it.

## 3. See what was made

| File | Why |
|---|---|
| `module.json` | the manifest: id, version, license, the Core versions it works with, `"needs": []` (no permission) |
| `server.js` | the logic; `create()` returns `{ handle, stop }`; `handle` answers the routes |
| `sdk-lite.js` | a copy of two small helpers (`router`, `httpError`) so the folder stands alone |
| `view.js` | the page |
| `privacy.json`, `permissions.json` | what it reads and stores, and why it asks for each permission |
| `README.md`, `LICENSE`, `CHANGELOG.md`, `SECURITY.md` | for the people who install it; write the real text before you publish |
| `test/module.test.js` | contract and security-contract checks |

## 4. Run your own checks

```
node hello-vsa/test/module.test.js
```
Expect `PASS` on every line and `all passed (these are your own checks, not a security proof)`.

## 5. Run it against the simulator

```
vsa-idle module-kit check hello-vsa --run
```
The simulator is offline and has three invented accounts (`Account 1` to `Account 3`), invented games and no secrets. Expect `PASS` on the scan, the conflict check and the run, and `NOT RUN` on the escape tests (that is Core's job, not the kit's).
Wrong: a `FAIL` on the scan lists what it blocks: a name of a secret file, a call to `child_process`, a web address in the code, a file type other than `.js .json .md .txt .css`.

## 6. Add a read-only route

Open `hello-vsa/server.js`. Add a route to the table:
```js
const table = { GET: { state, ping: () => ({ pong: true }) } };
```
Run step 4 again. The contract test still passes because every answer is plain JSON.

## 7. Add a permission (optional)

Ask for the pseudonymous account status. Edit `module.json` and `permissions.json` so both say `"needs": ["accountStatusRead"]`, then use it in `server.js`:
```js
function create({ accountStatusRead = null } = {}) { ... const list = accountStatusRead ? await accountStatusRead.list() : []; ... }
```
Keep the module working when the permission is not granted: the owner decides, not you. The contract test fails if the two files disagree.

## 8. Show it on the page

`view.js` writes text with `textContent`. It asks its own `server.js` with `api.get('state')` or `api.post('route', body)`. It cannot use `fetch`, cookies, storage or `innerHTML`: the scanner blocks them and the frame would refuse them anyway.

## 9. Pack it

```
vsa-idle module pack hello-vsa hello-vsa-0.1.0.zip
```
Expect the zip, `hello-vsa-0.1.0.provenance.json` and a line with the sha256. Wrong: `not ready to publish` lists the manifest fields you still need (`description`, `license`, `sdk`, `core`).
To sign: `openssl genpkey -algorithm ed25519 -out my-key.pem`, then add `--key my-key.pem`. Keep the key private.

## 10. Verify the package as a user would

```
vsa-idle module verify-pack hello-vsa-0.1.0.zip --extract ../hello-check
```
Expect `PASS` on the reader, folder name, digest, file hashes, scan and manifest, and `NOT RUN` on the signature unless you pass `--public-key`. Nothing is run, installed or sent.

## 11. Install it locally

```
vsa-idle module add ../hello-check
```
Core shows the scan, says what permissions it would get (none unless you add `--grant`), and asks you to type `yes`. Then restart the program (`systemctl restart vsa-idle` on a service install).

## 12. Look at it, then remove it

```
vsa-idle module list
vsa-idle module receipts hello-vsa      # what you approved, with the exact file hash
vsa-idle module remove hello-vsa --purge
```
`--purge` also deletes the data folder of the module.

## 13. Publish

See [PUBLISHING.md](PUBLISHING.md).
