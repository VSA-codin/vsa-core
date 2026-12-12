<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# FAQ

**Is it safe for my account?** It plays games, sets your online state and reads your library; one optional feature joins the project's Steam group for accounts you pick. Automation can still break Steam's rules. Use it only on accounts you own and at your own risk. The project is unofficial and not affiliated with Valve.

**Does it store my password?** No. You type it once; Steam returns a token and only the token is saved, sealed with a key kept outside the data folder.

**Does it send anything to the maintainers?** No. There is no telemetry and no server run by the maintainers. The list of every address the program or a module can contact is in `data-flows.json` (explained in [DATA-FLOW.md](DATA-FLOW.md)), and a test compares it with the source. Check it yourself: `vsa-idle data-flow`.

**Can it work without internet access?** Strict Offline refuses every outside connection; Steam features then do not work. `--safe` starts with no account, module, integration or backup job.

**Is it tested?** The code has an automated test suite. Nothing replaces trying it: most features were not checked against live Steam by the author. [VERIFY.md](VERIFY.md) is the order for checking.

**Is there an installer?** Not for Windows or macOS. See [INSTALLATION/README.md](INSTALLATION/README.md).

**Is it a replacement for ArchiSteamFarm?** It is meant to be, for the owner's use (idling and card farming). It does not do everything ASF does, and it does not sell cards or craft badges.

**A module wants a permission. Should I grant it?** Read the line next to the permission in the panel. `deliver` and `network` leave the machine only to what you configured; read-only ones cannot change anything. Revoke any time (`vsa-idle module revoke`).
