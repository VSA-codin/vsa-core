<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Backup and restore

## Make one

`vsa-idle backup [--out FILE]` writes one encrypted file with your tokens, `config.json`, state, statistics and the built-in bot's data. It asks twice for a password of **at least 16 characters**. Without the password the file cannot be opened; the program cannot recover it.

## Check it (do this once, not when you need it)

`vsa-idle backup-verify FILE` asks for the password, checks that the file opens and is not damaged, and lists what is inside. It writes nothing and restores nothing.

## Automatic backups

Off by default. In `config.json`: `"backup": { "auto": true, "password": "...", "everyDays": 1, "keepDays": 7, "dir": null }`. Each backup goes into a folder named after the day. Since 0.101.0 the program reads the file back and opens it with the configured password right after writing it, and publishes the local event `backup.verification.completed` (`ok` true or false). A backup that was written but does not open is logged as a warning at once.

## Restore

1. Stop the service: `sudo systemctl stop vsa-idle`.
2. `vsa-idle restore FILE` lists what would change. It changes nothing.
3. `vsa-idle restore FILE --yes`. A file that already exists is kept next to the new one as `<name>.before-restore`.
4. Start the service, run `doctor`, and make a new panel token with `web-token`.

## What is not in a backup, on purpose

The Vault keys (`~/.config/vsa-keys`), panel sessions and local API tokens. On a new machine you sign the panel in again. A backup alone cannot open sealed files on a machine that has no keys; the backup carries the secrets in its own encrypted form.

See also [DISASTER-RECOVERY.md](DISASTER-RECOVERY.md) and [RECOVERY.md](RECOVERY.md).
