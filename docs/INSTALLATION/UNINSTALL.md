<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Uninstalling

`vsa-idle uninstall plan` lists everything the program leaves on this machine, with its place and what it holds. It removes nothing.

1. `vsa-idle uninstall plan`
2. Take your data with you if you want it: `vsa-idle uninstall export FOLDER`.
3. Stop the service: `sudo systemctl disable --now vsa-idle`, then remove the unit file from `/etc/systemd/system/`.
4. Delete chosen items: `vsa-idle uninstall remove --items LIST --yes`, or `vsa-idle purge --yes` for the tokens, state, panel credentials and cached pictures.
5. Delete the program folder (`~/apps/vsa-core` and the `.old` / `.failed` copies if present).
6. In Steam: sign out of all other devices in the account settings, so a saved login token that was copied somewhere stops working.

The keys in `~/.config/vsa-keys` (or `VSA_KEY_DIR`) are not part of the data folder or of a backup. Delete them last, only when you no longer need to open any backup or sealed file.
