## 2026-12-25 — Give StarCaster's admin screens the Alphire UX base values without changing clients' sites

StarCaster's admin screens now draw their basic colours and sizes from the same
set the other Alphire apps use, so moving between the apps feels the same.

The risk was that clients' live websites load the very same stylesheet as the
admin, so a changed value would have repainted their pages. To prevent that, the
admin screen's page body now carries a marker (`alphire-admin`), and every new
value is set only under that marker. Published pages, the Builder's preview of
a page, About and Explore never carry it, so they keep today's values exactly.

What an admin user sees: slightly darker grey text, a slightly different blue
on the selected tab, and the same-size buttons. A new automatic check in
`npm run verify` compares the admin values with a recorded copy of the Alphire
set and fails, naming the value, if one drifts or if any Alphire value is set
somewhere a published page could read it. `docs/ALPHIRE_UX.md` explains it all
and how to take newer values.
