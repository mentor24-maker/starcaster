## 2026-12-17 — The WordPress export checks it has every blog post (#1279)

The export now counts distinct posts, not just rows, so a post read twice while another is missed can no longer pass as complete. If the posts changed while it ran, it refuses and asks you to try again. Posts with equal dates now always come back in the same order.
