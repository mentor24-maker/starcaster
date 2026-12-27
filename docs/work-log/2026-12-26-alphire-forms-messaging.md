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

**Review round 1.** A reviewer opened it in a browser and found four slips,
now fixed. On Create Content, the "Saved Prompt (Optional)" caption stayed on
screen with nothing under it for formats that have no saved prompts; the caption
now hides with its box. On a phone the Tweet creator's boxes were squeezed to a
sliver (the page around the form kept a two-column layout with a wide second
column); it is now one column there, with each caption above its box. Two lists
of tick boxes (assets on a tweet, topic suggestions) lost the item names a
screen reader reads out; they have them again. The generated Posts options now
name their tick boxes and score lists. Create Content captions no longer mix
bold-with-colon and plain styles. Tests cover each.

### Review round 2

- The shared creator on Emails, Comments, Keywords, Hashtags, Descriptions, Transcripts and Calls to Action now shows "Saved Prompt (Optional)" and "Set Quality" as visible labels, the same as the Tweets and Posts creators.
- On Topics, both filter boxes have visible labels, and the Filter Topic box keeps the full-row width it had before.
- On Create Content, the "Saved Prompt (Optional)" captions take the same size and weight as every other label on that form.

### Review round 3

- On Topics, the "Filter by Format" list is back to the full row width it had before it got a label, so it no longer floats as a small box above the Filter Topic box.
- On Create Campaign, the content rows (Topics, Headline, Email Body and the others) now read in the same bold size as Campaign Name, Status and the rest, instead of mixing heavy and plain labels. Tests cover both.
