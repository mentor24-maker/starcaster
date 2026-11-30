## 2026-11-30 — Upload the weekly report as a Google Doc so it opens as a report, not HTML code (#1128)

Every Monday the weekly report went into Google Drive as a web-page file
(`.html`). Drive cannot display that kind of file as a page, so opening it
showed the raw code instead of the report. On 2026-11-30 three editions had to be
turned into Google Docs by hand.

Now the script does it every week. Each edition is also saved as a Google Doc
named by its date, and the list of editions (the index) is a Google Doc too,
linking each week's Doc. The web-page files stay beside them as before.

A Doc is treated as Dane's once it exists. Running a week again leaves the Doc
untouched and the log says so. After making a Doc, the script checks with Drive
that it really became a Doc and has words in it. If not, the run counts as
failed rather than reporting success. The weekly "write the narrative" ticket
now points at the Doc. This was tried against real Drive in a scratch folder
before the pull request went up.

### Round 2 — after review sent it back

Review found that a Monday where the Google Doc step hiccupped would go wrong
on the re-run: the page had already been uploaded, the re-run's page was a few
bytes different (the live figures move), and the script decided "somebody has
written on it" — blaming a person for a machine's half-finished run, and never
making that week's Doc. Now the Doc is made *before* the page, and a Doc the
run made but could not check is moved to Drive's trash (recoverable for 30
days), so a failed run leaves nothing behind and the re-run starts clean. Tried
for real in a scratch Drive folder: a forced failure, then a re-run, gave one
Doc and one page.

Three smaller fixes: the script only treats an actual Google Doc as "the Doc"
(a stray file with the same name is ignored); the index Doc must show every
week it lists, so a rewrite that did not land is caught; and every failure
answer carries the same fields.
