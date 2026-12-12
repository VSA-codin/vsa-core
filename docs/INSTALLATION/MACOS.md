<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# macOS

**There is no macOS installer or app.** It would need a Mac build machine, signing and notarisation ([INSTALLERS.md](../INSTALLERS.md), BLOCKED). You run the program from source in Terminal. The author has not run this on macOS.

```bash
# Node.js 22 or newer first (for example from nodejs.org)
git clone https://github.com/VSA-codin/vsa-idle.git
cd vsa-idle
npm ci --omit=dev
node bin/vsa-idle.js doctor
node bin/vsa-idle.js login
node bin/vsa-idle.js run --dry-run
node bin/vsa-idle.js run
```

- Data is in `~/.config/vsa-idle/`.
- **Modules from outside do not run on macOS** (no isolation backend; `vsa-idle sandbox` shows the state). Bundled modules are untested there.
- Starting it with the system (launchd) is not provided.
