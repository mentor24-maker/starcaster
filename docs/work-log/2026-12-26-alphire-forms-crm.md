## 2026-12-26 — Restyle the forms on StarCaster's CRM, Contacts and Settings screens to Alphire UX

Every box on the CRM, Contacts, Segments and Settings screens now has a label
that is tied to it, so a screen reader and a click on the label both reach the
box. Labels line up on the left at one shared size, and boxes are sized to what
goes in them (a name, a sentence, a number) instead of stretching across the
whole screen.

The change is fenced to those admin screens, so a form on a client's published
page looks exactly as it did. A new check, F1, fails the build if one of these
three screens gets a box with no label, and prints how many unlabelled boxes
the other screens still have, so the next tickets know where to start. Inline
widths and colours on these screens moved into the stylesheet.
