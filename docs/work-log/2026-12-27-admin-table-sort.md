## 2026-12-27 — Give StarCaster's admin tables sort buttons and the shared table look

Clicking a column heading to sort a table now works from the keyboard. Each sortable heading holds a real button, and the heading cell tells a screen reader which way it is sorted. Before, only a mouse click on the cell did anything.

The vanilla admin screens (Assets, Messaging, Acquire, YouTube, Builder pages, Contacts and the rest) all draw their headings through one shared helper now, instead of twenty copies of the same arrow-writing code. The React Outreach tables use the same look. Contacts sorts empty values last in both directions, so a column never opens on a screenful of blanks.

On admin screens a heading cell no longer changes colour under the mouse (the button shows a focus ring instead), and the Actions heading lines up on the left like every other heading. Published client pages are untouched: those two changes are fenced to the admin. The old commit check that forbade a button inside a heading is retired, and the three rule documents say so.

### Review round 1

Every sortable admin table now sorts from the keyboard and shows which way, not just the first few. Contacts redraws its arrows after each sort; the shared grid and the promo leads table keep keyboard focus on the sorted heading, so pressing Enter twice reverses the order. Messaging's Content Types and YouTube Topics (whose heading had the wrong id) now sort at all. Three Builder tables (extensions, gallery list, module lists) got real heading buttons with the sort direction announced.

Empty values now sort last in both directions in the older tables too (Messaging, posts editor, asset picker, categories, project websites, YouTube topics).

CRM contacts gained a search box, sortable headings, and edit/delete icons with names; names are no longer cut short at 180 characters. CRM forms use the same icons. Most hand-written `style=""` on admin table cells moved to a few named classes in the table stylesheet; the Builder's published-page table renderer was left alone.

### Review round 2

The Assets Width, Height and Create Date headings are real sort buttons now, and Width and Height sort as numbers (989 sits below 4284). The YouTube saved-runs Topic heading had the wrong id and did nothing; fixed. Empty values now sort last in both directions in the remaining tables (Assets, Acquire, YouTube research and saved runs, personas, promo leads, and the Builder extensions, module and gallery lists), through one shared helper on each side. Campaigns headings sort. The Order column on Settings, APIs, AI provider is narrow again. A new test fails if any sort heading in the admin pages is not named by a script, which would have caught both wrong ids.

Left for a follow-up: hand-written inline styles added from script on a few tables, and worded Edit/Delete buttons in some other admin tables.

### Third round (review fixes)

- The Personas heading on Contacts now sorts: its script was never started, so its click handler never existed. It is started now, and the Create Persona buttons are not bound a second time.
- YouTube saved runs: the Hashtags heading sorts whether tags are stored as a list or as plain text.
- Numbers stored as text (7.25, 7.5, 10 and -5, -2, 3) now sort as numbers, in both the vanilla and React sorters.
- Searching CRM contacts reads the date as it shows on screen (12/27/2026), not the raw timestamp.
- Sort headings keep their capitals and letter spacing in shared grids and pickers; the Acquire Score heading stays right-aligned over its numbers.
- Campaigns: the arrow and aria-sort follow a click even when the filter matches nothing.

Round 4: the Personas script no longer loads its list on every admin page (it was fetching twice on each load and could show an error on unrelated screens). The two Builder tables (gallery list and extensions) sort from a click anywhere in the heading cell again, with the button still there for the keyboard. The Acquire keyword Score heading is right-aligned over its numbers, measured in a browser.
