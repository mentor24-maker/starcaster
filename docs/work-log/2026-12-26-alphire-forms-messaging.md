## 2026-12-26 — Restyle the forms on StarCaster's Messaging and Campaigns screens to Alphire UX

Every box on the Messaging and Campaigns screens now has a name you can always
see. Before, many of them (Articles, Reports, White Papers, eBooks, the Content
Formats form, the editors for headlines, taglines and the rest) showed their
name only as faint text inside the empty box, which disappears the moment you
start typing. The name now sits above the box. The boxes themselves, and what
they save, are unchanged; a new test lists each form's fields as they were on
`main` and fails if one goes missing.

Following Dane's plan on SC-1175, box widths are narrowed only on forms that
were opened and measured: the Tweet creator and Edit Tweet. Every other form
keeps its present width. Create Campaign showed its Lead Magnet row twice; the
copy the script never read is gone. Published pages and clients' sites are not
touched (all new rules apply only inside the admin).
