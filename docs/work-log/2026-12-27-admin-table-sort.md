## 2026-12-27 — Give StarCaster's admin tables sort buttons and the shared table look

Clicking a column heading to sort a table now works from the keyboard. Each sortable heading holds a real button, and the heading cell tells a screen reader which way it is sorted. Before, only a mouse click on the cell did anything.

The vanilla admin screens (Assets, Messaging, Acquire, YouTube, Builder pages, Contacts and the rest) all draw their headings through one shared helper now, instead of twenty copies of the same arrow-writing code. The React Outreach tables use the same look. Contacts sorts empty values last in both directions, so a column never opens on a screenful of blanks.

On admin screens a heading cell no longer changes colour under the mouse (the button shows a focus ring instead), and the Actions heading lines up on the left like every other heading. Published client pages are untouched: those two changes are fenced to the admin. The old commit check that forbade a button inside a heading is retired, and the three rule documents say so.

### Review round 1

Every sortable admin table now sorts from the keyboard and shows which way, not just the first few. Contacts redraws its arrows after each sort; the shared grid and the promo leads table keep keyboard focus on the sorted heading, so pressing Enter twice reverses the order. Messaging's Content Types and YouTube Topics (whose heading had the wrong id) now sort at all. Three Builder tables (extensions, gallery list, module lists) got real heading buttons with the sort direction announced.

Empty values now sort last in both directions in the older tables too (Messaging, posts editor, asset picker, categories, project websites, YouTube topics).

CRM contacts gained a search box, sortable headings, and edit/delete icons with names; names are no longer cut short at 180 characters. CRM forms use the same icons. Most hand-written `style=""` on admin table cells moved to a few named classes in the table stylesheet; the Builder's published-page table renderer was left alone.
