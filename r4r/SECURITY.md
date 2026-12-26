<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Security policy

## Reporting a vulnerability

Please do **not** open a public issue for security problems. Use GitHub's private vulnerability reporting (Security tab -> Report a vulnerability), or contact VSA on Discord: `._vsa`.

## Never post publicly

- Rep4Rep API keys
- `~/.config/vsa-idle/*`, `~/.config/r4r/*`, `~/.config/vsa-keys/*`
- Steam passwords, `shared_secret`, `identity_secret`, revocation codes, cookies, tokens
- Logs or screenshots containing any of the above

## If something leaked

1. **Rep4Rep API key:** create a new key in Settings -> API key (the old one stops working) and set it with `vsa-idle r4r key`.
2. **Steam account:** change the password, revoke and re-create the Steam Guard authenticator if its secrets leaked, and sign out other sessions. Sign the account in again by QR code.
3. **Git history:** removing a file in a new commit does not remove it from history. Rotate the secret first, then clean the history if needed.

More details for the 2FA tools: [steam-2fa/SECURITY.md](steam-2fa/SECURITY.md).

## Design notes

- The built-in bot stores no Steam password, cookie or session: it uses the web session of a running QR-signed account from memory. Its API key and account switches are sealed on disk (`vsa-idle vault status`).
- `npm run 2fa:code` prints only the 5-character code. Whoever can run it on your host can sign in to your accounts, so restrict access to the host and the user account that owns `~/.config/r4r/`.
- No telemetry. The bot contacts Rep4Rep and Steam only.

## Known limitations

- `steamcommunity` (posts the comments) depends on old packages with open advisories; they are listed with a reason and an expiry date in `audit-allowlist.json` and checked by `scripts/audit-gate.js`.
- Comment text comes from other users. Keep the comment filter enabled.
