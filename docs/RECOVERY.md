<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Recovery of the encryption keys

The login tokens, Steam Guard secrets and cookies are sealed with two key files (see `vsa-idle vault status`). Without them the sealed files cannot be read, and there is no hidden master key anywhere.

## Make a recovery copy (once, and again after every key rotation)

    vsa-idle vault recovery create --out /somewhere/else/vsa-recovery.json

The program writes the file, then shows a recovery key once (14 groups of four characters). Write it down on paper or put it in a password manager, and keep it apart from the file. The file alone opens nothing; the recovery key alone opens nothing. The program stores only a note that a copy was made (the date and the ids of the keys it covers, no secret).

Move the file off this machine (another computer, an encrypted stick). A file inside the key folder or the data folder is refused.

## Test it (a drill, writes nothing)

    vsa-idle vault recovery check vsa-recovery.json

It asks for the recovery key and says whether the file opens and whether it matches the keys in use. Do this once after creating the copy.

## Use it on a new machine

1. Install the program and restore the data folder from your backup (`vsa-idle restore`; a backup does not contain the keys).
2. `vsa-idle vault recovery restore vsa-recovery.json` writes `sessions.key` and `guard.key` into the key folder (mode 600). A different key that is already there is not overwritten; `--force` replaces it and keeps the old file next to it.
3. `vsa-idle doctor`, then start the service.

## Limits

- Lose the key folder AND (the recovery file OR the recovery key): the sealed secrets are gone for good. Sign in again (`vsa-idle login`) and set up Guard again.
- Rotating a key (`vault rotate`) makes an older recovery file stale for that key. `doctor` and `vault recovery status` say so.
- Destroying a key does not remove its copies from older backups or recovery files.
- This file protects the keys, not the data: also keep a backup (`vsa-idle backup`).
