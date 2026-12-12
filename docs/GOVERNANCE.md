<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Governance (spec 12.52)

Status: **PARTIAL. Written down for a single maintainer; items marked OWNER DECISION are not decided.**

- Maintainer: the project owner (single). Decisions about scope, releases and what counts as a security fix are theirs.
- Hard rules that a change must not break (tests enforce most): no telemetry; no cloud service; no VSA accounts; no own cryptography; isolation of accounts and modules is not weakened; no claim of "safe" or "ban-proof".
- Changes: every behaviour change has a test; a new connection or stored file updates `data-flows.json` / `data-inventory.json` / `privacy-changes.json` (tests fail otherwise); an accepted gap goes in `security-exceptions.json` with an expiry.
- Modules: third-party modules are quarantined by default and run with only the capabilities you grant (`capabilities`). A module is never trusted because of its author.
- OWNER DECISION: license of the project; contribution policy and DCO/CLA; code of conduct; who may become a second maintainer; how a maintainer is removed; public roadmap process; trademark use of the name.
- No foundation, no legal entity is claimed.
