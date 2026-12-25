## 2026-12-25 — Give StarCaster's admin screens the Alphire UX base values without changing clients' sites

StarCaster's admin screens now draw their basic colours and sizes from the same
set the other Alphire apps use, so moving between the apps feels the same.

The risk was that clients' live websites load the very same stylesheet as the
admin, so a changed value would have repainted their pages. To prevent that, the
admin screen's page body now carries a marker (`alphire-admin`), and every new
value is set only under that marker. Published pages, the Builder's preview of
a page, About and Explore never carry it, so they keep today's values exactly.

What an admin user sees from this change alone: a slightly different blue on
the selected tab. Buttons keep their size and most grey text stays as it is
(the admin screens still read an older grey, replaced in a later ticket). A new automatic check in
`npm run verify` compares the admin values with a recorded copy of the Alphire
set and fails, naming the value, if one drifts or if any Alphire value is set
anywhere in the stylesheets outside the admin marker, including the file that
loads last. `docs/ALPHIRE_UX.md` explains it all
and how to take newer values.
