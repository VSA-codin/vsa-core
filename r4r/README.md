<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# R4R shared code

Since VSA Core 0.32.0 the Rep4Rep comment bot is **built into the program** (`src/rep4rep.js`); it is no longer a separate application, module or timer. This folder keeps only what is shared:

- `lib/api.js`: the Rep4Rep API v1 client (`https://api.rep4rep.com/v1`, [docs](https://rep4rep.com/api); the key travels only in the `Authorization` header);
- `lib/comment-filter.js`: skips comment texts with links, downloads and accusations;
- `lib/privacy.js`, `lib/vault.js`: masking of logins and the encryption helper (identical copy of `src/vault.js`);
- `steam-2fa/`: the Steam Guard tools used by the 2FA page (see [steam-2fa/README.md](steam-2fa/README.md)).

How to use the bot: see "Rep4Rep bot (built in)" in the main README (`docs/CONFIGURATION.md`).

## Origin and attribution

This is a VSA-maintained edition of earlier rep4rep bot code:

- Upstream project: [rep4rep/rep4rep-bot](https://github.com/rep4rep/rep4rep-bot) and the community fork [KniferFTW/rep4rep-bot](https://github.com/KniferFTW/rep4rep-bot).
- Service and API: [rep4rep.com](https://rep4rep.com).
- VSA work: the API layer for API v1, the comment filter, the Steam Guard tools, privacy-preserving logs and, in 0.32.0, the move into VSA Core.

MIT-licensed ([LICENSE](LICENSE)); credits and provenance are in [NOTICE.md](NOTICE.md). This is an unofficial tool, not affiliated with Rep4Rep or Valve. Automating Steam accounts may violate Steam's rules and can put your accounts at risk; you use it at your own responsibility.
