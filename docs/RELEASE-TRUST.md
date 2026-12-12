<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Release trust: what is and is not protected (spec 12.49, 12.50)

Status: **PARTIAL. Signed releases and role separation (TUF, four-eyes) are BLOCKED**; only hash-based checks exist.

## What exists today
- `integrity-manifest.json`: SHA-256 of every shipped file, checked by `doctor` and before an update is applied.
- `scripts/build-release.js`: a deterministic zip writer (same files, same bytes on the same Node/zlib) and an unsigned `*.provenance.json`.
- `release-log.json` and `vsa-idle release-log verify [--anchor HASH]`: an append-only chain of releases.
- Offline update (`airgap-update`): strict zip reading, `VSA_EXPECT_SHA256` for a hash you got from another place, and rollback protection against older versions.
- `supply graph|sbom|licenses|notices` and `vuln import|check`: what is inside and what is known to be wrong with it (database imported by you).

## What it does NOT give you
- No signature on a release. A hash that arrives with the zip proves only that the zip was not damaged in transit. It does not prove who made it. The anchor (a last-entry hash or SHA-256 you hold from another channel) is the part that carries trust, and you have to keep it.
- No second person confirming a release (four-eyes), no separate keys for "who may publish" and "who may say what is current", no protection against a stolen publisher key, a freeze or a rollback by a mirror beyond the version check.
- A log stored inside the release proves nothing against a malicious release. Only a copy elsewhere helps.
- Reproducible bytes need the same Node/zlib. Another Node version can give a different zip hash for identical files; compare `manifestSha256` first.

## Why it stops here
Signing and key roles need an infrastructure decision (where keys live, who holds them, how a compromise is recovered) and a vetted implementation. This project does not write its own cryptography. The recommended route is the TUF specification via the `tuf-js` library (from the sigstore project), with root/targets/snapshot/timestamp roles and an offline root key. That needs an owner-run repository to host metadata. Nothing in this code claims to be TUF.

## Shortest next step
1. Decide who publishes and where the metadata is hosted.
2. Add `tuf-js` as a dependency (listed in the SBOM, license-checked), verify a downloaded update against it before `airgap-update` unpacks.
3. Keep the unsigned hash path as a documented fallback for offline use.
