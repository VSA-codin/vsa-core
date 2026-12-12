<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Installing VSA Core

VSA Core (`vsa-idle`) is a Node.js program. There is **no installer for Windows or macOS yet** (they need a build machine and a signing certificate that the author does not have; see [INSTALLERS.md](../INSTALLERS.md)). Every path below runs the program from its source folder. The Linux server path is the only one the owner has used on a real machine.

| You have | Read | State |
|---|---|---|
| A Linux VPS or a headless Debian/Ubuntu box | [VPS.md](VPS.md) | used by the owner on a real server |
| Another Linux computer | [LINUX.md](LINUX.md) | same code, not tested by the author on other distributions |
| Windows | [WINDOWS.md](WINDOWS.md) | runs from source; not tested by the author |
| macOS | [MACOS.md](MACOS.md) | runs from source; not tested by the author |
| Docker | [DOCKER.md](DOCKER.md) | files exist; **never built or run by the author** |
| Any system, to build from the repository | [FROM-SOURCE.md](FROM-SOURCE.md) | the base of all the others |

Then: [UPGRADE.md](UPGRADE.md), [UNINSTALL.md](UNINSTALL.md), [TROUBLESHOOTING.md](TROUBLESHOOTING.md), and before trusting any download [RELEASE-VERIFICATION.md](../RELEASE-VERIFICATION.md).

## What every path needs

- Node.js 22.13 or newer from the 22 or 24 line, or 26 and newer (`engines` in `package.json`; `vsa-idle doctor` checks it).
- A Steam account you own. Steam Guard is supported.
- About 1 GB of memory is enough for a handful of accounts (the owner's server has that).

## What no path does

No path installs Node.js for you, signs anything, or starts the program with the system on its own except the systemd unit on Linux. The program has no telemetry and no server of its own; see [DATA-FLOW.md](../DATA-FLOW.md).

## After installing, in this order

1. `vsa-idle doctor`: every line should be OK; read each WARN.
2. `vsa-idle login ACCOUNT` (or `login-qr`).
3. `vsa-idle run --dry-run`: connects, prints the plan, plays nothing.
4. `vsa-idle run`, or the service.
5. `vsa-idle web-token` to open the panel at `http://127.0.0.1:8787` (from another computer, through an SSH tunnel, never a public address).
6. Make a backup and check it opens: `vsa-idle backup`, then `vsa-idle backup-verify FILE` ([BACKUP-RESTORE.md](../BACKUP-RESTORE.md)).
