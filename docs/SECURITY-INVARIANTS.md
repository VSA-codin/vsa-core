<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Security invariants (spec 15, VSA Security Invariants)

An invariant is a condition that must stay true in every version. Each row names the test that fails when it breaks. Run them with `npm test` (the whole set) or `node --test test/guarantees.test.js test/data-governance.test.js`.

| # | Invariant | Test |
|---|---|---|
| I1 | The Steam client is only used to log on/off, play games, set the online state and read the library | `test/guarantees.test.js` "the Steam client is only asked to ..." |
| I2 | No friend, chat, trade, key or group calls exist in the code (except the one panel button for joining the project group) | "no friend, chat, trade, ..." and "joining a group exists in one place only ..." |
| I3 | Only three dependencies: `steam-user`, `steam-session`, `qrcode-terminal` | "the only dependencies are ..." |
| I4 | No child processes, raw sockets or DNS tricks beyond the listed files; the only started process is `systemd-notify` (plus the module host's own Node and the Windows checks) | "the code only loads the Node modules it needs", "the only process the program starts ...", "the module host starts only ..." |
| I5 | The update check only compiles release files: no `vm` run, no child process, no network | "the update check only compiles release files ..." |
| I6 | Only the module loader loads other code, and only folders the owner listed | "the only code that loads other code ..." |
| I7 | The only internet hosts written in the code are the listed ones | "the only internet hosts written in the code ..." and `test/data-governance.test.js` "every internet host named in the code is in the flow map" |
| I8 | Artwork and avatar downloads send no cookies, tokens or account data | "the artwork and avatar downloaders send no cookies ..." |
| I9 | Telegram messages are off by default; only `src/notify.js` talks to Telegram; no token, login or Steam ID goes into a message | "Telegram messages are off by default ...", "the Telegram code never puts a token ..." |
| I10 | Every file the program writes is in the data inventory; every `x.y.0` version states whether it added a connection | `test/data-governance.test.js` (data file names; privacy entries) |
| I11 | Backup contents and the inventory agree on what is sealed and what is included | `test/data-governance.test.js` "\"in backup\" and \"sealed\" ..." |
| I12 | The Vault does not disclose secrets; the broker blocks other hosts; a module cannot go past its capabilities; revocation blocks later calls; a hostile backup is rejected; an update check rejects rollback; privacy exports mask data | `vsa-idle conformance` (contracts in `conformance.json`) |
| I13 | The panel code cannot require the Vault, the data store or the recovery code directly | `test/control-plane.test.js` "contract drift ..." and "ratchet ..." |

What these do not show: that the code is free of other flaws. They are a floor, kept by tests, not a proof.
