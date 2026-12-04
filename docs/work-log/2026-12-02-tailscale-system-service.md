## 2026-12-02 — Accept Spirality's Tailscale system service in the browser door and Tailscale scripts (#1140)

Tailscale is what gives the Mini its public web address; the YouTube download
helper, the sign-in window and the tracker's public page all depend on it.
Spirality is about to run Tailscale as a system service that starts when the
Mac boots, even with nobody logged in, in place of StarCaster's own job.

Two StarCaster scripts only knew the old job's name. One would have reported a
working tunnel as down and refused to install the sign-in window's route. The
other could have stopped Spirality's Tailscale and started a second copy next
to it, and two copies sharing one saved sign-in fight each other.

Both scripts now recognise Tailscale by what the job runs, not by what it is
called, so either setup counts. When another job already keeps Tailscale
running, the Tailscale installer leaves it alone and says which job it is; when
that job is installed but switched off, it refuses and prints the one command
that turns it on. Tests run the real scripts against stand-in tools, so none of
them can touch the Mini's real Tailscale.

**After review sent it back.** Three states that mix the old and new setups were still wrong, and are fixed now: with StarCaster's Tailscale running and Spirality's service installed but switched off, the installer used to say "start that one", which would have started a second copy; it now says to stop ours first. A service that is switched on but has no running program is now reported as Tailscale being down, with the command to restart it, instead of "already running". And the browser door install now prints the start command itself rather than pointing at a script that would refuse.
