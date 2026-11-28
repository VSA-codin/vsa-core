#!/usr/bin/env bash
# Owner: VSA
# Discord: ._vsa
# GitHub: https://github.com/VSA-codin
# deploy.sh - puts a new vsa-core zip in place and goes back to the old version by itself if the new one does not stay up.
#
# Use:   bash ~/apps/vsa-core/deploy/deploy.sh /home/USER/vsa-core-vX.Y.Z.zip
#
# Order of work (nothing is touched until the new version is unpacked and installed):
#   1. unpack the zip next to the current version and run "npm install" there; any failure stops here, the old version keeps running;
#   2. stop the Rep4Rep bot timer, move the old version aside (vsa-core.old), put the new one in its place, copy the bot's
#      steamprofiles.db and config.json over;
#   3. restart vsa-idle and watch it for VSA_DEPLOY_WAIT seconds (45 by default): it must stay "active" and not restart;
#   4. if it does not, the old version is put back and started again, and the failed one is kept as vsa-core.failed to look at.
# The data in ~/.config/vsa-idle and ~/.config/r4r is never touched. Settings you can change with environment variables:
#   VSA_APPS_DIR (default ~/apps), VSA_IDLE_UNIT (vsa-idle), VSA_BOT_UNIT (r4r-bot), VSA_SYSTEMCTL (sudo systemctl), VSA_DEPLOY_WAIT.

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
[ -d "$APP" ] || die "the current version is not in $APP (set VSA_APPS_DIR if it lives elsewhere)"
command -v python3 > /dev/null || die "python3 is needed to unpack the zip"
command -v npm > /dev/null || die "npm is not installed"

# ---- 1. unpack and install next to the running version ----
rm -rf "$STAGE"
mkdir -p "$STAGE" || die "cannot create $STAGE"
cleanup_stage() { rm -rf "$STAGE"; }

python3 -c "import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$ZIP" "$STAGE" || { cleanup_stage; die "cannot unpack $ZIP"; }
NEW="$STAGE/vsa-core"
[ -f "$NEW/package.json" ] && [ -f "$NEW/bin/vsa-idle.js" ] || { cleanup_stage; die "the zip does not look like vsa-core (no vsa-core/package.json)"; }

VERSION="$(python3 -c "import json, sys; print(json.load(open(sys.argv[1]))['version'])" "$NEW/package.json" 2> /dev/null || echo '?')"
say "New version: $VERSION"

(cd "$NEW" && npm install --no-audit --no-fund) || { cleanup_stage; die "npm install failed; nothing was changed, the old version keeps running"; }
(cd "$NEW" && node bin/vsa-idle.js help > /dev/null) || { cleanup_stage; die "the new version does not start (node bin/vsa-idle.js help failed); nothing was changed"; }

# ---- 2. swap ----
say "Stopping the bot timer and swapping the folders."
sc stop "$BOT_UNIT.timer" "$BOT_UNIT.service" 2> /dev/null

for f in steamprofiles.db config.json; do
  if [ -f "$APP/r4r/$f" ]; then
    mkdir -p "$NEW/r4r"
    cp -p "$APP/r4r/$f" "$NEW/r4r/$f" || { cleanup_stage; sc start "$BOT_UNIT.timer"; die "cannot copy r4r/$f; nothing was changed"; }
  fi
done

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
  sc start "$BOT_UNIT.timer"
  say "Done: version $VERSION is running. The previous version is in $OLD."
  exit 0
fi

# ---- 4. back to the old version ----
say "The new version did not stay up. Putting the old one back."
sc stop "$IDLE_UNIT.service" 2> /dev/null
mv "$APP" "$FAILED"
mv "$OLD" "$APP" || die "CANNOT PUT THE OLD VERSION BACK: it is still in $OLD, the failed one in $FAILED. Move $OLD to $APP by hand."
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
