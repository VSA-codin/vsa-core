<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Running from source

This is the base of every other guide. On Windows and macOS it is the only way today.

```bash
git clone https://github.com/VSA-codin/vsa-idle.git
cd vsa-idle
npm ci --omit=dev
node bin/vsa-idle.js doctor
node bin/vsa-idle.js login
node bin/vsa-idle.js run --dry-run
node bin/vsa-idle.js run
```

Use `node bin/vsa-idle.js` wherever other pages say `vsa-idle`. To get the short command, run `npm link` inside the folder (it links `bin/vsa-idle.js` as `vsa-idle`).

## Where things are stored

- Data: `~/.config/vsa-idle/` (Linux, macOS), `%APPDATA%\vsa-idle\` (Windows), or the folder in `VSA_IDLE_DIR`.
- Keys that seal tokens, passwords and sessions: `~/.config/vsa-keys` or `VSA_KEY_DIR`. They are **not** in a backup, on purpose: a copy of your data folder alone cannot be opened.

## Tests (optional, for developers)

`npm install` (with the dev tools) and `npm test` run the whole suite. A pass means the code does what the tests say; it does not mean Steam accepts it. Nothing in this project has been verified against the live Steam network by the author for every feature; see [VERIFY.md](../VERIFY.md).
