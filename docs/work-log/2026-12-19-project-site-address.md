## 2026-12-19 — Give each new project its own name.starcaster.pro address automatically (SC-1097)

Until now a new project had no working web address until someone typed one in
and registered it by hand. Now, creating a project gives it
`<name>.starcaster.pro` straight away, built from the project's name ("Press
Play" becomes `pressplay`). If that name is taken, it becomes `pressplay-2`.
The "Project created" message shows the address.

Names that already mean something on starcaster.pro (`app`, `www`, `send` and a
few others) can't be used: a new project called "App" gets `app-2`, and typing
`app.starcaster.pro` into Custom Domain on an existing project is refused with
a plain explanation. That matters because a client site on `app` would have
replaced the admin app. Existing projects are left alone.

**Review fixes (same day):** the company's own site can still be given the
bare `starcaster.pro` address (it is itself a project). If two projects race
for the same address, the second quietly takes the next free one, and if no
address can be had the project is still created, just without one. A failed
address lookup is now logged instead of ignored.
