#!/bin/bash
#
# Keep Tailscale running on THIS machine — a launchd agent for `tailscaled`, the
# background half of Tailscale that carries the Funnel route production uses to
# reach the YouTube download helper (workers/youtube-media, port 8080).
# Ticket 86bcfn4yb.
#
#   ./scripts/install_tailscale.sh                # install it here (or repair it)
#   ./scripts/install_tailscale.sh --status       # installed? loaded? running? is Funnel on?
#   ./scripts/install_tailscale.sh --uninstall    # stop it and remove the schedule
#   ./scripts/install_tailscale.sh --print-plist  # the exact plist, installing nothing
#
# WHY THIS EXISTS. The README used to start tailscaled by hand with `nohup ... &`.
# That survives nothing: a crash, a sign-out, a reboot, and it is gone with no
# job to bring it back. It went down that way twice — off 2026-09-10 to 10-04
# (24 days, found when Dane tried a download), and again 2026-10-05 21:35 until
# this ticket. Production could not download a single video either time.
#
# PROVING THE RESTART, by hand, on the machine that owns the role:
#
#   ./scripts/install_tailscale.sh --status     # note the PID on the "loaded:" line
#   kill -9 <that pid>
#   sleep 15                                    # ThrottleInterval is 10s
#   ./scripts/install_tailscale.sh --status     # a DIFFERENT pid means KeepAlive worked
#
# THE FUNNEL ROUTE IS NOT IN THIS SCRIPT. `tailscale funnel --bg 8080` is saved
# in tailscaled's own state file (~/.tailscale/tailscaled.state), so it comes
# back by itself whenever tailscaled does. --status shows it; if it is ever
# missing, `$TS funnel --bg 8080` puts it back (README step 8).
#
# THE ONE HAND STEP is Dane's: the first `tailscale login`, in a browser. The
# state file keeps that sign-in, so restarts never need him again.
#
# IT DOES NOT DECIDE WHETHER THIS MACHINE MAY RUN IT. lib/nodeRoles.js does
# (role `youtube-media`, which is what the tunnel exists for); install refuses
# on a machine that does not own it, because a second machine claiming the same
# Tailscale hostname would steal the route.
#
# ANOTHER JOB MAY ALREADY KEEP TAILSCALE RUNNING (SC-952). Spirality's SP-492
# moves tailscaled to a system service, com.spirality.tailscaled, on the same
# state folder and socket. Two tailscaleds on one state folder fight, so when
# any other job's plist runs tailscaled on our socket, install changes nothing:
# loaded, it says which job has Tailscale; present but not loaded, it refuses
# and prints the command that starts that job (otherwise both would start at
# the next reboot). The job is found by its plist, whatever its label:
# scripts/lib/tailscaled_job.sh.
#   Two states need more than that, both found in review: a loaded job with no
# process is Tailscale DOWN, so install exits non-zero with its restart command
# rather than calling it running; and when OUR job is running beside the other
# job's idle plist, it never prints a bare start command (following it would
# start the second tailscaled), only "stop ours first, then start it", and
# --status warns that both would start at the next reboot.

set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LABEL="com.starcaster.tailscaled"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
ROLE="youtube-media"

STATE_DIR="$HOME/.tailscale"
SOCKET="$STATE_DIR/tailscaled.sock"
LOG="$HOME/Library/Logs/tailscaled.log"

# shellcheck source=lib/tailscaled_job.sh
. "$REPO/scripts/lib/tailscaled_job.sh"

find_bin() {
  local name="$1" c
  # TAILSCALE_BIN_DIR is looked in first; the tests point it at a fake.
  for c in ${TAILSCALE_BIN_DIR:+"$TAILSCALE_BIN_DIR/$name"} "/opt/homebrew/opt/tailscale/bin/$name" "/opt/homebrew/bin/$name" "/usr/local/bin/$name"; do
    [ -x "$c" ] && { echo "$c"; return 0; }
  done
  return 1
}

render_plist() {
  local DAEMON
  DAEMON="$(find_bin tailscaled || echo /opt/homebrew/opt/tailscale/bin/tailscaled)"
  local p
  for p in "$DAEMON" "$STATE_DIR" "$LOG"; do
    if ! printf '%s' "$p" | grep -Eq '^[A-Za-z0-9/._+@-]+$'; then
      echo "Refusing to write a plist: the path \"$p\" has a space or a character this script does not quote." >&2
      exit 1
    fi
  done
  # Userspace networking: no root, and Funnel exposes one local port outward
  # without routing anything into the machine's network stack (README step 8).
  cat <<PLIST_BODY
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$LABEL</string>
    <key>ProgramArguments</key>
    <array>
        <string>$DAEMON</string>
        <string>--tun=userspace-networking</string>
        <string>--statedir=$STATE_DIR</string>
        <string>--socket=$SOCKET</string>
    </array>
    <key>KeepAlive</key>
    <true/>
    <key>RunAtLoad</key>
    <true/>
    <key>ThrottleInterval</key>
    <integer>10</integer>
    <key>StandardOutPath</key>
    <string>$LOG</string>
    <key>StandardErrorPath</key>
    <string>$LOG</string>
</dict>
</plist>
PLIST_BODY
}

is_loaded() {
  launchctl list "$LABEL" >/dev/null 2>&1
}

# own_pid: the process id launchd reports for our job, "-" when it has none.
own_pid() {
  local row pid
  row="$(loaded_row)"
  pid="$(printf '%s\n' "$row" | awk 'NR==1{print $1}')"
  case "$pid" in ''|*[!0-9]*) echo "-" ;; *) echo "$pid" ;; esac
}

loaded_row() {
  local all
  all="$(launchctl list 2>/dev/null || true)"
  printf '%s\n' "$all" | grep -F "$LABEL" || true
}

status() {
  node -e '
    const { thisNode, checkRole } = require(process.argv[1] + "/lib/nodeRoles.js");
    const n = thisNode();
    console.log(`machine:  ${n.name || "(unnamed)"} (from ${n.source})`);
    const v = checkRole(process.argv[2]);
    console.log(`role:     ${v.owned ? `this machine owns ${process.argv[2]}` : `${process.argv[2]} is owned by ${v.owner}`}`);
  ' "$REPO" "$ROLE"

  local daemon cli
  if daemon="$(find_bin tailscaled)"; then echo "binary:   $daemon"; else echo "binary:   tailscaled NOT FOUND (brew install tailscale)"; fi
  if [ -f "$PLIST" ]; then echo "schedule: INSTALLED at $PLIST"; else echo "schedule: not installed on this machine"; fi
  local other
  other="$(tailscaled_keeper "$SOCKET" "$LABEL" || true)"
  if is_loaded; then
    echo "loaded:   yes — $(loaded_row)"
    echo "          (columns: PID, last exit code, label. A PID here means tailscaled is alive right now.)"
    if [ -n "$other" ]; then
      echo "          WARNING: $(tailscaled_describe "$other") also runs tailscaled on this socket; two on one"
      echo "          state folder fight. Remove this one: $0 --uninstall"
    fi
    local idle_too
    if idle_too="$(tailscaled_idle_job "$SOCKET" "$LABEL")"; then
      echo "          WARNING: $(printf '%s\n' "$idle_too" | cut -f1) ($(printf '%s\n' "$idle_too" | cut -f3)) is ALSO installed for this socket,"
      echo "          not loaded. After the next reboot both would start and fight. Do not start it while"
      echo "          this one is loaded; remove one of the two plists ($(printf '%s\n' "$idle_too" | cut -f4)"
      echo "          or this one, via $0 --uninstall)."
    fi
  elif [ -n "$other" ] && [ "$(tailscaled_job_pid "$other")" = "-" ]; then
    echo "loaded:   $LABEL is not; $(tailscaled_describe "$other") is loaded but has NO tailscaled process,"
    echo "          so Tailscale is not running on $SOCKET. launchd retries it; restart it now:"
    echo "          $(tailscaled_restart_command "$other")"
    local slog
    slog="$(tailscaled_job_log "$other")"
    [ -z "$slog" ] || echo "          If it keeps stopping, its log says why: $slog"
  elif [ -n "$other" ]; then
    echo "loaded:   $LABEL is not, and does not need to be: $(tailscaled_describe "$other")"
    echo "          keeps Tailscale running on $SOCKET"
  else
    local idle
    if idle="$(tailscaled_idle_job "$SOCKET" "$LABEL")"; then
      echo "loaded:   no — $(printf '%s\n' "$idle" | cut -f1) is installed for this socket but not loaded;"
      echo "          start it: $(tailscaled_start_command "$idle")"
    else
      echo "loaded:   no"
    fi
  fi

  local ok=0
  if cli="$(find_bin tailscale)"; then
    local st
    # Captured whole, then trimmed: piping straight into `head` lets the pipe
    # close early, and under pipefail that reads as tailscale having failed.
    if st="$("$cli" --socket "$SOCKET" status 2>&1)"; then
      echo "tailnet:  connected"
      printf '%s\n' "$st" | head -1 | sed 's/^/          /'
    else
      echo "tailnet:  NOT connected — $(printf '%s\n' "$st" | head -1)"
      ok=1
    fi
    local fs
    fs="$("$cli" --socket "$SOCKET" funnel status 2>&1 || true)"
    if printf '%s' "$fs" | grep -q 'Funnel on'; then
      echo "funnel:   on"
      printf '%s\n' "$fs" | grep -E 'https://|proxy' | sed 's/^/          /'
    else
      echo "funnel:   NOT on — production cannot reach the YouTube download helper"
      echo "          put it back with: $cli --socket $SOCKET funnel --bg 8080"
      ok=1
    fi
  fi
  if [ -f "$LOG" ]; then
    echo "log:      $LOG ($(wc -c < "$LOG" | tr -d ' ') bytes, last written $(date -r "$LOG" '+%Y-%m-%d %H:%M'))"
  fi
  echo
  echo "Can production reach it?  npm run worker-watch"
  return $ok
}

uninstall() {
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"
  echo "Removed $LABEL from this machine. Its state ($STATE_DIR — the sign-in and the"
  echo "Funnel route) is left in place, so installing again does not need Dane to sign in again."
  local other
  if other="$(tailscaled_keeper "$SOCKET" "$LABEL")" && [ "$(tailscaled_job_pid "$other")" = "-" ]; then
    local ulog
    ulog="$(tailscaled_job_log "$other")"
    echo "$(tailscaled_describe "$other") is loaded but has no tailscaled process yet, so Tailscale is NOT"
    echo "running and production cannot reach the YouTube download helper right now. launchd retries it;"
    echo "check with: $0 --status    restart it: $(tailscaled_restart_command "$other")"
    [ -z "$ulog" ] || echo "If it keeps stopping, its log says why: $ulog"
  elif other="$(tailscaled_keeper "$SOCKET" "$LABEL")"; then
    echo "Tailscale is still running: $(tailscaled_describe "$other") keeps it up on the same socket,"
    echo "so production can still reach the YouTube download helper."
  elif other="$(tailscaled_idle_job "$SOCKET" "$LABEL")"; then
    # Installing ours again would refuse beside this plist, so name the job
    # that will carry Tailscale instead.
    echo "Production cannot reach the YouTube download helper until Tailscale runs again."
    echo "$(printf '%s\n' "$other" | cut -f1) ($(printf '%s\n' "$other" | cut -f3)) is installed for this socket; start it:"
    echo "  $(tailscaled_start_command "$other")"
  else
    echo "Production cannot reach the YouTube download helper until it is installed again."
  fi
}

install_it() {
  local verdict
  verdict="$(node -e '
    const { checkRole } = require(process.argv[1] + "/lib/nodeRoles.js");
    const v = checkRole(process.argv[2]);
    console.log(v.owned ? "yes" : `no ${v.owner}`);
  ' "$REPO" "$ROLE")"
  if [ "$verdict" != "yes" ]; then
    echo "Refusing to install: lib/nodeRoles.js gives the $ROLE role to ${verdict#no }, not this machine." >&2
    echo "The Tailscale tunnel belongs with the helper it carries traffic to." >&2
    exit 3
  fi
  # Another job already runs tailscaled on this socket (Spirality's system
  # service, SC-952): leave it alone. Checked BEFORE the stray sweep below,
  # which would otherwise kill that job's tailscaled as one "started by hand".
  local other
  if other="$(tailscaled_keeper "$SOCKET" "$LABEL")"; then
    if [ "$(tailscaled_job_pid "$other")" = "-" ] && is_loaded && [ "$(own_pid)" != "-" ]; then
      # Ours is running; the other is loaded too but cannot start beside it
      # (it would fail on the socket ours holds). Tailscale is UP. Restarting
      # the other job cannot help; handing over means removing ours first.
      echo "Changing nothing: $LABEL is running Tailscale (pid $(own_pid)), and $(tailscaled_describe "$other")" >&2
      echo "is loaded too but cannot start beside it. Tailscale is up; production can reach the helper." >&2
      echo "To hand over to $(printf '%s\n' "$other" | cut -f1): remove this one ($0 --uninstall)," >&2
      echo "then restart that one: $(tailscaled_restart_command "$other")" >&2
      exit 1
    fi
    if [ "$(tailscaled_job_pid "$other")" = "-" ] && is_loaded; then
      # Both loaded, neither has a process: Tailscale is DOWN and launchd is
      # retrying both. Restarting one while the other keeps retrying is the
      # fight itself; one of the two has to go first.
      echo "Changing nothing, but Tailscale is NOT running: $LABEL and $(printf '%s\n' "$other" | cut -f1) ($(printf '%s\n' "$other" | cut -f3))" >&2
      echo "are BOTH loaded and neither has a tailscaled process, so production cannot reach the YouTube download helper." >&2
      echo "One of them must be removed first. To keep $(printf '%s\n' "$other" | cut -f1): remove ours ($0 --uninstall)," >&2
      echo "then restart that one: $(tailscaled_restart_command "$other")" >&2
      exit 1
    fi
    if [ "$(tailscaled_job_pid "$other")" = "-" ]; then
      # Loaded but no process: launchd has the job, and Tailscale is DOWN
      # (crash-looping, or stopped). Still not ours to replace, but never
      # reported as "already keeps Tailscale running".
      local olog
      olog="$(tailscaled_job_log "$other")"
      echo "Changing nothing, but Tailscale is NOT running: $(printf '%s\n' "$other" | cut -f1) ($(printf '%s\n' "$other" | cut -f3))" >&2
      echo "is loaded and has no tailscaled process right now, so production cannot reach the YouTube download helper." >&2
      echo "Restart it: $(tailscaled_restart_command "$other")" >&2
      if [ -n "$olog" ]; then
        echo "If it keeps stopping, its log says why: $olog" >&2
      fi
      echo "Installing $LABEL beside it would start a second tailscaled on the same state folder." >&2
      exit 1
    fi
    echo "Changing nothing: $(tailscaled_describe "$other") already keeps Tailscale running on $SOCKET."
    echo "A second tailscaled on the same state folder would fight it."
    if is_loaded; then
      if [ "$(own_pid)" != "-" ]; then
        echo "Note: $LABEL is ALSO loaded, so two are running. Remove this one: $0 --uninstall"
      else
        echo "Note: $LABEL is ALSO loaded (no process right now; it cannot start beside the other one)."
        echo "Remove this one: $0 --uninstall"
      fi
    fi
    return 0
  fi
  if other="$(tailscaled_idle_job "$SOCKET" "$LABEL")"; then
    local oname okind
    oname="$(printf '%s\n' "$other" | cut -f1)"
    okind="$(printf '%s\n' "$other" | cut -f3)"
    if is_loaded && [ "$(own_pid)" = "-" ]; then
      # Ours is loaded but has no process: Tailscale is DOWN. Say so, and
      # offer the same pick-one choice.
      echo "Changing nothing, but Tailscale is NOT running: $LABEL is loaded and has no tailscaled process," >&2
      echo "so production cannot reach the YouTube download helper. $oname ($okind) is ALSO installed" >&2
      echo "for this socket but not loaded; after the next reboot both would start and fight. Pick one:" >&2
      echo "  - to keep $LABEL: remove the other plist, $(printf '%s\n' "$other" | cut -f4)," >&2
      echo "    then restart this one: launchctl kickstart -k gui/$(id -u)/$LABEL" >&2
      echo "  - to switch to $oname: first stop this one ($0 --uninstall), THEN start it:" >&2
      echo "      $(tailscaled_start_command "$other")" >&2
      exit 1
    fi
    if is_loaded; then
      # Ours is running. Printing the other job's bare start command here would
      # start a second tailscaled on the same state folder: the very fight
      # this check exists to prevent.
      echo "Changing nothing: $LABEL is running Tailscale now, and $oname ($okind) is ALSO installed" >&2
      echo "for this socket but not loaded. After the next reboot both would start and fight. Pick one:" >&2
      echo "  - to switch to $oname: first stop this one ($0 --uninstall), THEN start it:" >&2
      echo "      $(tailscaled_start_command "$other")" >&2
      echo "  - to keep $LABEL: remove the other plist, $(printf '%s\n' "$other" | cut -f4)" >&2
      echo "Do not start $oname while $LABEL is still loaded." >&2
      exit 1
    fi
    echo "Refusing to install: $oname ($okind) is installed for this socket" >&2
    echo "but not loaded. Installing $LABEL beside it would start two tailscaleds at the next reboot." >&2
    local hand
    hand="$(pgrep -f 'tailscaled.*--socket' || true)"
    if [ -n "$hand" ]; then
      echo "A tailscaled started by hand is running now (pid $(echo $hand)). Stop it first, THEN start that job," >&2
      echo "or the second copy fails on the socket the first holds:" >&2
      echo "  kill $(echo $hand)" >&2
      echo "  $(tailscaled_start_command "$other")" >&2
    else
      echo "Start that one instead: $(tailscaled_start_command "$other")" >&2
    fi
    exit 1
  fi

  if ! find_bin tailscaled >/dev/null; then
    echo "tailscaled is not installed here:  brew install tailscale" >&2
    exit 1
  fi

  # A copy started by hand (the old README way) holds the socket; a second one
  # would fail to start and launchd would restart it every 10 seconds forever.
  local stray
  stray="$(pgrep -f 'tailscaled.*--socket' || true)"
  if [ -n "$stray" ] && ! is_loaded; then
    echo "Stopping a tailscaled started by hand (pid $stray) so launchd can own it."
    kill $stray 2>/dev/null || true
    sleep 2
  fi

  mkdir -p "$STATE_DIR" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
  render_plist > "$PLIST"
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  echo "Installed $LABEL — kept alive by launchd, restarted after a stop or a reboot."
  echo "Giving it 10 seconds to reconnect..."
  sleep 10
  echo
  status
}

MODE="${1:-}"
[ $# -le 1 ] || { echo "usage: $0 [--install | --uninstall | --status | --print-plist]" >&2; exit 2; }

case "$MODE" in
  --uninstall|--remove) uninstall ;;
  --status)             status ;;
  --print-plist)        render_plist ;;
  ""|--install)         install_it ;;
  *) echo "usage: $0 [--install | --uninstall | --status | --print-plist]" >&2; exit 2 ;;
esac
