<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Linux VPS (the path the owner uses)

Tested by the owner on a small Debian server (about 1 GB of memory) with a systemd service called `vsa-idle`.

## First install

```bash
sudo apt-get install -y git
# Install a supported Node.js first (see README.md, "Requirements"), then:
mkdir -p ~/apps && cd ~/apps
git clone https://github.com/VSA-codin/vsa-idle.git vsa-core
cd vsa-core
npm ci --omit=dev
node bin/vsa-idle.js doctor
node bin/vsa-idle.js login
node bin/vsa-idle.js run --dry-run
```

If ArchiSteamFarm runs on the same account, stop it first. Two clients on one account kick each other.

## As a service

Edit the user, the project path and the Node path in [deploy/systemd/vsa-idle.service](../../deploy/systemd/vsa-idle.service), then:

```bash
sudo cp deploy/systemd/vsa-idle.service /etc/systemd/system/
sudo systemd-analyze verify /etc/systemd/system/vsa-idle.service
sudo systemctl daemon-reload
sudo systemctl enable --now vsa-idle
journalctl -u vsa-idle -n 50 --no-pager
```

The optional unit [vsa-idle-failure.service](../../deploy/systemd/vsa-idle-failure.service) sends one Telegram message when systemd gives up restarting the service. If Steam stops accepting the saved login the service exits with code 78 and is not restarted in a loop: run `vsa-idle login` again, then `sudo systemctl start vsa-idle`.

## The panel

It listens on `127.0.0.1:8787` only. From your own computer: `ssh -L 8787:127.0.0.1:8787 user@server`, then open `http://127.0.0.1:8787` and paste the token from `vsa-idle web-token`. Do not publish the port.

## Updating

[UPGRADE.md](UPGRADE.md): `deploy/deploy.sh` unpacks the new version next to the old one and goes back by itself if the new one does not stay up.
