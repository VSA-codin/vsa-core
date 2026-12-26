<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Installers and install paths (spec section 31): honest status

Nothing in this file was run on a clean Windows, macOS or Linux machine. Only the Linux VPS path (`deploy/deploy.sh`) has been used by the owner on a real server (earlier versions).

| Spec | What exists | Status |
|---|---|---|
| 31.1 two install modes (native, Docker) | native: `deploy/deploy.sh` + `deploy/systemd`; Docker: `Dockerfile`, `docker-compose.yml` (Docker never built or run here) | PARTIAL |
| 31.2 / 31.3 detecting and preparing dependencies, Node.js | `doctor` checks Node, sandbox, keys, ports; `scripts` do not install Node; the user installs a supported Node (see `engines` in package.json) | PARTIAL |
| 31.4 Windows installer | none. Needs a Windows build host and a code-signing certificate | BLOCKED |
| 31.5 macOS installer | none. Needs a Mac build host, signing and notarisation | BLOCKED |
| 31.6 Linux packages (deb/rpm) and server installer | `deploy.sh` + systemd unit; no distribution packages | PARTIAL / package part BLOCKED |
| 31.7 VPS / headless path for beginners | `deploy.sh`, `welcome` first-run wizard in the panel, `doctor`; no guided single-command bootstrap | PARTIAL |
| 31.8 Docker image requirements | `Dockerfile` and compose file exist; not built here; no image signing or SBOM of the image | PARTIAL, NOT RUN |
| 31.9 safety of installer and downloaded dependencies | integrity manifest, `VSA_EXPECT_SHA256`, strict zip reading, npm lockfile + SBOM + license report + `vuln check` (user-imported data) | PARTIAL |
| 31.10 signatures of installers and release artefacts | none; see `docs/RELEASE-TRUST.md` | BLOCKED |
| 31.11 update, repair, uninstall | `airgap-update`, `db-check` / `db-repair`, `recovery`, `uninstall plan` (shows what would be removed; removes nothing by itself) | PARTIAL |

The shortest next step for each BLOCKED row needs a decision or an asset only the owner has: a signing certificate (Windows, macOS), a build host per OS, a package repository, and a place to host signed metadata.
