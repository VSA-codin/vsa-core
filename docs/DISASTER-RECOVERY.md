<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Disaster recovery and clean room (spec 12.31)

Everything here works on your own machine, with your own backup, your own recovery file and your own recovery key. There is no central server and no hidden master key. If the key files and the recovery copy are both gone, the sealed secrets (saved logins, Steam Guard secrets, cookies) cannot be read again; you sign in again and set up Guard again.

## Know where you stand

    vsa-idle recovery-plan

Lists what the program can see (a recent backup, whether it is on the same disk as the data, a recovery copy of the keys that covers the current keys, the keys kept apart from the data, program files that match their manifest, no cut-off operation, an approved baseline) and, for each way things go wrong, whether you are ready and the steps. It cannot see where you keep the recovery key, the recovery file or the audit anchor, nor whether you ever opened a backup: check those yourself (`vsa-idle backup-verify FILE`, `vsa-idle vault recovery check FILE`). Exit code 3 when something is missing.

## Scenarios (steps are printed by `recovery-plan`)

| What happened | You need | First commands |
|---|---|---|
| The VPS is lost | a backup file, the recovery file and the written recovery key | install a release you trust, `restore`, `vault recovery restore`, `clean-room start`, `doctor` |
| Files are damaged | a backup | `db-check`, `journal recover`, `restore` |
| The key is lost | the recovery file and key | `vault recovery restore` (without them: sign in again) |
| An update went wrong | the previous version that `deploy.sh` keeps | `journal open`, `integrity`, `restore` |
| The Vault is damaged | the recovery copy | `safe-mode`, `vault status`, `vault recovery restore` |
| The panel may be taken over | a verified program | `lockdown`, `audit verify`, `clean-room start --drop-logins`, change Steam passwords on Steam |
| A module may be compromised | a verified program | `lockdown`, `module remove`, `integrity`, `clean-room start` |

## Clean room

    vsa-idle clean-room start [--drop-logins] [--drop-panel-login] [--allow-unverified] [--yes]
    vsa-idle clean-room status
    vsa-idle clean-room release

Use it after a restore on a new machine or after a break-in, when nothing that came from the old installation should be trusted yet. With the service stopped, `start`:

1. refuses when the program files differ from the shipped version (a clean room starts from a verified copy), or when there is no manifest to compare with (unless `--allow-unverified`);
2. revokes every API token and replaces the panel access token (shown once);
3. with `--drop-logins` removes every saved Steam login, so each account signs in again; with `--drop-panel-login` removes the panel user name and password;
4. writes the state file `clean-room.json` and an incident record `incidents/clean-room-*.json` (steps and counts only) and an audit entry.

While the state is on, the service starts only the modules shipped inside the program; modules you installed or listed in the config stay off. A damaged state file counts as ON. `release` ends it on this machine; modules then still need your approval (`module list`).

## What it does not do

- It cannot change Steam passwords, end Steam sessions or remove Steam Guard for you.
- Other panel people (the list of users) are not removed; check them in the panel.
- Backups and recovery files you made earlier are not touched; a backup taken from a compromised machine may hold what the attacker could read.
- It does not check that the release you installed is the one you meant: the integrity manifest is not signed (see `docs/SECURITY-EVIDENCE.md`). Install from a copy you kept or built yourself.
- It does not run an automatic recovery drill (restore of a backup into a temporary folder on a schedule) yet.
