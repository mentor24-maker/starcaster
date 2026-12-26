## 2026-12-26 — Number fields on CRM contacts show the whole number

On the CRM Add and Edit Contact screen, a client's Number field (a budget or a
member number) had shrunk to a box that cut `12500000` down to `125000`, which
reads as a different number. Number fields there now use the short-field width,
so the whole value shows. The saved value was never changed. The docs also now
note the one Contacts list that stays narrower than before.
