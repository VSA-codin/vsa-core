#!/usr/bin/env bash
# Owner: VSA
# Discord: ._vsa
# GitHub: https://github.com/VSA-codin
# deploy.sh - puts a new vsa-core zip in place and goes back to the old version by itself if the new one does not stay up.
#
# Use:   bash ~/apps/vsa-core/deploy/deploy.sh /home/USER/vsa-core-vX.Y.Z.zip
#
# Order of work (nothing is touched until the new version is unpacked and installed):
#   1. unpack the zip next to the current version and run "npm ci" there; any failure stops here, the old version keeps running;
#   2. stop the old bot timer (if any), move the old version aside (vsa-core.old), put the new one in its place; the old bot's
#      database and config stay in the old folder (the bot is built in since 0.32.0);
#   3. restart vsa-idle and watch it for VSA_DEPLOY_WAIT seconds (45 by default): it must stay "active" and not restart;
#   4. if it does not, the old version is put back and started again, and the failed one is kept as vsa-core.failed to look at.
# The data in ~/.config/vsa-idle and ~/.config/r4r is never touched. Settings you can change with environment variables:
#   VSA_APPS_DIR (default ~/apps), VSA_IDLE_UNIT (vsa-idle), VSA_BOT_UNIT (r4r-bot), VSA_SYSTEMCTL (sudo systemctl), VSA_DEPLOY_WAIT,
#   VSA_DATA_DIR (default ~/.config/vsa-idle), VSA_R4R_DIR (default ~/.config/r4r).
#
# Encryption keys (0.31.0 and later): the new version seals tokens, passwords, Guard secrets and sessions with keys in ~/.config/vsa-keys.
# This script creates the keys before anything is swapped, keeps a short-lived plain copy of the secret files for the rollback
# (a version before 0.31.0 cannot read sealed files), and deletes that copy as soon as the new version has proved itself.

set -u

# Run from a private copy: the folder this file lives in is moved during the deploy, and bash reads a script while it runs.
if [ -z "${VSA_DEPLOY_COPY:-}" ]; then
  COPY="$(mktemp /tmp/vsa-deploy.XXXXXX)" || exit 1
  cp "$0" "$COPY" && VSA_DEPLOY_COPY=1 exec bash "$COPY" "$@"
  rm -f "$COPY"
  exit 1
fi
trap 'rm -f "$0"' EXIT

ZIP="${1:-}"
APPS="${VSA_APPS_DIR:-$HOME/apps}"
IDLE_UNIT="${VSA_IDLE_UNIT:-vsa-idle}"
BOT_UNIT="${VSA_BOT_UNIT:-r4r-bot}"
WAIT="${VSA_DEPLOY_WAIT:-45}"
DATA_DIR="${VSA_DATA_DIR:-$HOME/.config/vsa-idle}"
R4R_DIR="${VSA_R4R_DIR:-$HOME/.config/r4r}"
SNAP="$HOME/.vsa-pre-vault.$$"
read -r -a SC <<< "${VSA_SYSTEMCTL:-sudo systemctl}"

APP="$APPS/vsa-core"
OLD="$APPS/vsa-core.old"
FAILED="$APPS/vsa-core.failed"
STAGE="$APPS/vsa-core.new"

say() { printf '%s\n' "$*"; }
die() { say "ERROR: $*" >&2; exit 1; }
sc() { "${SC[@]}" "$@"; }

[ -n "$ZIP" ] || die "usage: bash deploy.sh /path/to/vsa-core-vX.Y.Z.zip"
[ -f "$ZIP" ] || die "file not found: $ZIP"
# Optional pin: VSA_EXPECT_SHA256=<hash> makes the deploy stop if the file is not the one you checked (vsa-idle update-check prints this line for you).
if [ -n "${VSA_EXPECT_SHA256:-}" ]; then
  command -v sha256sum > /dev/null || die "sha256sum is needed to check VSA_EXPECT_SHA256"
  GOT="$(sha256sum "$ZIP" | cut -d' ' -f1)"
  [ "$GOT" = "$(printf '%s' "$VSA_EXPECT_SHA256" | tr 'A-F' 'a-f')" ] || die "the SHA-256 of $ZIP is $GOT, not the expected $VSA_EXPECT_SHA256. Nothing was changed."
  say "SHA-256 matches the pinned value."
fi
[ -d "$APP" ] || die "the current version is not in $APP (set VSA_APPS_DIR if it lives elsewhere)"
command -v python3 > /dev/null || die "python3 is needed to unpack the zip"
command -v npm > /dev/null || die "npm is not installed"

# ---- 0. the service file must point at the program that is about to be updated ----
# (A copy of the example unit with unedited paths makes the service fail to start, and then no deploy can help.)
UNIT_TEXT="$(sc cat "$IDLE_UNIT.service" 2> /dev/null)"
if [ -n "$UNIT_TEXT" ]; then
  UNIT_JS="$(printf '%s\n' "$UNIT_TEXT" | grep -oE '/[^ ]*vsa-idle\.js' | head -1)"
  if [ -n "$UNIT_JS" ] && [ ! -f "$UNIT_JS" ]; then
    die "$IDLE_UNIT.service starts $UNIT_JS, which does not exist. Fix ExecStart and WorkingDirectory in /etc/systemd/system/$IDLE_UNIT.service (they must point into $APP), run 'sudo systemctl daemon-reload', then deploy again. Nothing was changed."
  fi
  if [ -n "$UNIT_JS" ] && [ "$UNIT_JS" != "$APP/bin/vsa-idle.js" ]; then
    say "WARNING: $IDLE_UNIT.service starts $UNIT_JS, not $APP/bin/vsa-idle.js. This deploy updates $APP."
  fi
fi

# ---- 0b. memory limit for the program ----
# On a small machine Node's default heap limit (about 500 MB at 1 GB of RAM) is too low for 20+ accounts with big libraries.
# A drop-in file raises it; it is created only when missing, so a value you set yourself is never overwritten.
DROPIN_DIR="${VSA_DROPIN_DIR:-/etc/systemd/system/$IDLE_UNIT.service.d}"
read -r -a SUDO <<< "${VSA_SUDO-sudo}"
if [ -n "$UNIT_TEXT" ] && [ ! -f "$DROPIN_DIR/memory.conf" ] && ! printf '%s\n' "$UNIT_TEXT" | grep -q 'max-old-space-size'; then
  if "${SUDO[@]}" mkdir -p "$DROPIN_DIR" && printf '[Service]\nEnvironment=NODE_OPTIONS=--max-old-space-size=640\n' | "${SUDO[@]}" tee "$DROPIN_DIR/memory.conf" > /dev/null; then
    sc daemon-reload
    say "Set the Node memory limit to 640 MB ($DROPIN_DIR/memory.conf)."
  else
    say "WARNING: could not write $DROPIN_DIR/memory.conf; the memory limit stays at Node's default."
  fi
fi

# ---- 1. unpack and install next to the running version ----
rm -rf "$STAGE"
mkdir -p "$STAGE" || die "cannot create $STAGE"
cleanup_stage() { rm -rf "$STAGE"; }

python3 -c "import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$ZIP" "$STAGE" || { cleanup_stage; die "cannot unpack $ZIP"; }
NEW="$STAGE/vsa-core"
[ -f "$NEW/package.json" ] && [ -f "$NEW/bin/vsa-idle.js" ] || { cleanup_stage; die "the zip does not look like vsa-core (no vsa-core/package.json)"; }

VERSION="$(python3 -c "import json, sys; print(json.load(open(sys.argv[1]))['version'])" "$NEW/package.json" 2> /dev/null || echo '?')"
say "New version: $VERSION"

# "npm ci" installs exactly what package-lock.json says and does not rewrite it (npm install did, which made the integrity check report a changed file)
(cd "$NEW" && npm ci --no-audit --no-fund) || { cleanup_stage; die "npm ci failed (the lock file and package.json must agree); nothing was changed, the old version keeps running"; }
(cd "$NEW" && node bin/vsa-idle.js help > /dev/null) || { cleanup_stage; die "the new version does not start (node bin/vsa-idle.js help failed); nothing was changed"; }

# Panel modules run in a sandbox (Node permission model). Without it the R4R and 2FA pages would not load.
if ! node -e "const f=process.allowedNodeEnvironmentFlags; process.exit(f.has('--permission')||f.has('--experimental-permission')?0:1)"; then
  say "WARNING: this Node.js has no permission model, so the R4R and 2FA pages cannot start in their sandbox. Update Node (22.13 or newer),"
  say "         or set \"isolateModules\": false in config.json to run them inside the main process (less protection)."
fi

# Dependency audit of the new version: high-risk findings are listed here; they do not stop a deploy (the release gate is in CI).
(cd "$NEW" && node scripts/audit-gate.js --warn-only) 2>&1 | sed 's/^/  audit: /' | tail -n 12

# The encryption keys are made now, by you, in ~/.config/vsa-keys (mode 700). The service itself must not have to create them.
(cd "$NEW" && node bin/vsa-idle.js vault init) || { cleanup_stage; die "could not create the encryption keys; nothing was changed"; }

# Since 0.32.0 the Rep4Rep bot is part of the program. From the old bot only the list of accounts and the API key are taken over (sealed in
# the data folder); its database, passwords and cookies are left where they are (in the old folder) and are not used.
if [ -f "$APP/r4r/config.json" ] || [ -f "$R4R_DIR/panel/qr-accounts.json" ]; then
  (cd "$NEW" && node bin/vsa-idle.js r4r import-old --app "$APP/r4r") 2>&1 | sed 's/^/  r4r: /' || true
fi

# ---- 2. swap ----
say "Stopping the bot timer and swapping the folders."
sc stop "$BOT_UNIT.timer" "$BOT_UNIT.service" 2> /dev/null

# Plain copy of the secret files for a rollback to a version that cannot read sealed files. Private (mode 700), removed again below.
snapshot_secrets() {
  (umask 077; mkdir -p "$SNAP/data" "$SNAP/r4r/panel" "$SNAP/app") || return 1
  local f
  for f in tokens.json web-token; do [ -f "$DATA_DIR/$f" ] && cp -p "$DATA_DIR/$f" "$SNAP/data/$f"; done
  for f in steam-2fa.json steam-passwords.json; do [ -f "$R4R_DIR/$f" ] && cp -p "$R4R_DIR/$f" "$SNAP/r4r/$f"; done
  for f in "$R4R_DIR"/*.2fa-pending.json; do [ -f "$f" ] && cp -p "$f" "$SNAP/r4r/"; done
  [ -f "$R4R_DIR/panel/qr-sessions.json" ] && cp -p "$R4R_DIR/panel/qr-sessions.json" "$SNAP/r4r/panel/"
  [ -f "$APP/r4r/steamprofiles.db" ] && cp -p "$APP/r4r/steamprofiles.db" "$SNAP/app/"
  [ -f "$APP/r4r/config.json" ] && cp -p "$APP/r4r/config.json" "$SNAP/app/"
  return 0
}
restore_secrets() {
  [ -d "$SNAP" ] || return 0
  local f
  for f in "$SNAP"/data/*; do [ -f "$f" ] && cp -p "$f" "$DATA_DIR/"; done
  for f in "$SNAP"/r4r/*; do [ -f "$f" ] && cp -p "$f" "$R4R_DIR/"; done
  [ -f "$SNAP/r4r/panel/qr-sessions.json" ] && cp -p "$SNAP/r4r/panel/qr-sessions.json" "$R4R_DIR/panel/"
  [ -f "$SNAP/app/steamprofiles.db" ] && cp -p "$SNAP/app/steamprofiles.db" "$APP/r4r/"
  [ -f "$SNAP/app/config.json" ] && cp -p "$SNAP/app/config.json" "$APP/r4r/"
  return 0
}
snapshot_secrets || { cleanup_stage; sc start "$BOT_UNIT.timer"; die "cannot make the safety copy of the secret files; nothing was changed"; }

rm -rf "$OLD" "$FAILED"
mv "$APP" "$OLD" || { cleanup_stage; sc start "$BOT_UNIT.timer"; die "cannot move $APP aside"; }
if ! mv "$NEW" "$APP"; then
  mv "$OLD" "$APP"
  cleanup_stage
  sc start "$BOT_UNIT.timer"
  die "cannot put the new version in place; the old one was put back"
fi
cleanup_stage

# ---- 3. restart and watch ----
healthy() {
  local waited=0 state
  while [ "$waited" -lt "$WAIT" ]; do
    sleep 3
    waited=$((waited + 3))
    state="$(sc is-active "$IDLE_UNIT.service" 2> /dev/null)"
    [ "$state" = "active" ] || { say "  state after ${waited}s: ${state:-unknown}"; return 1; }
  done
  local restarts
  restarts="$(sc show -p NRestarts --value "$IDLE_UNIT.service" 2> /dev/null)"
  if [ -n "$restarts" ] && [ "$restarts" != "0" ]; then
    say "  the service restarted $restarts time(s) while being watched"
    return 1
  fi
  return 0
}

say "Restarting $IDLE_UNIT and watching it for ${WAIT}s."
sc reset-failed "$IDLE_UNIT.service" 2> /dev/null
sc restart "$IDLE_UNIT.service"

if healthy; then
  # The separate bot is replaced by the built-in one: its timer must not run any more.
  sc disable --now "$BOT_UNIT.timer" "$BOT_UNIT.service" 2> /dev/null
  rm -rf "$SNAP"
  say "Done: version $VERSION is running. The previous version is in $OLD."
  say "The Rep4Rep bot is built in now: switch it on in the panel (Rep4Rep page). The old bot timer ($BOT_UNIT.timer) was switched off."
  say "Leftovers of the old bot (database, passwords, cookies) are NOT used any more: after a check, remove them with  vsa-idle r4r purge-old"
  exit 0
fi

# ---- 4. back to the old version ----
say "The new version did not stay up. Putting the old one back."
sc stop "$IDLE_UNIT.service" 2> /dev/null
mv "$APP" "$FAILED"
mv "$OLD" "$APP" || die "CANNOT PUT THE OLD VERSION BACK: it is still in $OLD, the failed one in $FAILED. Move $OLD to $APP by hand. The plain copy of the secret files is in $SNAP."
restore_secrets
rm -rf "$SNAP"
sc reset-failed "$IDLE_UNIT.service" 2> /dev/null
sc restart "$IDLE_UNIT.service"
sleep 5
if [ "$(sc is-active "$IDLE_UNIT.service" 2> /dev/null)" = "active" ]; then
  sc start "$BOT_UNIT.timer"
  say "ROLLED BACK: the old version is running again. The failed one is in $FAILED."
  say "Why it failed:  journalctl -u $IDLE_UNIT -n 60 --no-pager"
  exit 1
fi
die "the old version does not run either (state: $(sc is-active "$IDLE_UNIT.service" 2> /dev/null)). Look at: journalctl -u $IDLE_UNIT -n 60 --no-pager"
