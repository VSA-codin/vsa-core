<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Setup guide: from an empty server to a running VSA Core

This guide builds the same setup that VSA Core is developed on: a small Debian server, the idler as a systemd service, the web panel reached through an SSH tunnel, Telegram messages and a daily encrypted backup in Telegram. Do the steps in order; every step says what you should see.

Commands that start with `$` are typed on the **server** unless the step says "on your computer". Replace `USER` with your server user name (on a fresh Debian image often `admin`, on Ubuntu `ubuntu`) and `SERVER_IP` with the address of the server.

## 0. What you need

- A Linux server that stays on. Debian 12 or 13 and Ubuntu 22.04 or newer work. **1 GB of RAM is enough for about twenty accounts, but only just**: the `This machine` page of the panel shows free memory, and a little swap (step 1) keeps the server from killing the program.
- Node.js 20 or newer (step 1).
- SSH access to the server.
- Steam accounts you own. For each one you need the login, the password and access to Steam Guard (the Steam app on your phone, or the e-mail code) once, at login time.
- Optional: a Telegram account (for messages and the backup), a Rep4Rep API key (for the R4R bot).

If you currently run ArchiSteamFarm on the same accounts, stop it first (`sudo systemctl disable --now asf`). Two clients on one account kick each other off.

## 1. Prepare the server

```bash
$ sudo apt update && sudo apt upgrade -y
$ sudo apt install -y curl ca-certificates git python3 make g++
$ curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
$ sudo apt install -y nodejs
$ node --version        # v20 or newer
```

Optional swap file (recommended on 1 GB servers):

```bash
$ sudo fallocate -l 1G /swapfile && sudo chmod 600 /swapfile
$ sudo mkswap /swapfile && sudo swapon /swapfile
$ echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 2. Get the code onto the server

The project folder lives in `~/apps/vsa-core`. Pick one way.

**A. Copy a zip from your computer** (no GitHub access needed on the server). On your computer, in the folder that holds the zip:

```
scp -i path/to/your-key.pem vsa-core.zip USER@SERVER_IP:/home/USER/
```

On the server:

```bash
$ mkdir -p ~/apps && cd ~/apps
$ python3 -c "import zipfile; zipfile.ZipFile('/home/USER/vsa-core.zip').extractall('.')"
$ ls ~/apps/vsa-core      # bin  src  r4r  twofa  deploy  docs ...
```

**B. Clone the public repository.** No key is needed:

```bash
$ git clone https://github.com/VSA-codin/vsa-core.git ~/apps/vsa-core
```

For a private fork use a deploy key instead: create a key on the server, add its public part in the repository settings (Settings, Deploy keys, read-only is enough) and clone:

```bash
$ ssh-keygen -t ed25519 -f ~/.ssh/vsa-core-deploy -N ''
$ cat ~/.ssh/vsa-core-deploy.pub        # paste this into GitHub: Deploy keys
$ GIT_SSH_COMMAND='ssh -i ~/.ssh/vsa-core-deploy' git clone git@github.com:OWNER/REPOSITORY.git ~/apps/vsa-core
```

## 3. Install the dependencies

```bash
$ cd ~/apps/vsa-core
$ npm install --no-audit --no-fund
```

You will see a few `npm warn deprecated` lines about libraries used by `steam-user`; they are harmless. It ends with `added ... packages`.

A shortcut for the rest of the guide (lets you type `vsa-idle` instead of `node bin/vsa-idle.js`):

```bash
$ echo "alias vsa-idle='node ~/apps/vsa-core/bin/vsa-idle.js'" >> ~/.bashrc && source ~/.bashrc
```

The alias exists only in your interactive shell. systemd units and scripts use the full `node .../bin/vsa-idle.js` form.

## 4. Create the settings file

```bash
$ mkdir -p -m 700 ~/.config/vsa-idle
$ cp ~/apps/vsa-core/config.example.json ~/.config/vsa-idle/config.json
$ chmod 600 ~/.config/vsa-idle/config.json
$ nano ~/.config/vsa-idle/config.json
```

Change at least this:

```json
"web": { "enabled": true, "host": "127.0.0.1", "port": 8787 }
```

Keep `host` on `127.0.0.1`: the panel is then reachable only from the server itself, and you open it through an SSH tunnel (step 8). Everything else can stay as it is; every key is explained in [CONFIGURATION.md](CONFIGURATION.md).

## 5. Sign in the accounts

You sign in once per account; the program then keeps a login token, not the password.

```bash
$ vsa-idle login          # asks for login, password and the Steam Guard code
$ vsa-idle login-qr       # or: scan a QR code with the Steam app (nothing is typed)
$ vsa-idle login-all      # many accounts from a file, see CONFIGURATION.md
```

Repeat `login` for every account. With the panel on you can also sign in by QR code from the **Add account** page (step 8). Check the result:

```bash
$ vsa-idle status         # saved accounts and days left on each login token
$ vsa-idle doctor         # checks Node, files, config, logins and the network
$ vsa-idle run --dry-run  # connects, shows the plan, plays nothing
```

`doctor` should print `[ OK ]` on every line. A `[WARN]` for no saved logins only means you have not signed in yet.

## 6. Run it as a service

systemd starts the program at boot and restarts it if it crashes.

```bash
$ sudo cp ~/apps/vsa-core/deploy/systemd/vsa-idle.service /etc/systemd/system/
$ sudo sed -i "s/USER/$(whoami)/g" /etc/systemd/system/vsa-idle.service
$ command -v node        # should be /usr/bin/node; if not, put that path in ExecStart
$ sudo systemd-analyze verify /etc/systemd/system/vsa-idle.service
$ sudo systemctl daemon-reload
$ sudo systemctl enable --now vsa-idle
$ systemctl is-active vsa-idle           # active
$ journalctl -u vsa-idle -n 30 --no-pager
```

In the log you should see one line per account saying that it is idling. Times in `journalctl` are the server's time (usually UTC), not the time zone you choose in the panel.

If the service stops with exit code 78, Steam no longer accepts a saved login: run `login` for that account again and `sudo systemctl start vsa-idle`.

**Alert when the service gives up (optional).** After five crashes in an hour systemd stops restarting it. To get one Telegram message at that moment (needs step 9):

```bash
$ sudo cp ~/apps/vsa-core/deploy/systemd/vsa-idle-failure.service /etc/systemd/system/
$ sudo sed -i "s/USER/$(whoami)/g" /etc/systemd/system/vsa-idle-failure.service
$ sudo systemctl daemon-reload
```

**Self-healing (recommended).** If you installed the service from an older version, add the two watchdog lines to your existing file instead of copying a new one over it (the example file has placeholder paths, and a copy with unedited paths stops the service from starting): `sudo sed -i '/^RestartSec=30/a WatchdogSec=180\nNotifyAccess=all' /etc/systemd/system/vsa-idle.service && sudo systemctl daemon-reload && sudo systemctl restart vsa-idle`. A new install already has them from step 6. The service file asks systemd to restart a stuck service (`WatchdogSec=180`: the program reports every minute that it is fine and stops reporting when frozen or when no account has been online for 20 minutes). This needs the `systemd-notify` tool, which is part of the `systemd` package: check it with `command -v systemd-notify`. When systemd gives up after five restarts in an hour, a small timer starts the service again every 10 minutes (it leaves a service alone that stopped with exit code 78):

```bash
$ sudo cp ~/apps/vsa-core/deploy/systemd/vsa-idle-recover.{service,timer} /etc/systemd/system/
$ sudo systemctl daemon-reload && sudo systemctl enable --now vsa-idle-recover.timer
```

Besides that the program repairs itself: a damaged `tokens.json` or `state.json` is replaced by the previous good copy (`*.prev`) and the damaged file is kept as `*.damaged-TIME`; a broken `config.json` is replaced by the last one that worked (`config.json.last-good`); a login that does not finish within 15 minutes is started again; games are sent to Steam again after every reconnect; an empty or late game list is asked for again.

## 7. Panel access token or password

```bash
$ vsa-idle web-token          # prints the access token for the panel
$ vsa-idle web-password       # or: set a user name and password for the panel
```

The token changes at every start of the service unless you set `"rotateToken": false` or a panel password. A panel password is more convenient for daily use.

## 8. Open the panel (SSH tunnel)

On your computer (PowerShell, Terminal or any SSH client), leave this window open:

```
ssh -i path/to/your-key.pem -L 8787:127.0.0.1:8787 USER@SERVER_IP
```

Then open `http://127.0.0.1:8787/` in your browser and enter the token or the password. The first visit asks for the language and the time zone (for example `Europe/Warsaw`); the daily messages and the 22:00 times below follow that time zone.

You should see the Overview with one tile per account. The page **Add account** signs in more accounts by QR code, **Settings** has per-account options, **This machine** shows the server's disk, memory and load.

## 9. Telegram messages (optional)

1. In Telegram open `@BotFather`, send `/newbot`, choose a name and copy the **token** it gives you.
2. Open a chat with your new bot and send it any message (this is what lets the bot write back to you).
3. Find your chat number. On your computer open `https://api.telegram.org/botTOKEN/getUpdates` (replace `TOKEN`) and look for `"chat":{"id":123456789`. That number is the `chatId`.
4. Put both into `~/.config/vsa-idle/config.json`:

```json
"notify": {
  "telegram": {
    "enabled": true,
    "botToken": "123456789:AA...",
    "chatId": "123456789"
  }
}
```

5. `vsa-idle notify-test` sends one test message, then `sudo systemctl restart vsa-idle` to switch the messages on.

The bot token lets anyone who has it write as the bot, so it stays only in `config.json` (mode `600`). What the messages contain and every option is in [CONFIGURATION.md](CONFIGURATION.md#telegram-messages).

## 10. Daily encrypted backup in Telegram (optional)

The program makes one encrypted file with your login tokens, settings and bot data every day at 22:00 (panel time zone), sends it to your Telegram chat and **deletes it from the server right after sending**. The message carries the passphrase under a spoiler, so keep the chat private.

In `config.json` set a backup passphrase (at least 8 characters) and turn the sending on:

```json
"backup": { "password": "a long passphrase" },
"notify": { "telegram": { "enabled": true, "sendBackup": true, "backupAt": "22:00", "dailySummary": "22:00" } }
```

Keep the rest of your existing `notify.telegram` keys (token and chat number) next to these. Then:

```bash
$ sudo systemctl restart vsa-idle
$ vsa-idle notify-backup          # sends one backup now (the panel has a button for it too)
```

The file arrives in Telegram; the folder `~/.config/vsa-idle/backups` on the server stays empty. Check that a received file is good (on any machine that has the project and Node):

```bash
$ vsa-idle backup-verify vsa-backup-YYYYMMDD-HHMM.vsabak     # asks for the passphrase, writes nothing
```

If no backup reaches Telegram for two days you get a warning message.

**Restoring on a new server:** install the project (steps 1 to 3), copy the backup file there, stop the services if they run (`sudo systemctl stop vsa-idle`), then `vsa-idle restore FILE` (lists what it would do) and `vsa-idle restore FILE --yes`. Existing files are kept as `*.before-restore`. Start the services again.

## 11. The Rep4Rep bot and the 2FA page (optional)

The Rep4Rep bot is built in. It needs your Rep4Rep API key and accounts that you signed in by QR code (step 6 and the Add account page):

```bash
$ vsa-idle r4r key                         # hidden input; the key is saved encrypted
```

Then open the **Rep4Rep** page in the panel, switch the bot on and switch on each account that should comment. Nothing else is stored for it.

The 2FA page is an optional module:

```bash
$ vsa-idle module enable twofa
$ sudo systemctl restart vsa-idle
```

## 12. Updating

Put the new zip on the server (`scp` as in step 2, A) and run:

```bash
$ bash ~/apps/vsa-core/deploy/deploy.sh /home/USER/vsa-core-vX.Y.Z.zip
$ cd ~/apps/vsa-core
```

`deploy.sh` unpacks the new version next to the running one and installs its packages first; if that fails nothing changes. Then it stops the old bot timer if there is one, moves the old version to `~/apps/vsa-core.old`, puts the new one in place, restarts the service and watches it for 45 seconds. If the service does not stay `active`, it puts the old version back by itself and says `ROLLED BACK`. Your data in `~/.config` is never touched. The last line of a good update is `Done: version X.Y.Z is running.`

## 13. Where to look when something is wrong

| Symptom | Check |
| --- | --- |
| Service is not `active` | `journalctl -u vsa-idle -n 60 --no-pager` |
| An account does not idle | `vsa-idle status` (days left on the token), then `vsa-idle login` for that account |
| Panel does not open | Is the SSH tunnel window still open? `systemctl is-active vsa-idle`, and `"web": {"enabled": true}` in `config.json` |
| No Telegram messages | `vsa-idle notify-test`; the token, the chat number and the message you sent to the bot first |
| "Out of memory" kills | `free -h`; add swap (step 1) or run fewer accounts |
| Anything about the setup | `vsa-idle doctor` |

Logs name accounts only by masks like `ab***d`, so they are safe to paste when you ask for help. Never post anything from `~/.config/vsa-idle` or `~/.config/r4r`.
