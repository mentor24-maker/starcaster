## 2026-12-27 — Check every StarCaster admin screen against the Alphire UX rulebook and retire the old rule pages

This is the last ticket in the series that moved StarCaster's admin screens to the shared Alphire UX look. A browser opened all 183 admin screens at 1440 and 1024 pixels wide, with made-up data, and measured them. `docs/ALPHIRE_UX.md` now has a table of every rule, saying whether it is met, what checks it, or why it is an exception.

The old rule pages are retired so one rule is not written twice with two meanings. In `docs/UI_RULES.md`, 46 rules for the admin screens each became one line pointing to their new rule, so an old id such as `L1` or `T11` still leads somewhere. `MODULE_UI_DOCTRINE.md` sections 2 and 3, `UI_STANDARDS.md`, the UI parts of `STYLE_GUIDE.md` and the list in `src/css/CLAUDE.md` did the same. The Builder's and clients' sites' rules stay. `UI_NORMALIZATION.md` is marked finished, row by row.

Fixes found on the way: the Select Facebook Page window was 854 wide and is now 386; the Site Title box on Peer Sites takes the long width; Observe shows "OpenAI" instead of "openai"; the status lines on Reddit discovery and BlueSky posting span the form; row icons are drawn at line width 1; the Contacts Explore filters no longer run off the window at 1024; `check:titles` now says so when given a screen id that does not exist.

Left for tickets of their own, and listed in the table: inline styles, `!important`, three filter bars that are not one row, a few other leftovers.

After review: the Contacts Explore filter boxes are now 270 to 294 pixels wide (they were 23) and stay inside their cards; the Acquire YouTube and Web labels are normal size; the yellow "deploy test marker" bar on Acquire > Reddit is gone; the Messaging Topics filter bar is one row; a failed remove or switch of an inbound email address no longer tells you to "save again"; a failed CRM pipeline move no longer follows you to other tabs or clients; and the label check now catches two kinds of unlabelled box it used to miss.

### Third round (2026-12-27)

The review found the rule table still listing fixed things as open, and four small gaps. The table now matches the code. The Edit and Delete words on Admin's user list, Settings admin users, CRM field config and YouTube Outreach rows are icons with a name for screen readers. A failed CRM pipeline move now clears when any other CRM tab is opened. The label check again reads a box written inside a call's string. The Email failure message no longer claims nothing changed.

Third review round: the rule table said "Met" for four rules that some admin screens break. It now says "Exception" for button wording in the "are you sure?" dialogs (1.1 to 1.4), row actions that are still words (3.10), emoji used as icons (10.1) and the Training folder that opens without being a button (10.5), naming each screen. The CRM field tooltip now reads "Remove Field".
