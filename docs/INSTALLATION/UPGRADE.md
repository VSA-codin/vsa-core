<!-- Owner: VSA | Discord: ._vsa | GitHub: https://github.com/VSA-codin -->
# Upgrading

## On the Linux server

```bash
bash ~/apps/vsa-core/deploy/deploy.sh /home/USER/vsa-core-vX.Y.Z.zip
```

`deploy.sh` unpacks the new version next to the running one and installs its packages there first (a failure at that point changes nothing). Then it moves the old version aside, starts the new one and watches it. If the new version does not stay up, the old one is put back and the failed one is kept as `vsa-core.failed`. Your data in `~/.config/vsa-idle` is never touched.

Check the file first (no network, nothing is installed): `vsa-idle update-check FILE.zip --sha256 HASH`. To make `deploy.sh` stop when the file is not the one you checked, set `VSA_EXPECT_SHA256=<hash>`.

A backup before a normal upgrade is not required; make one before an upgrade that says it changes data formats (the CHANGELOG says so).

## From source

```bash
git pull
npm ci --omit=dev
node bin/vsa-idle.js doctor
```

then restart the process or service. Data formats are migrated with a copy of the old files kept (the last 3, in `migration-backups/`).

## Going back

A version older than the data's format cannot read newer data. The rollback in `deploy.sh` is for a version that fails to start. Otherwise restore a backup made before the upgrade ([BACKUP-RESTORE.md](../BACKUP-RESTORE.md)).
