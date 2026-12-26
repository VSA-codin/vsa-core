<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Linux desktop or another server

The same steps as [VPS.md](VPS.md) apply; the code is the same. Differences:

- Install Node.js from your distribution or from nodejs.org so that `node --version` is at least 22.13 (22 or 24 line) or 26+.
- Modules from outside the program need **bubblewrap** (`bwrap`) to start: they run in an isolated process with no network. Install it with your package manager, then check: `vsa-idle sandbox`. Without it, modules that came from outside stay off and the panel says why. Nothing falls back to a weaker mode. The bubblewrap self-test has **not been run by the author on a real machine** (the build machine has none).
- A user service (`systemctl --user`) works the same way as the system unit; the unit file in the repository is written for a system service and needs its paths edited either way.
- Only Debian on a VPS has been used by the owner. Other distributions are untested.
