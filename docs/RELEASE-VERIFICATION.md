<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Verifying a release

What you can check today, and what you cannot.

## Can check

1. **Hash**: compare the SHA-256 of the zip with a value you got from a different place than the zip (`sha256sum FILE`).
2. **Before installing**: `vsa-idle update-check FILE.zip --sha256 HASH` reads the zip strictly, checks the structure, the manifest and the version (no network, nothing is run or installed).
3. **After installing**: `vsa-idle integrity` and `vsa-idle doctor` compare every shipped file with `integrity-manifest.json`.
4. **History**: `vsa-idle release-log verify --anchor HASH` checks the append-only chain of releases against a last-entry hash you hold from elsewhere.
5. **Contents**: `vsa-idle supply sbom` and `vsa-idle supply licenses` list what is inside.

## Cannot check (BLOCKED)

There is no signature on a release. A hash that arrives next to the zip proves the zip was not damaged, not who made it. Signed releases and separate publisher roles need keys and a place for metadata that the owner has not set up. See [RELEASE-TRUST.md](RELEASE-TRUST.md).

## A module package

`vsa-idle module verify-pack FILE` checks a module package made with `module pack` (hashes, strict zip reading, and the detached Ed25519 signature when one is given with the public key you trust).
