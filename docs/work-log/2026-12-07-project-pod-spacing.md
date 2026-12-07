## 2026-12-07 — Add vertical margin between pods on Project settings (#1148)

On Settings › Projects › Edit, several of the section boxes touched each other.
The rule that spaced them switched itself off for the "last" box in a group, and
four of the boxes each sit in their own wrapper, so all four counted as last.
Every box now has the same 10px gap.

The little fold arrows drew only about 4px wide. They are now 10px wide. The
arrow is a text character that fills only about a quarter of its type size,
which is why the number in the style file looks so much bigger than 10.
