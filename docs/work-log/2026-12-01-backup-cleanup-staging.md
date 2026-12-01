## 2026-12-01 — The Mini's disk filled up because the machine backup leaves a 580 MB temp folder behind on every run and retried a failed push every 10 minutes (#1137)

The Mini's backup copies about 600 MB into a temporary folder before sending it to GitHub, and it only cleaned that folder up when everything went right. Overnight on 11/30 the send kept failing, the backup retried every ten minutes, and each try left another 600 MB behind until the disk was full. The tracker went down on 12/1.

Now the backup always deletes its temporary copy, however the run ends. It also sweeps up any copy an earlier run left behind, and it will not start if it would leave less than 10 GB free. When it skips for that reason, it says so loudly.

While testing this, we also found why the send to GitHub failed: a 560 MB log file that should have been cut down to its last 256 KB was being sent whole, and GitHub refuses anything over 100 MB. That fix belongs to the follow-up ticket, SC-950.
