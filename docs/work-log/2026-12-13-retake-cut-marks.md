## 2026-12-13 — Mark retakes in cut marks by comparing the recording to its script (SC-998)

When a recording is linked to a teleprompter script, Reel Spinner now lines up what was actually said against the script's lines. If a line was started more than once, every try before the last full read is marked as a "retake", and the rough cut leaves those stretches out. Footage shows them labelled "retake" with the script line they repeat, and counts them in its summary.

It is deliberately cautious: a try only counts when it opens with the same first five words as the script line, short lines are never matched, and two lines that open alike are left alone. When unsure, the speech stays. Recordings with no script (or a deleted or empty one) are cut exactly as before. If the script cannot be fetched because of an outage, the job waits and tries again rather than quietly cutting without it.
