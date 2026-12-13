## 2026-12-13 — Mark retakes in cut marks by comparing the recording to its script (#1181)

Second review round: a script line whose words also appear inside a different line (teaching scripts repeat key phrases) was being treated as a second take of the first line, so a line read exactly once could be cut. A take of one line is now ignored when it starts inside the stretch another line's read covers. Both review cases are tests; each fails without the fix.
