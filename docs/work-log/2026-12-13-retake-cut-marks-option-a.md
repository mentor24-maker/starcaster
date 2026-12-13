## 2026-12-13 — Mark retakes in cut marks by comparing the recording to its script (#1181), round 5

Four review rounds each found a way the retake finder could cut a good read: a recap of a line said a minute later, or a line whose last word the transcriber misheard, looked like an earlier take. Dane chose option A: narrow the rule instead of adding more guards.

Two changes. A try is cut only when its restart starts within 4 seconds of where the try ended, so a recap later in the recording can never cut anything. And a read whose last word was misheard still counts as a full read, so it is not mistaken for an abandoned try. Both have tests, and each was break-tested by undoing it and watching its test fail.
