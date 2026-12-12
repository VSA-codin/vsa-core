<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Release checklist (spec 34.7)

Generated from `src/release-gate.js` (version 1.0.0). Statuses: PASS (done and documented), FAIL (a problem or it does not exist), NOT RUN, NOT VERIFIED (no evidence), WAIVED (maintainer exception with reason, scope and expiry in `release-waivers.json`). The columns for commit, OS, architecture, runtime, test log and approver are **filled in by the person who runs a check**; a row with an empty approver is not a pass of a human check. Nothing here is summed into a score.

| ID | Item | Status | Version | Commit | OS / arch | Runtime | Log | Approver |
|---|---|---|---|---|---|---|---|---|
| `SRC-LICENSE` | A licence chosen by the owner is in the repository | PASS | 1.0.0 |  |  |  |  |  |
| `SRC-NOTICES` | Third-party notices can be produced from the lockfile | PASS | 1.0.0 |  |  |  |  |  |
| `SRC-LOCK` | package-lock.json is for this version | PASS | 1.0.0 |  |  |  |  |  |
| `SRC-README-STATUS` | README states the status and the known limitations | PASS | 1.0.0 |  |  |  |  |  |
| `SRC-NO-OVERCLAIM` | No document claims what no report supports ("audited", "independently reviewed", "unhackable") | PASS | 1.0.0 |  |  |  |  |  |
| `SRC-SECURITY` | A private way to report a vulnerability and disclosure rules | PASS | 1.0.0 |  |  |  |  |  |
| `SRC-SECRETS-IGNORED` | Runtime and secret files are ignored by git and refused by CI | PASS | 1.0.0 |  |  |  |  |  |
| `SRC-SECRET-TOOL` | A secret scanner for the data folder exists (`vsa-idle scan-secrets`) | PASS | 1.0.0 |  |  |  |  |  |
| `SRC-SECRETS-HISTORY` | No secret, private data or real token in the repository files or in its git history | NOT VERIFIED | 1.0.0 |  |  |  |  |  |
| `SRC-CONTRIB` | CONTRIBUTING, CODE_OF_CONDUCT, GOVERNANCE and issue / PR templates exist | PASS | 1.0.0 |  |  |  |  |  |
| `SRC-OWNER-DECISIONS` | Maintainer roles, review policy, release manager and hand-over are decided | NOT VERIFIED | 1.0.0 |  |  |  |  |  |
| `SRC-ASSETS` | Every file and resource checked for copyright, licence and other people's marks | NOT VERIFIED | 1.0.0 |  |  |  |  |  |
| `SEC-THREAT` | Threat model and data-flow documents are current | PASS | 1.0.0 |  |  |  |  |  |
| `SEC-TESTS` | Tests for the Vault, panel sessions and authorisation, SSRF, DNS rebinding, IPC, sandbox, module frames and the Network Broker exist | PASS | 1.0.0 |  |  |  |  |  |
| `SEC-EXCEPTIONS` | Dependency audit gate, SBOM and an exceptions registry exist | PASS | 1.0.0 |  |  |  |  |  |
| `SEC-SIGNING` | Releases are signed, with provenance and TUF or equivalent | FAIL | 1.0.0 |  |  |  |  |  |
| `SEC-TWO-REVIEWERS` | Critical changes reviewed by at least two people | NOT VERIFIED | 1.0.0 |  |  |  |  |  |
| `SEC-INDEPENDENT` | Independent review of the critical boundaries (Vault, modules, update, panel) | NOT RUN | 1.0.0 |  |  |  |  |  |
| `INST-WINDOWS` | Windows x64 installer (.msi or signed .exe) | FAIL | 1.0.0 |  |  |  |  |  |
| `INST-MACOS` | macOS installer (.pkg or .dmg) with Developer ID and notarisation | FAIL | 1.0.0 |  |  |  |  |  |
| `INST-DEB` | Debian/Ubuntu .deb (signed package or repository) | FAIL | 1.0.0 |  |  |  |  |  |
| `INST-RPM` | Fedora/RHEL .rpm | FAIL | 1.0.0 |  |  |  |  |  |
| `INST-VPS` | Linux VPS: verified tarball or installer CLI, dedicated non-root user | PASS | 1.0.0 |  |  |  |  |  |
| `INST-DOCKER` | Docker Compose bundle and OCI image (multi-arch, signed, SBOM, provenance) | NOT RUN | 1.0.0 |  |  |  |  |  |
| `INST-SOURCE` | Source archive with lockfile, checksum and build instructions | PASS | 1.0.0 |  |  |  |  |  |
| `PLAT-CLEAN-INSTALL` | Clean install on a clean machine (per SUPPORTED platform) | NOT RUN | 1.0.0 |  |  |  |  |  |
| `PLAT-DOCTOR-DEEP` | First start and `doctor --deep` (per SUPPORTED platform) | NOT RUN | 1.0.0 |  |  |  |  |  |
| `PLAT-ACCOUNT-ADD` | Adding an account in a controlled environment (per SUPPORTED platform) | NOT RUN | 1.0.0 |  |  |  |  |  |
| `PLAT-BACKUP-RESTORE` | Backup, verify and restore on that platform (per SUPPORTED platform) | NOT RUN | 1.0.0 |  |  |  |  |  |
| `PLAT-UPGRADE-ROLLBACK` | Upgrade from the previous version and rollback (per SUPPORTED platform) | NOT RUN | 1.0.0 |  |  |  |  |  |
| `PLAT-UNINSTALL` | Uninstall and what happens to the data (per SUPPORTED platform) | NOT RUN | 1.0.0 |  |  |  |  |  |
| `DOC-GUIDES` | Guides for Windows, macOS, Linux, VPS, Docker and source; upgrade, uninstall, troubleshooting | PASS | 1.0.0 |  |  |  |  |  |
| `DOC-RECOVERY` | Backup / restore, disaster recovery, FAQ, glossary | PASS | 1.0.0 |  |  |  |  |  |
| `DOC-REFERENCE` | Configuration, module list, supported platforms, release verification, release policy | PASS | 1.0.0 |  |  |  |  |  |
| `DOC-API` | API reference with an OpenAPI document equal to the code | PASS | 1.0.0 |  |  |  |  |  |
| `DOC-COMMANDS` | Every command shown in the user documentation exists (test/install-docs.test.js) | PASS | 1.0.0 |  |  |  |  |  |
| `DOC-WALKTHROUGH` | A person who does not know the project followed the install guide on a clean system and reported blocking places | NOT RUN | 1.0.0 |  |  |  |  |  |
| `DOC-BEGINNER-NODE` | A beginner does not have to guess which Node to install, where Docker comes from, which command to run as root, or where the Vault is | NOT VERIFIED | 1.0.0 |  |  |  |  |  |
| `BEG-01` | Beginner step 1: Open GitHub Releases | NOT RUN | 1.0.0 |  |  |  |  |  |
| `BEG-02` | Beginner step 2: Download the installer for their system | FAIL | 1.0.0 |  |  |  |  |  |
| `BEG-03` | Beginner step 3: Verify where it came from by the instructions | FAIL | 1.0.0 |  |  |  |  |  |
| `BEG-04` | Beginner step 4: Run the wizard | FAIL | 1.0.0 |  |  |  |  |  |
| `BEG-05` | Beginner step 5: See what is already there and what is missing | PASS | 1.0.0 |  |  |  |  |  |
| `BEG-06` | Beginner step 6: Approve installing the missing parts | FAIL | 1.0.0 |  |  |  |  |  |
| `BEG-07` | Beginner step 7: Configure without editing many files | NOT VERIFIED | 1.0.0 |  |  |  |  |  |
| `BEG-08` | Beginner step 8: Start and open the local panel | NOT VERIFIED | 1.0.0 |  |  |  |  |  |
| `BEG-09` | Beginner step 9: Add an account as documented | NOT VERIFIED | 1.0.0 |  |  |  |  |  |
| `BEG-10` | Beginner step 10: Make and verify a backup | PASS | 1.0.0 |  |  |  |  |  |
| `BEG-11` | Beginner step 11: Find update, uninstall and recovery instructions | PASS | 1.0.0 |  |  |  |  |  |
| `MOD-01` | Module author step 1: Find the Quickstart | PASS | 1.0.0 |  |  |  |  |  |
| `MOD-02` | Module author step 2: Run the module generator | PASS | 1.0.0 |  |  |  |  |  |
| `MOD-03` | Module author step 3: Understand the manifest and capabilities | PASS | 1.0.0 |  |  |  |  |  |
| `MOD-04` | Module author step 4: Run the offline simulator | PASS | 1.0.0 |  |  |  |  |  |
| `MOD-05` | Module author step 5: Build a module without real Steam accounts | PASS | 1.0.0 |  |  |  |  |  |
| `MOD-06` | Module author step 6: Run tests and validation | PASS | 1.0.0 |  |  |  |  |  |
| `MOD-07` | Module author step 7: See the permissions and the data a module needs | PASS | 1.0.0 |  |  |  |  |  |
| `MOD-08` | Module author step 8: Pack and verify it | PASS | 1.0.0 |  |  |  |  |  |
| `MOD-09` | Module author step 9: Publish a version in their own repository | PASS | 1.0.0 |  |  |  |  |  |
| `MOD-10` | Module author step 10: Submit metadata to a Community Hub | FAIL | 1.0.0 |  |  |  |  |  |
| `MOD-11` | Module author step 11: Update with compatibility and security policy | PASS | 1.0.0 |  |  |  |  |  |
| `MOD-NO-SECRETS` | An outside module cannot reach a secret, a file path, a login name or a network address of its own (tests per capability) | PASS | 1.0.0 |  |  |  |  |  |
| `MOD-OUTSIDE-REVIEW` | A module author other than the maintainer built and published a module from the docs | NOT RUN | 1.0.0 |  |  |  |  |  |
| `QA-CI` | CI on every supported OS, architecture and Node version | NOT RUN | 1.0.0 |  |  |  |  |  |
| `QA-TEST-KINDS` | Unit, integration, fuzzing, chaos and regression tests exist | PASS | 1.0.0 |  |  |  |  |  |
| `QA-LONG-RUN` | Multi-hour run and controlled restarts | NOT RUN | 1.0.0 |  |  |  |  |  |
| `QA-FULL-DISK` | Interrupted write, full disk, no memory, module crash on a real system | NOT RUN | 1.0.0 |  |  |  |  |  |
| `QA-LOAD` | Load tests on described hardware profiles | NOT RUN | 1.0.0 |  |  |  |  |  |
| `QA-MIGRATE-ALL` | Migration from every supported earlier version | NOT RUN | 1.0.0 |  |  |  |  |  |
| `QA-LIVE-STEAM` | Sign-in, farming and groups against live Steam | NOT RUN | 1.0.0 |  |  |  |  |  |
| `QA-API-STABILITY` | API and Module SDK stability described (semver and deprecation) | PASS | 1.0.0 |  |  |  |  |  |
| `QA-CHANNELS` | Release channels defined; the program never switches channel by itself | PASS | 1.0.0 |  |  |  |  |  |
| `QA-CHECKLIST` | docs/RELEASE-CHECKLIST.md with a status, version, commit, OS, architecture, runtime, log and approver per item | PASS | 1.0.0 |  |  |  |  |  |
