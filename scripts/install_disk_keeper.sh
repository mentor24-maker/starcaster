#!/bin/bash
#
# Install (or remove) the disk keeper schedule on THIS machine (every 15 minutes).
#
#   ./scripts/install_disk_keeper.sh              # install here
#   ./scripts/install_disk_keeper.sh --status     # installed? loaded? last run?
#   ./scripts/install_disk_keeper.sh --uninstall  # remove it from here
#
# WHY 15 MINUTES: the Mini lost 2-3 GiB an hour on 2026-12-11 (SC-988), and the
# keeper acts 20 GB above Reel Spinner's 50 GB floor, so a quarter-hour gap
# leaves hours of margin. It needs no secrets, so it runs plain `node`, not
# under Doppler. Ownership is decided at RUN time by lib/nodeRoles.js (role
# `disk-keeper`), so installing on another machine is harmless: it wakes, says
# whose job it is, and exits.

set -euo pipefail

LABEL="com.starcaster.disk-keeper"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/disk-keeper.log"
INTERVAL_SECONDS=900

status() {
  node -e '
    const { thisNode, checkRole } = require(process.argv[1] + "/lib/nodeRoles.js");
    const n = thisNode(); const v = checkRole("disk-keeper");
    console.log(`machine:  ${n.name || "(unnamed)"} (from ${n.source})`);
    console.log(`owns it:  ${v.owned ? "yes" : `no — ${v.owner || "nobody"} does`}`);
  ' "$REPO"
  if [ -f "$PLIST" ]; then echo "schedule: INSTALLED at $PLIST (every $((INTERVAL_SECONDS / 60)) minutes)"; else echo "schedule: not installed on this machine"; fi
  if launchctl list "$LABEL" >/dev/null 2>&1; then
    echo "loaded:   yes — $(launchctl list | grep -F "$LABEL" || true)"
    echo "          (columns: PID, last exit code, label. '-' for PID is normal between runs; exit 0 = free space fine.)"
  else
    echo "loaded:   no"
  fi
  if [ -f "$LOG" ]; then
    echo "log:      $LOG (last written $(date -r "$LOG" '+%Y-%m-%d %H:%M'))"
    echo "last:     $(grep '^disk-keeper:' "$LOG" | tail -1 || true)"
  else
    echo "log:      $LOG (nothing written yet)"
  fi
  node -e '
    const hb = require(process.argv[1] + "/lib/nodeHeartbeat.js");
    const b = hb.readBeat({ role: "disk-keeper" });
    if (b.found) console.log(`beat:     last local beat ${b.beat.at}`);
    else if (b.readable) console.log("beat:     none recorded yet");
    else console.log(`beat:     could not be read — ${b.why}`);
  ' "$REPO"
}

uninstall() {
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"
  echo "Removed $LABEL from this machine."
}

install_it() {
  if [ -f "$REPO/.git" ] && grep -q '^gitdir:.*worktrees' "$REPO/.git" 2>/dev/null; then
    echo "Refusing to install: $REPO is a worktree, and worktrees get deleted when their work ships." >&2
    echo "Run this from the main checkout instead." >&2
    exit 1
  fi
  local NODE_BIN; NODE_BIN="$(command -v node || true)"
  if [ -z "$NODE_BIN" ]; then echo "Cannot find node on this machine." >&2; exit 1; fi
  if ! command -v tmutil >/dev/null; then echo "Cannot find tmutil — this job is for macOS." >&2; exit 1; fi
  local p
  for p in "$NODE_BIN" "$REPO"; do
    if ! printf '%s' "$p" | grep -Eq '^[A-Za-z0-9/._+@-]+$'; then
      echo "Refusing to write a plist: the path \"$p\" has a character this script does not quote." >&2
      exit 1
    fi
  done
  mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
  cat > "$PLIST" <<PLIST_BODY
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$LABEL</string>
    <key>ProgramArguments</key>
    <array>
        <string>$NODE_BIN</string>
        <string>$REPO/scripts/disk_keeper.mjs</string>
    </array>
    <key>WorkingDirectory</key>
    <string>$REPO</string>
    <key>StartInterval</key>
    <integer>$INTERVAL_SECONDS</integer>
    <key>RunAtLoad</key>
    <true/>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
        <key>HOME</key>
        <string>$HOME</string>
    </dict>
    <key>StandardOutPath</key>
    <string>$LOG</string>
    <key>StandardErrorPath</key>
    <string>$LOG</string>
</dict>
</plist>
PLIST_BODY
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  echo "Installed $LABEL — runs every $((INTERVAL_SECONDS / 60)) minutes from $REPO."
  echo
  status
}

case "${1:-}" in
  --uninstall|--remove) uninstall ;;
  --status)             status ;;
  ""|--install)         install_it ;;
  *) echo "usage: $0 [--install | --uninstall | --status]" >&2; exit 2 ;;
esac
