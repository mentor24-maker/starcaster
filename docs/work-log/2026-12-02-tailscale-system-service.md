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
