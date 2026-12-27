## 2026-12-27 — Give StarCaster's admin tables sort buttons and the shared table look

Clicking a column heading to sort a table now works from the keyboard. Each sortable heading holds a real button, and the heading cell tells a screen reader which way it is sorted. Before, only a mouse click on the cell did anything.

The vanilla admin screens (Assets, Messaging, Acquire, YouTube, Builder pages, Contacts and the rest) all draw their headings through one shared helper now, instead of twenty copies of the same arrow-writing code. The React Outreach tables use the same look. Contacts sorts empty values last in both directions, so a column never opens on a screenful of blanks.

On admin screens a heading cell no longer changes colour under the mouse (the button shows a focus ring instead), and the Actions heading lines up on the left like every other heading. Published client pages are untouched: those two changes are fenced to the admin. The old commit check that forbade a button inside a heading is retired, and the three rule documents say so.
