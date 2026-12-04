# shellcheck shell=bash
#
# Which launchd job keeps tailscaled running on a given socket? (SC-952)
#
# Sourced by scripts/install_tailscale.sh and scripts/install_browser_door.sh,
# so the two can never disagree about it.
#
# WHY NOT ONE FIXED LABEL. Until Spirality's SP-492, the only job was
# StarCaster's own desktop-session job, com.starcaster.tailscaled. SP-492 hands
# Tailscale to a system service, com.spirality.tailscaled in
# /Library/LaunchDaemons, which macOS starts at boot with nobody logged in. It
# runs the same tailscaled on the same state folder and the same socket, so the
# Funnel routes keep working. A check written against one label would read that
# working tunnel as down, and an installer would start a second tailscaled on
# the same state folder, where the two fight.
#
# So the job is found by WHAT IT RUNS, not by its name: any plist in the user's
# LaunchAgents or in /Library/LaunchDaemons whose arguments run tailscaled with
# this socket. That is the same test Spirality's own installer uses to find
# StarCaster's job (`<string>--socket=...</string>` plus a `.../tailscaled`
# program argument), so each side recognises the other.
#
# LOADED IS ASKED OF LAUNCHD, NOT GUESSED FROM THE PLIST. `launchctl list`
# without sudo does not show system services at all, so it would call the
# system service "not loaded" every time. `launchctl print <domain>/<label>`
# shows either kind and needs no sudo. Its output is captured whole, never
# piped (a pipe straight off launchctl SIGPIPEs it, and pipefail turns that into
# "not loaded": scripts/builder/studioWorkerInstaller.test.js has that story).
#
# TAILSCALED_PLIST_DIRS (colon-separated) replaces the two folders searched.
# The tests set it to throwaway folders, so no test ever reads or touches this
# machine's real Tailscale. A folder whose name ends in LaunchDaemons is the
# system domain; any other is the desktop session (gui/<uid>).

# tailscaled_plist_dirs: the folders searched, one per line.
tailscaled_plist_dirs() {
  local dirs="${TAILSCALED_PLIST_DIRS:-$HOME/Library/LaunchAgents:/Library/LaunchDaemons}"
  printf '%s\n' "$dirs" | tr ':' '\n'
}

# tailscaled_plist_label PLIST: the plist's Label, read from its XML.
tailscaled_plist_label() {
  awk '
    /<key>Label<\/key>/ { want = 1; sub(/.*<key>Label<\/key>/, "") }
    want && /<string>/ {
      s = $0; sub(/.*<string>/, "", s); sub(/<\/string>.*/, "", s); print s; exit
    }
  ' "$1"
}

# tailscaled_plist_runs_socket PLIST SOCKET: does this plist run tailscaled on
# that socket? Both forms of the argument count: `--socket=<path>` as one
# string, and `--socket` followed by `<path>` as two.
tailscaled_plist_runs_socket() {
  local f="$1" sock="$2"
  grep -q '<string>[^<]*/tailscaled</string>' "$f" || return 1
  grep -qF -- "<string>--socket=$sock</string>" "$f" && return 0
  grep -qF -- "<string>$sock</string>" "$f" && grep -qF -- "<string>--socket</string>" "$f"
}

# tailscaled_job_state DOMAIN LABEL: prints "loaded <pid or ->" or "not-loaded".
tailscaled_job_state() {
  local out pid
  if out="$(launchctl print "$1/$2" 2>/dev/null)"; then
    pid="$(printf '%s\n' "$out" | sed -n 's/^[[:space:]]*pid = \([0-9][0-9]*\)$/\1/p;/^[[:space:]]*pid = [0-9][0-9]*$/q')"
    echo "loaded ${pid:--}"
  else
    echo "not-loaded"
  fi
}

# tailscaled_jobs SOCKET: every job whose plist runs tailscaled on SOCKET, one
# per line, tab-separated:
#   <label> <domain> <kind> <plist> <loaded|not-loaded> <pid or ->
# kind is "system service" or "desktop-session job". Prints nothing when no
# plist runs tailscaled on that socket.
tailscaled_jobs() {
  local sock="$1" dir f label domain kind state
  while IFS= read -r dir; do
    [ -n "$dir" ] && [ -d "$dir" ] || continue
    for f in "$dir"/*.plist; do
      [ -f "$f" ] && [ -r "$f" ] || continue
      tailscaled_plist_runs_socket "$f" "$sock" || continue
      label="$(tailscaled_plist_label "$f")"
      [ -n "$label" ] || continue
      case "$dir" in
        */LaunchDaemons|*/LaunchDaemons/) domain="system"; kind="system service" ;;
        *) domain="gui/$(id -u)"; kind="desktop-session job" ;;
      esac
      state="$(tailscaled_job_state "$domain" "$label")"
      if [ "$state" = "not-loaded" ]; then
        printf '%s\t%s\t%s\t%s\tnot-loaded\t-\n' "$label" "$domain" "$kind" "$f"
      else
        printf '%s\t%s\t%s\t%s\tloaded\t%s\n' "$label" "$domain" "$kind" "$f" "${state#loaded }"
      fi
    done
  done < <(tailscaled_plist_dirs)
}

# tailscaled_keeper SOCKET [EXCEPT_LABEL]: a LOADED job on SOCKET (other than
# EXCEPT_LABEL, when given), as one tailscaled_jobs line. Exit 1 if none.
# A loaded job WITH a process is preferred over one without, so that when two
# are loaded the answer is the one actually running Tailscale. Callers must
# still check the pid (tailscaled_job_pid): "loaded" is not "running" (SC-952).
tailscaled_keeper() {
  local sock="$1" except="${2:-}" line fallback=""
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    [ -n "$except" ] && [ "${line%%$'\t'*}" = "$except" ] && continue
    [ "$(printf '%s\n' "$line" | cut -f5)" = "loaded" ] || continue
    if [ "$(tailscaled_job_pid "$line")" != "-" ]; then
      printf '%s\n' "$line"
      return 0
    fi
    [ -n "$fallback" ] || fallback="$line"
  done < <(tailscaled_jobs "$sock")
  [ -n "$fallback" ] || return 1
  printf '%s\n' "$fallback"
}

# tailscaled_idle_job SOCKET [EXCEPT_LABEL]: the first job on SOCKET whose plist
# is present but NOT loaded (other than EXCEPT_LABEL). Exit 1 if none.
tailscaled_idle_job() {
  local sock="$1" except="${2:-}" line
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    [ -n "$except" ] && [ "${line%%$'\t'*}" = "$except" ] && continue
    [ "$(printf '%s\n' "$line" | cut -f5)" = "not-loaded" ] || continue
    printf '%s\n' "$line"
    return 0
  done < <(tailscaled_jobs "$sock")
  return 1
}

# tailscaled_describe LINE: one plain sentence naming a tailscaled_jobs line,
# e.g. "com.spirality.tailscaled (system service, pid 412)".
tailscaled_describe() {
  local label kind pid
  label="$(printf '%s\n' "$1" | cut -f1)"
  kind="$(printf '%s\n' "$1" | cut -f3)"
  pid="$(printf '%s\n' "$1" | cut -f6)"
  if [ "$pid" = "-" ] || [ -z "$pid" ]; then
    echo "$label ($kind, loaded, no pid right now)"
  else
    echo "$label ($kind, pid $pid)"
  fi
}

# tailscaled_start_command LINE: the command that starts a job that is present
# but not loaded. A system service needs sudo; a desktop-session job does not.
tailscaled_start_command() {
  local domain plist
  domain="$(printf '%s\n' "$1" | cut -f2)"
  plist="$(printf '%s\n' "$1" | cut -f4)"
  if [ "$domain" = "system" ]; then
    echo "sudo launchctl bootstrap system $plist"
  else
    echo "launchctl bootstrap $domain $plist"
  fi
}

# tailscaled_job_pid LINE: the pid field of a tailscaled_jobs line, "-" if none.
tailscaled_job_pid() {
  local pid
  pid="$(printf '%s\n' "$1" | cut -f6)"
  echo "${pid:--}"
}

# tailscaled_restart_command LINE: the command that restarts a job launchd
# already has loaded (one with no process right now, say). A system service
# needs sudo; a desktop-session job does not.
tailscaled_restart_command() {
  local domain label
  domain="$(printf '%s\n' "$1" | cut -f2)"
  label="$(printf '%s\n' "$1" | cut -f1)"
  if [ "$domain" = "system" ]; then
    echo "sudo launchctl kickstart -k system/$label"
  else
    echo "launchctl kickstart -k $domain/$label"
  fi
}

# tailscaled_job_log LINE: the log file the job's plist names (its
# StandardErrorPath, else StandardOutPath). Prints nothing if it names none.
tailscaled_job_log() {
  local plist
  plist="$(printf '%s\n' "$1" | cut -f4)"
  [ -r "$plist" ] || return 0
  awk '
    /<key>StandardErrorPath<\/key>/ { want = "err"; next }
    /<key>StandardOutPath<\/key>/ { want = "out"; next }
    want && /<string>/ {
      s = $0; sub(/.*<string>/, "", s); sub(/<\/string>.*/, "", s)
      if (want == "err") err = s; else if (out == "") out = s
      want = ""
    }
    END { if (err != "") print err; else if (out != "") print out }
  ' "$plist"
}
