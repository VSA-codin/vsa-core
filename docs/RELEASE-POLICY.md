<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Release channels, versions, support and deprecation

Status: a proposed policy for a single-maintainer project, for the owner to confirm. Nothing here is automated: **the program does not update itself and does not check for updates.** You choose a version and install it by hand ([INSTALLATION/UPGRADE.md](INSTALLATION/UPGRADE.md)), so no channel can be switched on for you.

## Channels (how a release is labelled)

| Channel | Meaning |
|---|---|
| Nightly / Development | the repository head; may break; for developers |
| Alpha | early; limited platforms; features may change; the current state of the project |
| Beta | features frozen for regression and usability tests |
| Release Candidate | a candidate for Stable with no known P0 problem and no open critical regression |
| Stable | passed every required gate in [PUBLIC-READINESS-REPORT.md](PUBLIC-READINESS-REPORT.md) on real, clean systems |

The gate that decides is `vsa-idle release-gate`. A release is never labelled above what that report allows, and a failing P0 item forbids Stable.

## Versions and compatibility

- The program version follows semantic versioning in spirit while it is below 1.0: a minor version may change behaviour; the CHANGELOG says what.
- The local API is `/api/v1` and is read-only; the module SDK is `MODULE_API` 1 with its own SDK version. A change to a permission or to the API is made only in a new minor version and is named in the CHANGELOG ([MODULE-DEVELOPMENT/API.md](MODULE-DEVELOPMENT/API.md), "Compatibility"). That is the whole promise: there is no automatic compatibility layer, and a module may need a new `core.min` after such a change.
- Data formats are migrated with a copy of the old files kept (the last 3).

## Support

One maintainer, no support contract. Fixes go into the newest version; older versions get no fixes. Supported systems and their real state: [SUPPORTED-PLATFORMS.md](SUPPORTED-PLATFORMS.md). Known limitations: README, "What it does not do yet", and [HARDENING-STATUS.md](HARDENING-STATUS.md).

## Deprecation

A command, setting or capability that will be removed is named in the CHANGELOG and, where the program can tell, in a warning, at least one minor release before it goes.
