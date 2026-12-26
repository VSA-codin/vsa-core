<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Maintainer continuity (spec 15, VSA Maintainer Continuity)

Status: **PARTIAL. Written for a single maintainer. Items marked OWNER DECISION are not decided and are not invented here.**

What exists so that someone else can take over:
- `docs/HANDOFF.md`: how the program is built, tested and deployed.
- `docs/MASTER-IMPLEMENTATION-MATRIX.md` and `docs/HARDENING-STATUS.md`: what is done, partial, missing or blocked.
- Deterministic release build (`scripts/build-release.js`) with a provenance file, and `docs/RELEASE-TRUST.md`.
- `docs/RECOVERY.md` and `docs/DISASTER-RECOVERY.md`: how the owner's data and keys are recovered.
- `npm test` and `vsa-idle doctor --deep` as the acceptance check for any change.

What a successor needs from the current maintainer (to do outside the repository):
- access to the source repository and its release page;
- the signing/approval material for releases, if any is used (OWNER DECISION: none is described in this repository);
- the contact address for security reports named in `SECURITY.md`.

OWNER DECISION, not decided: who the second maintainer is, how access is passed on or withdrawn, what happens if the maintainer is unreachable for a long time (for example a named person who may archive the project), and where the project lives afterwards. No foundation or legal entity is claimed.
