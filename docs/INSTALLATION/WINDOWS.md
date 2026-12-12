<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Windows

**There is no Windows installer.** It needs a Windows build machine and a code-signing certificate ([INSTALLERS.md](../INSTALLERS.md), BLOCKED). You run the program from source in PowerShell. The author has not run this on Windows.

1. Install Node.js 22 (LTS) or newer from nodejs.org, and Git.
2. In PowerShell:

```powershell
git clone https://github.com/VSA-codin/vsa-idle.git
cd vsa-idle
npm ci --omit=dev
node bin/vsa-idle.js doctor
node bin/vsa-idle.js login
node bin/vsa-idle.js run --dry-run
node bin/vsa-idle.js run
```

- Data is in `%APPDATA%\vsa-idle\`. Folder permissions are checked through Windows ACLs (`vsa-idle acl`).
- **Modules from outside do not run on Windows**: the isolation they require exists only on Linux with bubblewrap, and the program refuses to start them without it. `vsa-idle sandbox` shows the state. Treat what the bundled modules do on Windows as untested.
- There is no Windows service. To keep it running use Task Scheduler or leave the window open; both are your own setup and are not tested here.
