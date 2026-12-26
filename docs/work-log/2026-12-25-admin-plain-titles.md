## 2026-12-25 — Give every StarCaster admin screen a plain title and the shared headings and tabs

Every admin screen now has one plain title. "Contacts: Settings" became
"Settings" with a small "Contacts" line above it that is a link back where the
old title had one; "Assets: Categories: Create" became "Create Category" under
"Assets › Categories". The title is a real top-level heading now (it was a
second-level one, so the pages had none), and its buttons stay on the same row.
Headings below the title step down in size, so a section heading is no longer as
big as the title. These sizes apply to the admin screens only: a client's
published page, and the previews that draw a client's page inside the admin (the
Theme Wizard, the landing-page, visual editor, thank-you, form and email previews, the Builder canvas (fenced once at each module's wrapper, so Code, Speech Bubble and poll modules are covered), the Forms preview card and both rich-text editors), measure the same as before. The spaced-capital headings on Observe and the contact panels
are plain now, the All Fonts / Favourites switch is a tab bar like the others,
and the CRM tabs say which one is selected to screen readers. Nine one-line
descriptions under titles that ran past 150 characters were shortened.

A new check (rule H1 in `npm run check:ui`) fails on a screen title that is the
wrong heading level, reads "Parent: Child", is in capitals, or has a line under
it over 150 characters. Addresses, menu names and Back buttons open the same
screens as before.

A walk of every admin screen (`npm run check:titles`) opens each one in a real
browser and fails if a screen has no visible title, two titles, or a heading
under the title that is bigger than it. The Thank You preview, the Project Admin
sign-in card and the two alias ids are named exceptions. It also fails when the
app starts refusing requests, since screens then draw half their data.
