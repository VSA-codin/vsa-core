<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# VSA Core security philosophy (spec 15)

Status: **written**. These are the rules a change must not break. Where a test enforces a rule, `docs/SECURITY-INVARIANTS.md` names it. The rest is a promise of the maintainer, and says so.

1. **Privacy first.** The program stores only what it needs, on your machine. What it stores and where is in `data-inventory.json`; every connection it can make is in `data-flows.json`; what changed between versions is in `privacy-changes.json`. A new file or connection without an entry fails a test.
2. **No telemetry, no cloud, no VSA accounts.** There is no address of the project built in that receives anything from your installation. Messages to Telegram, ntfy, Discord or a webhook go only to an address you wrote, are off by default, and Strict Offline turns them off.
3. **No own cryptography.** Sealing, hashing and signatures use Node's built-in primitives (`crypto`); there is no home-made cipher or protocol.
4. **Least power.** The program does the few things it is for: sign in, play games, set the online state, read the library, read the badge page. It does not trade, chat, send friend requests or touch inventories. Modules get only the capabilities you grant, run in a separate process under Node's permission model, and a module from outside the program can only ask for read-only views.
5. **Isolation is not weakened for convenience.** Account data, module data and the Vault are separate. A feature that needs a wider permission is a new, reviewed capability, not a loosened old one.
6. **Say what is unknown.** Data from outside is shown as verified, partial, stale, unavailable or not verified, with its age. A missing value is never turned into zero. A parser that does not understand a page says so.
7. **Evidence, not claims.** A statement about security links to a test, a file or a measurement (`docs/SECURITY-EVIDENCE.md`). Results are dated, and "not run" is written as such.
8. **Never claimed:** that the program is "safe", "secure", "undetectable" or "ban-proof"; that an account cannot be restricted by Steam; that a local machine that someone else controls is protected. Using any Steam automation can break Steam's rules; that risk is the owner's and is not removed by this program.
9. **The owner decides.** Changes to configuration are validated and shown before they are written; destructive operations ask first; nothing is updated or sent by itself.
10. **Honest limits.** `docs/THREAT-MODEL.md` lists what is out of scope (a hostile administrator of the machine, the kernel, Steam itself). `docs/HARDENING-STATUS.md` lists what is partial or missing.
