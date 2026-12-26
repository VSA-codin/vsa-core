<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Contributing

Thank you for wanting to help. This is a small project with one maintainer, so a short, focused change is easier to review than a large one.

## Before you start

- Security problems: do **not** open a public issue; follow [SECURITY.md](SECURITY.md).
- Anything that adds a connection, a stored file or a new permission needs a discussion first (use the RFC issue template). Rules that a change must not break are in [docs/GOVERNANCE.md](docs/GOVERNANCE.md) and [docs/SECURITY-INVARIANTS.md](docs/SECURITY-INVARIANTS.md): no telemetry, no server of ours, no own cryptography, and the isolation of accounts and modules is never weakened.
- Never put a login, token, Steam ID, cookie or a file from your data folder in an issue, a pull request or a test. Tests use made-up values only.

## Making a change

1. Fork, then `npm ci` and `npm test` on a clean checkout; everything should pass before you begin.
2. Make the change with a test that fails without it.
3. A new stored file updates `data-inventory.json`; a new connection updates `data-flows.json`; both are listed in `privacy-changes.json` for the version. Tests fail if one is missing.
4. Run `npm run check` and `npm test`.
5. Open a pull request using the template. Say what you tested and what you could not test (for example "not run against live Steam").

## Modules

Write a module with the SDK: [docs/MODULE-DEVELOPMENT/README.md](docs/MODULE-DEVELOPMENT/README.md). A module starts with no permission; ask only for what it needs.

## Licence

The project is under the licence in [LICENSE](LICENSE). By sending a change you agree that it is published under it. There is no CLA. (The maintainer has not decided on a DCO; see the open decisions in [docs/GOVERNANCE.md](docs/GOVERNANCE.md).)
